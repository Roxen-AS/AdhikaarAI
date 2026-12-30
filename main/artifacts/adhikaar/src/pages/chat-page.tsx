import { useState, useRef, useEffect, KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { format } from "date-fns";
import { PrecedentCard, detectPrecedents, type LandmarkPrecedent } from "@/components/PrecedentCard";
import { getDemoResponse, type DemoAnswer } from "@/lib/demo-responses";
import {
  Menu,
  Plus,
  Shield,
  Trash2,
  Loader2,
  Square,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Scale,
  Users,
  LogIn,
  LogOut,
  Wallet,
  MessageSquare,
  LayoutDashboard,
  BadgeCheck,
  Crown,
  Copy,
  Check,
  Printer,
  Sparkles,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { MAX_LEGAL_QUESTION_CHARACTERS } from "@workspace/api-zod";

import {
  useListOpenaiConversations,
  useCreateOpenaiConversation,
  useGetOpenaiConversation,
  useDeleteOpenaiConversation,
  getListOpenaiConversationsQueryKey,
  getGetOpenaiConversationQueryKey,
} from "@workspace/api-client-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

import logoPath from "@assets/AdikaarAI_Logo_1775754358123.png";
import iconPath from "@assets/AdikaarAI_Icon_1775754358121.png";

const localDemoEnabled = import.meta.env.DEV && import.meta.env.VITE_ENABLE_LEGAL_DEMO === "true";

interface Message {
  id: string | number;
  role: "user" | "assistant" | string;
  content: string;
  sources?: {
    id: number;
    title: string;
    citation: string;
    officialUrl: string;
    section: string | null;
    sourceAsOf: string | null;
    reviewUnavailable?: boolean;
  }[];
}

interface PlanUsage {
  used: number;
  limit: number;
  remaining: number;
  resetsAt: string;
}

const DEMO_SCENARIOS = [
  {
    category: "🚨 Citizen Emergency",
    title: "Police FIR Refusal",
    desc: "Remedies under Section 173(4) BNSS & SP complaint draft",
    query: "The police station is refusing to register my FIR for a stolen vehicle. What are my exact legal remedies under Section 173(4) BNSS?",
  },
  {
    category: "🛡️ Rights in Custody",
    title: "Warrantless Arrest Protections",
    desc: "Mandatory D.K. Basu & Section 35 BNSS Notice rules",
    query: "What are my legal rights if the police threaten to arrest me without a warrant? Explain the Section 41A CrPC / Section 35 BNSS notice rules.",
  },
  {
    category: "⚖️ Advocate Strategy",
    title: "Anticipatory Bail Grounds",
    desc: "Section 482 BNSS defense for alleged cheating",
    query: "Draft the primary legal grounds for an Anticipatory Bail application under Section 482 BNSS for an accused charged under Section 318(4) BNS.",
  },
  {
    category: "🔄 2023 Law Reform",
    title: "IPC 420 vs BNS 318(4)",
    desc: "Cheating statutory transition, penalties & bail classification",
    query: "Compare Section 420 IPC with Section 318(4) BNS, including changes in punishment, bail classification, and which applies for 2024 offenses.",
  },
];

const LEGAL_QUESTIONS = [
  { category: "Police complaints", title: "Police FIR refusal", desc: "What the statute says about reporting a cognizable offence.", query: "What does Section 173(4) BNSS say about what I can do if the police refuse to record my complaint?" },
  { category: "Arrest", title: "Arrest without a warrant", desc: "When the statute calls for a notice to appear.", query: "When does Section 35 BNSS require police to issue a notice to appear?" },
  { category: "Bail", title: "Anticipatory bail", desc: "A plain-language overview of the statutory provision.", query: "What does Section 482 BNSS say about applying for anticipatory bail?" },
  { category: "Criminal law", title: "Cheating under the BNS", desc: "An overview of the statutory elements of cheating.", query: "What does Section 318 BNS say about cheating?" },
];

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिंदी" },
  { code: "bn", label: "বাংলা" },
  { code: "gu", label: "ગુજરાતી" },
  { code: "kn", label: "ಕನ್ನಡ" },
  { code: "ml", label: "മലയാളം" },
  { code: "mr", label: "मराठी" },
  { code: "or", label: "ଓଡ଼ିଆ" },
  { code: "ta", label: "தமிழ்" },
  { code: "te", label: "తెలుగు" },
];

function ThinkingIndicator() {
  return (
    <div className="flex flex-col items-start max-w-full animate-in fade-in duration-300">
      <div className="flex items-center gap-2 mb-2 ml-1">
        <Shield className="h-4 w-4 text-primary" />
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          Adhikaar.AI
        </span>
      </div>
      <div className="px-5 py-4 bg-card rounded-2xl rounded-tl-sm border border-border/60 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            <span
              className="w-2 h-2 bg-primary rounded-full animate-bounce"
              style={{ animationDelay: "0ms", animationDuration: "1.2s" }}
            />
            <span
              className="w-2 h-2 bg-primary/70 rounded-full animate-bounce"
              style={{ animationDelay: "200ms", animationDuration: "1.2s" }}
            />
            <span
              className="w-2 h-2 bg-primary/40 rounded-full animate-bounce"
              style={{ animationDelay: "400ms", animationDuration: "1.2s" }}
            />
          </div>
          <span className="text-sm text-muted-foreground italic animate-pulse">
            Adhikaar.AI is thinking...
          </span>
        </div>
      </div>
    </div>
  );
}

function sourceWarning(message: Message) {
  if (!message.sources?.length) return "This answer has no reviewed legal source. Check the current official text before relying on it.";
  if (message.sources.some(source => source.reviewUnavailable)) {
    return "A source review is no longer available. Check the current official text before relying on this answer.";
  }
  return "";
}

function exportAnswer(message: Message) {
  const warning = sourceWarning(message);
  return warning ? warning + "\n\n" + message.content : message.content;
}

export default function ChatPage() {
  const streamDemoResponse = async (demo: DemoAnswer) => {
    setIsStreaming(true);
    const tempAiId = `temp-ai-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: tempAiId, role: "assistant", content: "", sources: demo.sources },
    ]);

    const demoContent = `> Local demo example. Verify the references before relying on this material.\n\n${demo.content}`;
    const words = demoContent.split(" ");
    let accumulated = "";
    for (let i = 0; i < words.length; i += 3) {
      const chunk = words.slice(i, i + 3).join(" ") + " ";
      accumulated += chunk;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempAiId ? { ...m, content: accumulated } : m
        )
      );
      await new Promise((res) => setTimeout(res, 20));
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === tempAiId ? { ...m, content: demoContent } : m
      )
    );
    setIsStreaming(false);
  };

  const [copiedId, setCopiedId] = useState<string | number | null>(null);

  const handleCopy = async (id: string | number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setCopiedId(null);
      toast({ description: "Could not copy the answer. Allow clipboard access and try again.", variant: "destructive" });
      return;
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
    toast({ description: "Legal text copied to clipboard." });
  };

  const handlePrint = (draftText: string) => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast({ description: "Allow pop-ups to print or save this draft.", variant: "destructive" });
      return;
    }
    printWindow.opener = null;
    const doc = printWindow.document;
    doc.title = "Legal Information Summary — Adhikaar.AI";
    const style = doc.createElement("style");
    style.textContent = `
      body { font-family: Georgia, serif; padding: 40px; line-height: 1.7; color: #111; max-width: 800px; margin: 0 auto; }
      h1 { font-size: 22px; border-bottom: 2px solid #222; padding-bottom: 8px; margin-bottom: 20px; }
      .draft { white-space: pre-wrap; overflow-wrap: anywhere; }
      footer { margin-top: 40px; padding-top: 12px; border-top: 1px solid #ccc; font-size: 11px; color: #666; font-style: italic; }
    `;
    doc.head.append(style);
    const heading = doc.createElement("h1");
    heading.textContent = "Adhikaar.AI — Legal Information Summary";
    const draft = doc.createElement("div");
    draft.className = "draft";
    draft.textContent = draftText;
    const footer = doc.createElement("footer");
    footer.textContent = "Generated by Adhikaar.AI. This summary provides general legal information.";
    doc.body.replaceChildren(heading, draft, footer);
    printWindow.focus();
    setTimeout(() => { printWindow.print(); }, 250);
  };
  const [currentLanguage, setCurrentLanguage] = useState("en");
  const [currentConversationId, setCurrentConversationId] = useState<
    number | null
  >(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [planUsage, setPlanUsage] = useState<PlanUsage | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [sourceMatchHint, setSourceMatchHint] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const currentMode = user?.role ?? "citizen";

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => () => {
    const request = activeRequest.current;
    activeRequest.current = null;
    request?.abort();
  }, []);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const chatStatus = useQuery<{ available: boolean; reason: string | null }>({
    queryKey: ["legal-chat-status", user?.id],
    enabled: !!user && !localDemoEnabled,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/openai/status", { credentials: "include", signal });
      if (!response.ok) throw new Error("Could not check legal chat availability.");
      return response.json();
    },
  });
  const chatPaused = !localDemoEnabled && (chatStatus.isError || chatStatus.data?.available !== true);
  const chatPauseReason = chatStatus.isError
    ? "Could not check whether legal chat is available. Check again before entering a question."
    : chatStatus.data?.available === false
      ? chatStatus.data.reason ?? "Legal chat is temporarily unavailable."
      : "Checking whether legal chat is available…";

  useEffect(() => {
    if (!user) return;
    let active = true;
    fetch("/api/plans/me", { credentials: "include" })
      .then(async (response) => response.ok ? response.json() : null)
      .then((data) => { if (active && data?.monthlyAiRequests) setPlanUsage(data.monthlyAiRequests); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [user?.id]);

  const { data: conversationsList, isLoading: isConversationsLoading } =
    useListOpenaiConversations();
  const createConversation = useCreateOpenaiConversation();
  const deleteConversation = useDeleteOpenaiConversation();

  const { data: conversationData, isLoading: isConversationLoading } =
    useGetOpenaiConversation(currentConversationId as number, {
      query: {
        enabled: currentConversationId !== null && !isStreaming,
        queryKey: getGetOpenaiConversationQueryKey(
          currentConversationId as number
        ),
      },
    });

  useEffect(() => {
    if (conversationData?.messages && conversationData.id === currentConversationId && !activeRequest.current) {
      setMessages(
        conversationData.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          sources: m.sources ?? [],
        }))
      );
    }
  }, [conversationData, currentConversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isStreaming]);

  const handleSendMessage = async (text: string = inputValue) => {
    if (!text.trim() || isStreaming || activeRequest.current || chatPaused) return;

    setSourceMatchHint("");
    const userText = text.trim();
    if (userText.length > MAX_LEGAL_QUESTION_CHARACTERS) {
      toast({ title: "Question is too long", description: "Shorten your question to " + MAX_LEGAL_QUESTION_CHARACTERS.toLocaleString("en-IN") + " characters or fewer.", variant: "destructive" });
      return;
    }
    setInputValue("");

    const tempUserId = `temp-user-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: tempUserId, role: "user", content: userText },
    ]);

    // Check for instant zero-config demo match
    const demoData = localDemoEnabled ? getDemoResponse(userText) : undefined;
    if (demoData) {
      await streamDemoResponse(demoData);
      return;
    }

    let activeConvId = currentConversationId;
    let createdNewConversation = false;
    const tempAiId = `temp-ai-${Date.now()}`;
    const request = new AbortController();
    activeRequest.current = request;
    setIsStreaming(true);

    try {
      if (!activeConvId) {
        const newConv = await createConversation.mutateAsync({
          data: {
            title: "Legal conversation",
            mode: currentMode,
            language: currentLanguage,
          },
        });
        activeConvId = newConv.id;
        if (activeRequest.current !== request) {
          await deleteConversation.mutateAsync({ id: newConv.id }).catch(() => undefined);
          return;
        }
        createdNewConversation = true;
        setCurrentConversationId(newConv.id);
      }

      const response = await fetch(
        `/api/openai/conversations/${activeConvId}/messages`,
        {
          method: "POST",
          signal: request.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: userText,
            mode: currentMode,
            language: currentLanguage,
          }),
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (response.status === 429 && typeof errorData.used === "number" && typeof errorData.limit === "number") {
          setInputValue(userText);
          const used = Number(errorData.used ?? 0);
          const limit = Number(errorData.limit ?? 0);
          setPlanUsage({
            used,
            limit,
            remaining: Math.max(0, limit - used),
            resetsAt: String(errorData.resetsAt ?? ""),
          });
          setMessages((prev) => prev.filter((message) => message.id !== tempUserId));
          if (createdNewConversation && activeConvId !== null) {
            await deleteConversation.mutateAsync({ id: activeConvId }).catch(() => undefined);
            setCurrentConversationId(null);
            queryClient.invalidateQueries({ queryKey: getListOpenaiConversationsQueryKey() });
          }
          toast({
            title: used >= limit ? "Monthly AI limit reached" : "AI requests in progress",
            description: errorData.error ?? "Please try again later.",
          });
          return;
        }
        const requestError = new Error(errorData.error ?? "Failed to send message");
        requestError.name = response.status === 422 ? "SourceMatchError" : response.status < 500 ? "ApiResponseError" : "ApiUnavailableError";
        throw requestError;
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      setMessages((prev) => [
        ...prev,
        { id: tempAiId, role: "assistant", content: "", sources: [] },
      ]);

      let aiContent = "";
      let buffer = "";
      let answerCompleted = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            try {
              const dataStr = line.slice(6).trim();
              if (!dataStr || dataStr === "[DONE]") continue;
              const data = JSON.parse(dataStr);
              if (data.error) {
                const streamError = new Error(data.error);
                streamError.name = "ApiStreamError";
                throw streamError;
              }
              if (data.done) {
                answerCompleted = true;
                break;
              }
              if (data.usage) setPlanUsage(data.usage);
              if (data.sources) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === tempAiId ? { ...m, sources: data.sources } : m
                  )
                );
              }
              if (data.content) {
                aiContent += data.content;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === tempAiId ? { ...m, content: aiContent } : m
                  )
                );
              }
            } catch (parseError) {
              if (parseError instanceof Error && parseError.name === "ApiStreamError") throw parseError;
              // ignore parse errors on partial chunks
            }
          }
        }
      }

      if (!answerCompleted || !aiContent.trim()) {
        throw new Error("The response ended before receipt was confirmed.");
      }

      void queryClient.invalidateQueries({ queryKey: getListOpenaiConversationsQueryKey() });
      void queryClient.invalidateQueries({ queryKey: getGetOpenaiConversationQueryKey(activeConvId) });
    } catch (error) {
      if (activeRequest.current !== request) return;
      const noSourceMatch = error instanceof Error && error.name === "SourceMatchError";
      const confirmedFailure = noSourceMatch || (error instanceof Error && ["ApiResponseError", "ApiStreamError"].includes(error.name));
      setInputValue(userText);
      if (user) {
        fetch("/api/plans/me", { credentials: "include" })
          .then(async (response) => response.ok ? response.json() : null)
          .then((data) => { if (data?.monthlyAiRequests) setPlanUsage(data.monthlyAiRequests); })
          .catch(() => undefined);
      }
      if (noSourceMatch) setSourceMatchHint(error.message);
      else toast({
        title: request.signal.aborted ? "Answer stopped" : "Unable to send question",
        description: request.signal.aborted ? "Your question is back in the composer. Check the conversation before sending again."
          : error instanceof Error && ["ApiResponseError", "ApiStreamError", "ApiUnavailableError"].includes(error.name)
          ? error.message
          : error instanceof Error && error.name === "ApiError" && "data" in error
            && error.data && typeof error.data === "object" && "error" in error.data && typeof error.data.error === "string"
            ? error.data.error
          : "The connection was interrupted. Check the conversation before sending again.",
        variant: request.signal.aborted ? "default" : "destructive",
      });
      setMessages((prev) =>
        prev.filter((m) => m.id !== tempUserId && m.id !== tempAiId)
      );
      if (createdNewConversation && activeConvId !== null && confirmedFailure) {
        await deleteConversation.mutateAsync({ id: activeConvId }).catch(() => undefined);
        setCurrentConversationId(null);
        queryClient.invalidateQueries({ queryKey: getListOpenaiConversationsQueryKey() });
      } else if (activeConvId !== null) {
        void queryClient.invalidateQueries({ queryKey: getListOpenaiConversationsQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetOpenaiConversationQueryKey(activeConvId) });
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setIsStreaming(false);
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Clear case-specific text on navigation, while preserving failed sends for retry.
  const navigationVersion = useRef(0);
  const selectConversation = (id: number | null) => {
    if (isStreaming || activeRequest.current || (id !== null && id === currentConversationId)) return;
    navigationVersion.current++;
    setInputValue("");
    setMessages([]);
    setSourceMatchHint("");
    setCurrentConversationId(id);
  };

  const handleNewChat = () => selectConversation(null);

  const handleDeleteConversation = async (
    id: number,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    if (isStreaming) return;
    try {
      const versionAtDelete = navigationVersion.current;
      await deleteConversation.mutateAsync({ id });
      queryClient.invalidateQueries({
        queryKey: getListOpenaiConversationsQueryKey(),
      });
      if (currentConversationId === id && versionAtDelete === navigationVersion.current) handleNewChat();
    } catch {
      toast({
        title: "Error",
        description: "Could not delete conversation",
        variant: "destructive",
      });
    }
  };

  const SidebarContent = ({ onSelect }: { onSelect?: () => void }) => (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-border space-y-2">
        <Button
          className="w-full justify-start gap-2 bg-secondary hover:bg-muted text-secondary-foreground border border-border"
          onClick={() => {
            handleNewChat();
            onSelect?.();
          }}
          data-testid="button-new-chat"
        >
          <Plus className="h-4 w-4" />
          New Consultation
        </Button>
        <Button
          variant="outline"
          className="w-full justify-start gap-2 border-primary/30 text-primary hover:bg-primary/10 hover:text-primary"
          onClick={() => setLocation("/lawyers")}
          data-testid="button-contact-lawyer"
        >
          <Users className="h-4 w-4" />
          Find a Lawyer
        </Button>
        {user ? (
          <>
            {user.isPlatformAdmin && (
              <Button
                variant="ghost"
                className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
                onClick={() => { setLocation("/admin/verifications"); onSelect?.(); }}
              >
                <BadgeCheck className="h-4 w-4" />
                Lawyer Verification Queue
              </Button>
            )}
            {user.role === "citizen" && (
              <>
                <Button
                  variant="ghost"
                  className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
                  onClick={() => { setLocation("/connections"); onSelect?.(); }}
                >
                  <MessageSquare className="h-4 w-4" />
                  My Connections
                </Button>
                <Button
                  variant="ghost"
                  className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
                  onClick={() => { setLocation("/wallet"); onSelect?.(); }}
                >
                  <Wallet className="h-4 w-4" />
                  Wallet
                </Button>
                <Button
                  variant="ghost"
                  className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
                  onClick={() => { setLocation("/plans"); onSelect?.(); }}
                >
                  <Crown className="h-4 w-4" />
                  Plans &amp; Usage
                </Button>
              </>
            )}
            {user.role === "lawyer" && (
              <>
                <Button
                  variant="ghost"
                  className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
                  onClick={() => { setLocation("/lawyer/dashboard"); onSelect?.(); }}
                >
                  <LayoutDashboard className="h-4 w-4" />
                  Lawyer Dashboard
                </Button>
                <Button
                  variant="ghost"
                  className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
                  onClick={() => { setLocation("/plans"); onSelect?.(); }}
                >
                  <Crown className="h-4 w-4" />
                  Plans &amp; Usage
                </Button>
              </>
            )}
          </>
        ) : (
          <Button
            variant="ghost"
            className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
            onClick={() => { setLocation("/auth"); onSelect?.(); }}
          >
            <LogIn className="h-4 w-4" />
            Sign In / Register
          </Button>
        )}
      </div>

      <ScrollArea className="flex-1">
        <div className="p-3 space-y-1">
          <div className="text-xs font-semibold text-muted-foreground mb-3 px-2 uppercase tracking-wider">
            Recent Cases
          </div>
          {isConversationsLoading ? (
            <div className="flex justify-center p-4">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : !conversationsList?.length ? (
            <div className="text-sm text-muted-foreground px-2 py-4">
              No recent cases
            </div>
          ) : (
            conversationsList.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center justify-between p-3 rounded-md cursor-pointer transition-colors ${
                  currentConversationId === conv.id
                    ? "bg-secondary border-l-2 border-primary"
                    : "hover:bg-muted border-l-2 border-transparent"
                }`}
                onClick={() => {
                  if (isStreaming) return;
                  selectConversation(conv.id);
                  onSelect?.();
                }}
                data-testid={`link-conversation-${conv.id}`}
              >
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="truncate text-sm font-medium">
                    {conv.title || "Untitled case"}
                  </span>
                  <span className="text-xs text-muted-foreground mt-0.5">
                    {format(new Date(conv.createdAt), "MMM d, yyyy · p")}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive hover:bg-destructive/10 flex-shrink-0"
                  onClick={(e) => handleDeleteConversation(conv.id, e)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))
          )}
        </div>
      </ScrollArea>
    </div>
  );

  return (
    <div className="flex flex-col h-[100dvh] bg-background text-foreground overflow-hidden">
      {/* Header */}
      <header className="relative flex-none h-16 border-b border-border flex items-center justify-between px-4 lg:px-6 bg-card/50 backdrop-blur-md sticky top-0 z-10">
        <div className="flex items-center gap-3">
          {/* Mobile menu */}
          <Sheet>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                data-testid="button-mobile-menu"
              >
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="left"
              className="w-[280px] p-0 border-r border-border bg-card text-foreground"
            >
              <SheetHeader className="p-4 border-b border-border text-left">
                <SheetTitle className="text-foreground font-semibold flex items-center gap-2">
                  <Scale className="h-5 w-5 text-primary" />
                  Conversations
                </SheetTitle>
              </SheetHeader>
              <div className="h-[calc(100vh-5rem)]">
                <SidebarContent />
              </div>
            </SheetContent>
          </Sheet>

          {/* Desktop sidebar toggle */}
          <Button
            variant="ghost"
            size="icon"
            className="hidden lg:flex h-8 w-8 text-muted-foreground hover:text-foreground"
            onClick={() => setSidebarOpen((v) => !v)}
            data-testid="button-toggle-sidebar"
            title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          >
            {sidebarOpen ? (
              <ChevronLeft className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </Button>

          <div
            className="flex items-center gap-3 cursor-pointer"
            onClick={handleNewChat}
            data-testid="button-logo-home"
          >
            <img
              src={logoPath}
              alt="Adhikaar.AI"
              className="h-8 object-contain"
            />
            <span className="font-bold text-xl text-primary tracking-tight hidden sm:inline-block">
              Adhikaar.AI
            </span>
          </div>
        </div>

        <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 hidden md:flex flex-col items-center justify-center text-center whitespace-nowrap">
          <p className="text-xs text-muted-foreground tracking-widest uppercase font-medium">
            Accelerating Justice. Empowering Decisions.
          </p>
          <p className="text-xs text-muted-foreground/60 tracking-wide">
            न्याय को गति, निर्णय को शक्ति।
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Select value={currentLanguage} onValueChange={setCurrentLanguage}>
            <SelectTrigger
              className="w-[110px] h-8 text-xs bg-input border-border"
              data-testid="select-language"
            >
              <SelectValue placeholder="Language" />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((lang) => (
                <SelectItem key={lang.code} value={lang.code}>
                  {lang.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            variant="outline"
            size="sm"
            className="hidden sm:flex gap-1.5 border-primary/40 text-primary hover:bg-primary/10 hover:text-primary text-xs h-8"
            onClick={() => setLocation("/lawyers")}
            data-testid="button-contact-lawyer-header"
          >
            <Users className="h-3.5 w-3.5" />
            Find a Lawyer
          </Button>

          {user ? (
            <div className="flex items-center gap-1.5 ml-1">
              {user.role === "citizen" && (
                <>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setLocation("/connections")} title="My Connections">
                    <MessageSquare className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setLocation("/wallet")} title="Wallet">
                    <Wallet className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setLocation("/verification")} title="Identity verification">
                    <BadgeCheck className="h-4 w-4" />
                  </Button>
                </>
              )}
              {user.role === "lawyer" && (
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setLocation("/lawyer/dashboard")} title="Lawyer Dashboard">
                  <LayoutDashboard className="h-4 w-4" />
                </Button>
              )}
              <button
                className="h-7 w-7 rounded-full bg-primary/20 text-primary text-xs font-bold flex items-center justify-center hover:bg-primary/30 transition-colors"
                title={`${user.name} · Account & privacy`}
                aria-label="Account and privacy settings"
                onClick={() => setLocation("/account")}
              >
                {user.name.charAt(0).toUpperCase()}
              </button>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground hover:text-foreground text-xs h-8"
              onClick={() => setLocation("/auth")}
            >
              <LogIn className="h-3.5 w-3.5" />
              Sign In
            </Button>
          )}
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Collapsible Sidebar Desktop */}
        <aside
          className={`hidden lg:flex flex-col border-r border-border bg-card flex-none transition-all duration-300 ease-in-out overflow-hidden ${
            sidebarOpen ? "w-72 opacity-100" : "w-0 opacity-0 border-0"
          }`}
        >
          <SidebarContent />
        </aside>

        {/* Chat Area */}
        <main className="flex-1 flex flex-col min-w-0 bg-background relative">
          <div
            className="flex-1 overflow-y-auto px-4 py-8"
            id="chat-scroll-area"
          >
            <div className="max-w-3xl mx-auto flex flex-col gap-6">
              {/* Welcome / Empty state */}
              {!currentConversationId && messages.length === 0 && (
                <div className="flex flex-col items-center justify-center min-h-[55vh] text-center px-4 animate-in fade-in slide-in-from-bottom-4 duration-700">
                  <div className="h-24 w-24 bg-card rounded-3xl border border-border/60 flex items-center justify-center mb-8 shadow-lg shadow-black/30">
                    <img
                      src={iconPath}
                      alt="Adhikaar"
                      className="h-16 w-16 object-contain"
                    />
                  </div>
                  <h1 className="text-3xl font-bold text-foreground mb-2 tracking-tight">
                    Get a clearer next step.
                  </h1>
                  <p className="text-muted-foreground max-w-lg mb-3 text-base leading-relaxed">
                    Get general information about Indian law and practical next steps. AI answers can be incomplete or out of date; check official sources and consult an advocate about decisions for your case.
                  </p>
                  <p className="text-muted-foreground/50 text-sm mb-10">
                    Ask in any of the 10 supported languages.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full max-w-2xl">
                    {(localDemoEnabled ? DEMO_SCENARIOS : LEGAL_QUESTIONS).map((scenario, i) => (
                      <button
                        key={i}
                        className="text-left p-4 rounded-xl border border-border bg-card/60 hover:bg-card hover:border-primary/50 transition-all shadow-sm hover:shadow-md text-foreground group flex flex-col justify-between"
                        disabled={chatPaused}
                        onClick={() => localDemoEnabled ? void handleSendMessage(scenario.query) : setInputValue(scenario.query)}
                        data-testid={`button-suggested-${i}`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <span className="text-[11px] font-semibold tracking-wider text-primary uppercase">
                              {scenario.category}
                            </span>
                            <Sparkles className="h-3.5 w-3.5 text-primary/60 group-hover:text-primary transition-colors" />
                          </div>
                          <div className="font-semibold text-sm text-foreground group-hover:text-primary transition-colors">
                            {scenario.title}
                          </div>
                          <div className="text-xs text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
                            {scenario.desc}
                          </div>
                        </div>
                        <div className="mt-3 flex items-center gap-1 text-xs text-primary font-medium group-hover:translate-x-1 transition-transform">
                          <span>{localDemoEnabled ? "Launch Scenario" : "Use this question"}</span>
                          <span>&rarr;</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Loading conversation */}
              {isConversationLoading &&
                currentConversationId &&
                messages.length === 0 && (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  </div>
                )}

              {/* Messages */}
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === "user" ? "items-end" : "items-start"
                  } max-w-full animate-in fade-in duration-300`}
                >
                  {msg.role !== "user" && (
                    <div className="flex items-center gap-2 mb-2 ml-1">
                      <Shield className="h-3.5 w-3.5 text-primary" />
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                        Adhikaar.AI
                      </span>
                    </div>
                  )}

                  <div
                    className={`relative px-5 py-4 max-w-[92%] md:max-w-[86%] ${
                      msg.role === "user"
                        ? "bg-secondary text-secondary-foreground rounded-2xl rounded-tr-sm border border-border shadow-sm"
                        : "bg-card text-card-foreground rounded-2xl rounded-tl-sm border border-border/60 shadow-sm w-full"
                    }`}
                  >
                    {msg.role === "user" ? (
                      <div className="whitespace-pre-wrap text-sm font-medium leading-relaxed">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="prose prose-invert prose-sm md:prose-base max-w-none prose-headings:text-foreground prose-headings:font-semibold prose-h2:text-base prose-h2:border-b prose-h2:border-border/50 prose-h2:pb-2 prose-h2:mb-3 prose-h3:text-sm prose-h3:text-primary/90 prose-p:text-foreground/85 prose-p:leading-relaxed prose-li:text-foreground/85 prose-strong:text-foreground prose-strong:font-semibold prose-code:bg-black/40 prose-code:text-primary prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded prose-code:text-xs prose-pre:bg-black/50 prose-pre:border prose-pre:border-border prose-hr:border-border/40 prose-blockquote:border-l-primary/60 prose-blockquote:text-muted-foreground">
                        {sourceWarning(msg) && <p className="text-sm font-medium text-primary">{sourceWarning(msg)}</p>}
                        <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["a", "img"]} unwrapDisallowed>
                          {msg.content}
                        </ReactMarkdown>
                      </div>
                    )}
                  </div>
                  {msg.role !== "user" && msg.content && (
                    <>
                      {/* Response Action Toolbar */}
                      <div className="mt-1.5 ml-1 flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2.5 text-xs gap-1.5 text-muted-foreground hover:text-foreground hover:bg-muted"
                          onClick={() => handleCopy(msg.id, exportAnswer(msg))}
                        >
                          {copiedId === msg.id ? (
                            <Check className="h-3.5 w-3.5 text-green-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedId === msg.id ? "Copied" : "Copy"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2.5 text-xs gap-1.5 text-muted-foreground hover:text-foreground hover:bg-muted"
                          onClick={() => handlePrint(exportAnswer(msg))}
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Print / Save Draft
                        </Button>
                      </div>

                      {/* Case Intelligence Graph & Landmark Precedents */}
                      {localDemoEnabled && detectPrecedents(msg.content).length > 0 && (
                        <div className="mt-3 ml-1 w-full max-w-[92%] md:max-w-[86%] space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                            <Scale className="h-3.5 w-3.5" />
                            <span>Case Intelligence Graph &amp; Landmark Precedents</span>
                          </div>
                          {detectPrecedents(msg.content).map((prec: LandmarkPrecedent, pIdx: number) => (
                            <PrecedentCard key={pIdx} precedent={prec} />
                          ))}
                        </div>
                      )}

                    </>
                  )}
                  {msg.role !== "user" && msg.content && (
                    <div className="mt-2 ml-1 w-full max-w-[92%] md:max-w-[86%] rounded-lg border border-border/60 bg-card/40 px-3 py-2.5">
                      {msg.sources?.length ? (
                        <>
                          <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{localDemoEnabled ? "Source references · local demo enabled" : "Official material retrieved"}</p>
                          <ul className="space-y-1">
                            {msg.sources.map((source, index) => (
                              <li key={`${source.id}-${index}`} className="text-xs text-muted-foreground">
                                <a href={source.officialUrl} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">
                                  [{index + 1}] {source.citation}{source.section ? ` · ${source.section}` : ""}
                                </a>
                                {source.sourceAsOf ? ` · Source version: ${source.sourceAsOf}` : ""}
                                {source.reviewUnavailable ? " · Review unavailable" : ""}
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : (
                        <p className="text-xs text-muted-foreground">No reviewed legal source matched this question. Treat this as general information and check the current official text.</p>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {/* Thinking indicator */}
              {isStreaming &&
                messages.length > 0 &&
                (messages[messages.length - 1]?.role === "user" ||
                  (messages[messages.length - 1]?.role === "assistant" &&
                    !messages[messages.length - 1]?.content)) && (
                  <ThinkingIndicator />
                )}

              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Input Bar */}
          <div className="flex-none p-4 bg-background/90 backdrop-blur-xl border-t border-border">
            <div className="max-w-3xl mx-auto">
              {chatPaused && (
                <div className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm text-muted-foreground">
                  <p id="legal-chat-status" role="status">{chatPauseReason}</p>
                  <Button size="sm" variant="outline" disabled={chatStatus.isFetching} onClick={() => void chatStatus.refetch()}>Check again</Button>
                </div>
              )}
              {planUsage && (
                <p className="mb-2 text-center text-xs text-muted-foreground">
                  {planUsage.remaining} of {planUsage.limit} monthly AI requests remaining
                  <button className="ml-1 text-primary hover:underline" onClick={() => setLocation("/plans")}>Plans &amp; Usage</button>
                </p>
              )}
              {sourceMatchHint && (
                <p id="source-match-hint" role="status" className="mb-2 rounded-lg border border-border p-3 text-sm text-muted-foreground">{sourceMatchHint}</p>
              )}
              <div className="flex items-end gap-2 bg-input border border-border rounded-xl px-3 py-2 focus-within:ring-1 focus-within:ring-primary/60 transition-shadow">
                <Textarea
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  aria-describedby={["chat-privacy-hint", chatPaused ? "legal-chat-status" : sourceMatchHint ? "source-match-hint" : ""].filter(Boolean).join(" ")}
                  onKeyDown={handleKeyDown}
                  placeholder={chatPaused ? "Legal chat is unavailable" : "Ask your legal question..."}
                  readOnly={chatPaused}
                  className="flex-1 min-h-[40px] max-h-[180px] resize-none bg-transparent border-0 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 text-sm py-1 px-0 placeholder:text-muted-foreground/50"
                  disabled={isStreaming}
                  data-testid="input-message"
                />
                <Button
                  size="icon"
                  className={`h-9 w-9 flex-shrink-0 rounded-lg transition-all mb-0.5 ${
                    inputValue.trim() && !isStreaming
                      ? "bg-primary text-primary-foreground hover:bg-primary/85 shadow-md shadow-primary/20"
                      : "bg-muted text-muted-foreground"
                  }`}
                  disabled={isStreaming ? !activeRequest.current : chatPaused || !inputValue.trim()}
                  onClick={() => isStreaming ? activeRequest.current?.abort() : void handleSendMessage()}
                  aria-label={isStreaming ? "Stop answer" : "Send question"}
                  data-testid="button-send"
                >
                  {isStreaming ? (
                    activeRequest.current ? <Square className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowUp className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>
            <p id="chat-privacy-hint" className="max-w-3xl mx-auto mt-2 text-center text-xs text-muted-foreground">
              Remove personal identifiers, Aadhaar numbers, passwords, OTPs and confidential case details before sending.
            </p>
            <p className="max-w-3xl mx-auto mt-1 text-center text-xs text-muted-foreground/60">
              Adhikaar.AI provides legal information based on Indian law — not
              formal legal advice. Consult a licensed advocate for your specific
              situation.
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}
