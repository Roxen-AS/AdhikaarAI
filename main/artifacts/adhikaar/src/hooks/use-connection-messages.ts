import { useLayoutEffect, useRef, useState, type UIEventHandler } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

interface PlatformMessage {
  id: number;
  connectionId: number;
  senderId: number;
  content: string;
  createdAt: string;
  flagged: boolean;
  filtered?: boolean;
}

const emptyMessages: PlatformMessage[] = [];
interface MessagePage {
  messages: PlatformMessage[];
  before: number | null;
}

async function fetchMessagePage(connectionId: number, before?: number, signal?: AbortSignal): Promise<MessagePage> {
  const query = before === undefined ? "page=latest" : `before=${before}`;
  const response = await fetch(`/api/connections/${connectionId}/messages?${query}`, {
    credentials: "include",
    signal,
  });
  if (!response.ok) throw new Error("Message history could not be loaded.");
  return response.json();
}

const messageKey = (userId: number | undefined, connectionId: number | undefined) =>
  ["connection-messages", userId, connectionId] as const;

class SensitiveMessageError extends Error {}

export function useConnectionMessages(
  userId: number | undefined,
  connectionId: number | undefined,
  active: boolean,
) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const history = useQuery<MessagePage>({
    queryKey: messageKey(userId, connectionId),
    enabled: active && userId !== undefined && connectionId !== undefined,
    refetchInterval: (query) => query.state.status === "error" ? false : 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const page = await fetchMessagePage(connectionId!, undefined, signal);
      const previous = queryClient.getQueryData<MessagePage>(messageKey(userId, connectionId));
      if (!previous?.messages.length) return page;

      const lastSeen = previous.messages.at(-1)!;
      const fetched = [...page.messages];
      let before = page.before;
      // Close any gap if the thread received more than one page between polls.
      while (before !== null && !fetched.some((message) => message.id === lastSeen.id)) {
        const older = await fetchMessagePage(connectionId!, before, signal);
        fetched.unshift(...older.messages);
        before = older.before;
      }
      const overlap = fetched.findIndex((message) => message.id === lastSeen.id);
      if (overlap < 0) return { messages: fetched, before };
      return { messages: [...previous.messages, ...fetched.slice(overlap + 1)], before: previous.before };
    },
  });
  const before = history.data?.before;
  const loadOlder = useMutation({
    mutationFn: ({ id, cursor }: { id: number; cursor: number }) => fetchMessagePage(id, cursor),
    onSuccess: async (page, { id, cursor }) => {
      const key = messageKey(userId, id);
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData<MessagePage>(key, (current) => {
        if (!current || current.before !== cursor) return current;
        return { messages: [...page.messages, ...current.messages], before: page.before };
      });
    },
    onError: () => toast({ title: "Older messages could not be loaded. Try again.", variant: "destructive" }),
  });
  const send = useMutation({
    mutationFn: async ({ id, content }: { id: number; content: string }): Promise<PlatformMessage> => {
      const response = await fetch(`/api/connections/${id}/messages`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!response.ok) {
        const failure = response.status === 400 ? await response.json().catch(() => null) : null;
        if (failure?.code === "SENSITIVE_CONTENT") {
          throw new SensitiveMessageError("Remove passwords, codes and identity numbers from your draft before sending.");
        }
        throw new Error("Message could not be sent. Your draft is still available.");
      }
      return response.json();
    },
    onSuccess: async (message, { id, content }) => {
      setDrafts((current) => current[id] === content ? { ...current, [id]: "" } : current);
      if (message.filtered) toast({ title: "Message filtered", description: "Contact information was removed per platform policy." });
      await queryClient.invalidateQueries({ queryKey: messageKey(userId, id), exact: true });
    },
    onError: (error) => toast({ title: error instanceof SensitiveMessageError ? error.message : "Message could not be sent. Your draft is still available.", variant: "destructive" }),
  });
  const msgInput = connectionId === undefined ? "" : drafts[connectionId] ?? "";
  const viewportRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const olderAnchor = useRef<{ viewport: HTMLDivElement; message: HTMLElement; firstId: number; offset: number } | null>(null);

  useLayoutEffect(() => {
    followLatest.current = true;
    olderAnchor.current = null;
  }, [userId, connectionId, active]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!active || !viewport) return;
    const anchor = olderAnchor.current;
    if (anchor?.viewport === viewport && history.data?.messages[0]?.id !== anchor.firstId) {
      olderAnchor.current = null;
      if (viewport.contains(anchor.message)) {
        const offset = anchor.message.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
        viewport.scrollTop += offset - anchor.offset;
      }
      return;
    }
    if (followLatest.current) viewport.scrollTop = viewport.scrollHeight;
  }, [userId, connectionId, active, history.data]);

  const onViewportScroll: UIEventHandler<HTMLDivElement> = ({ currentTarget }) => {
    followLatest.current = currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop <= 72;
  };

  return {
    viewportRef,
    onViewportScroll,
    messages: history.data?.messages ?? emptyMessages,
    messageHistoryLoading: history.isPending,
    messageHistoryError: history.isError,
    retryMessages: () => void history.refetch(),
    hasOlderMessages: before != null,
    loadingOlderMessages: loadOlder.isPending,
    loadOlderMessages: () => {
      if (connectionId !== undefined && before != null && !loadOlder.isPending) {
        const viewport = viewportRef.current;
        const message = viewport?.querySelector<HTMLElement>(`[data-message-id="${before}"]`);
        olderAnchor.current = viewport && message ? {
          viewport, message, firstId: before,
          offset: message.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
        } : null;
        followLatest.current = false;
        loadOlder.mutate({ id: connectionId, cursor: before });
      }
    },
    msgInput,
    setMsgInput: (text: string) => {
      if (connectionId !== undefined) setDrafts((current) => ({ ...current, [connectionId]: text }));
    },
    sendingMessage: send.isPending,
    sendMessage: () => {
      if (!active || userId === undefined || connectionId === undefined || !msgInput.trim() || send.isPending) return;
      send.mutate({ id: connectionId, content: msgInput });
    },
  };
}
