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
const messageKey = (userId: number | undefined, connectionId: number | undefined) =>
  ["connection-messages", userId, connectionId] as const;

export function useConnectionMessages(
  userId: number | undefined,
  connectionId: number | undefined,
  active: boolean,
) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const history = useQuery<PlatformMessage[]>({
    queryKey: messageKey(userId, connectionId),
    enabled: active && userId !== undefined && connectionId !== undefined,
    refetchInterval: (query) => query.state.status === "error" ? false : 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }): Promise<PlatformMessage[]> => {
      const response = await fetch(`/api/connections/${connectionId}/messages`, { credentials: "include", signal });
      if (!response.ok) throw new Error("Message history could not be loaded.");
      return response.json();
    },
  });
  const send = useMutation({
    mutationFn: async ({ id, content }: { id: number; content: string }): Promise<PlatformMessage> => {
      const response = await fetch(`/api/connections/${id}/messages`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!response.ok) throw new Error("Message could not be sent.");
      return response.json();
    },
    onSuccess: async (message, { id, content }) => {
      setDrafts((current) => current[id] === content ? { ...current, [id]: "" } : current);
      if (message.filtered) toast({ title: "Message filtered", description: "Contact information was removed per platform policy." });
      await queryClient.invalidateQueries({ queryKey: messageKey(userId, id), exact: true });
    },
    onError: () => toast({ title: "Message could not be sent. Your draft is still available.", variant: "destructive" }),
  });
  const msgInput = connectionId === undefined ? "" : drafts[connectionId] ?? "";
  const viewportRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);

  useLayoutEffect(() => {
    followLatest.current = true;
  }, [userId, connectionId, active]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (active && viewport && followLatest.current) viewport.scrollTop = viewport.scrollHeight;
  }, [userId, connectionId, active, history.data]);

  const onViewportScroll: UIEventHandler<HTMLDivElement> = ({ currentTarget }) => {
    followLatest.current = currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop <= 72;
  };

  return {
    viewportRef,
    onViewportScroll,
    messages: history.data ?? emptyMessages,
    messageHistoryLoading: history.isPending,
    messageHistoryError: history.isError,
    retryMessages: () => void history.refetch(),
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
