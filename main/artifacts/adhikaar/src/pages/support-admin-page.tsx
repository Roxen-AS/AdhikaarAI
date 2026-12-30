import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Loader2, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

type QueueItem = {
  id: string;
  userId: number;
  userName: string;
  userEmail: string;
  category: string;
  subject: string;
  status: "open" | "in_review" | "resolved";
  acknowledgedAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type RequestDetail = QueueItem & { description: string };
type EventItem = { id: number; fromStatus: string | null; toStatus: string; publicMessage: string | null; createdAt: string };

function reference(id: string) { return `ADH-${id.slice(0, 8).toUpperCase()}`; }
function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString();
}
function statusLabel(status: string) {
  return status === "in_review" ? "In review" : status === "resolved" ? "Resolved" : "Open";
}

export default function SupportAdminPage() {
  const [, setLocation] = useLocation();
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [view, setView] = useState<"active" | "resolved">("active");
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [status, setStatus] = useState<QueueItem["status"]>("in_review");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRevision, setDetailRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/support/admin?view=${view}&page=${page}`, { credentials: "include" });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) throw new Error("Platform staff access is required.");
      if (!response.ok) throw new Error(data.error ?? "The support queue is unavailable.");
      const rows: QueueItem[] = data.requests ?? [];
      setQueue(rows);
      setHasNext(data.hasNext === true);
      setSelectedId((current) => rows.some((row) => row.id === current) ? current : rows[0]?.id ?? null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "The support queue is unavailable.");
    } finally {
      setLoading(false);
    }
  }, [page, view]);

  const loadDetail = useCallback(async (id: string, signal: AbortSignal) => {
    setDetailLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/support/admin/${id}`, { credentials: "include", signal });
      const data = await response.json().catch(() => ({}));
      if (signal.aborted) return;
      if (!response.ok) throw new Error(data.error ?? "The request could not be loaded.");
      setDetail(data.request);
      setEvents(data.events ?? []);
      setStatus(data.request.status === "resolved" ? "resolved" : "in_review");
      setMessage("");
    } catch (loadError) {
      if (signal.aborted) return;
      setError(loadError instanceof Error ? loadError.message : "The request could not be loaded.");
      setDetail(null);
    } finally {
      if (!signal.aborted) setDetailLoading(false);
    }
  }, []);

  useEffect(() => { void loadQueue(); }, [loadQueue]);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setEvents([]);
    if (selectedId) void loadDetail(selectedId, controller.signal);
    else setDetailLoading(false);
    return () => controller.abort();
  }, [selectedId, detailRevision, loadDetail]);

  const saveUpdate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!detail || detail.id !== selectedId || detailLoading || loading || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/support/admin/${detail.id}/update`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, message, expectedUpdatedAt: detail.updatedAt }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "The update could not be saved.");
      setNotice("Status and public update saved.");
      setDetail(null);
      setDetailRevision((current) => current + 1);
      await loadQueue();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The update could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
          <div>
            <Button asChild variant="ghost" size="sm" className="mb-2 -ml-3"><Link href="/support"><ArrowLeft className="mr-2 h-4 w-4" />Support & contact</Link></Button>
            <h1 className="text-2xl font-bold">Support request queue</h1>
            <p className="mt-1 text-sm text-muted-foreground">Review user requests and send a public status update. Do not copy sensitive details into notification emails.</p>
          </div>
          <Button variant="outline" onClick={() => { setDetailRevision((current) => current + 1); void loadQueue(); }} disabled={loading || saving}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />Refresh</Button>
        </header>

        {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm text-primary">{notice}</p>}
        <div className="grid gap-5 lg:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.5fr)]">
          <Card className="h-fit">
            <CardHeader className="space-y-3 pb-3">
              <CardTitle className="text-base">Requests</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={view === "active" ? "default" : "outline"} disabled={loading || saving} onClick={() => { setView("active"); setPage(1); }}>Active</Button>
                <Button size="sm" variant={view === "resolved" ? "default" : "outline"} disabled={loading || saving} onClick={() => { setView("resolved"); setPage(1); }}>Resolved</Button>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={loading || saving || page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <span className="text-xs text-muted-foreground">Page {page}</span>
                <Button size="sm" variant="outline" disabled={loading || saving || !hasNext} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {loading && queue.length === 0 ? <p className="text-sm text-muted-foreground">Loading queue…</p> : queue.length === 0 ? <p className="text-sm text-muted-foreground">No requests found.</p> : queue.map((item) => (
                <button key={item.id} type="button" disabled={saving || loading} onClick={() => setSelectedId(item.id)} className={`w-full rounded-lg border p-3 text-left transition-colors ${selectedId === item.id ? "border-primary bg-primary/10" : "border-border bg-background hover:bg-muted/50"}`}>
                  <span className="flex items-center justify-between gap-2"><span className="font-medium">{reference(item.id)}</span><span className="text-xs text-muted-foreground">{statusLabel(item.status)}</span></span>
                  <span className="mt-1 block truncate text-sm text-foreground">{item.subject}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{item.userName} · {item.category} · {dateLabel(item.createdAt)}</span>
                </button>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5 sm:p-6">
              {detailLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading request…</p> : !detail || detail.id !== selectedId ? <p className="text-sm text-muted-foreground">Select a request to review it.</p> : (
                <div className="space-y-5">
                  <div className="space-y-1 border-b border-border pb-4">
                    <p className="text-xs font-medium uppercase tracking-wider text-primary">{reference(detail.id)} · {detail.category}</p>
                    <h2 className="text-xl font-semibold">{detail.subject}</h2>
                    <p className="text-sm text-muted-foreground">{detail.userName} · <a className="underline" href={`mailto:${detail.userEmail}`}>{detail.userEmail}</a> · Submitted {dateLabel(detail.createdAt)}</p>
                  </div>
                  <div className="whitespace-pre-wrap rounded-lg border border-border bg-background p-4 text-sm leading-6">{detail.description}</div>
                  <div className="space-y-3">
                    <h3 className="font-medium">Public history</h3>
                    {events.map((entry) => <div key={entry.id} className="border-l-2 border-primary/40 pl-3 text-sm"><p>{entry.publicMessage ?? statusLabel(entry.toStatus)}</p><p className="mt-1 text-xs text-muted-foreground">{statusLabel(entry.toStatus)} · {dateLabel(entry.createdAt)}</p></div>)}
                  </div>
                  {detail.status !== "resolved" && (
                    <form onSubmit={saveUpdate} className="space-y-3 rounded-lg border border-border bg-background p-4">
                      <h3 className="font-medium">Send a public update</h3>
                      <label className="block space-y-1.5 text-sm"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value as QueueItem["status"])} className="h-10 w-full rounded-md border border-input bg-card px-3 text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"><option value="in_review">In review</option><option value="resolved">Resolved</option><option value="open">Open</option></select></label>
                      <label className="block space-y-1.5 text-sm"><span>Message shown to the user</span><Textarea value={message} onChange={(event) => setMessage(event.target.value)} minLength={10} maxLength={2000} required rows={4} placeholder="Explain the status or the resolution in clear language." /></label>
                      <p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4" />This message is visible to the requester and becomes part of the audit history.</p>
                      <Button type="submit" disabled={saving || loading}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}Save update</Button>
                    </form>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}
