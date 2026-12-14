import { useCallback, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, BookOpenCheck, ExternalLink, FileText, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";

interface SourceListItem {
  id: number;
  title: string;
  citation: string;
  officialUrl: string;
  sourceAsOf: string | null;
  status: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  chunkCount: number;
  reviewDue: boolean;
}

interface SourceChunk {
  ordinal: number;
  section: string | null;
  heading: string;
  content: string;
}

interface ReviewEvent {
  id: number;
  reviewerUserId: number | null;
  reviewerName: string | null;
  previousStatus: string;
  newStatus: string;
  reviewedContentSha256: string;
  reviewNote: string;
  createdAt: string;
}

interface SourceDetail {
  source: Omit<SourceListItem, "reviewDue" | "chunkCount"> & {
    jurisdiction: string;
    contentSha256: string;
    reviewedContentSha256: string | null;
  };
  chunks: SourceChunk[];
  currentDigest: string;
  integrityMatches: boolean;
  reviewDue: boolean;
  reviewWindowDays: number;
  qualifiedLawyer: boolean;
  history: ReviewEvent[];
}

function displayDate(value: string | null) {
  if (!value) return "Not reviewed";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString();
}

export default function LegalSourcesAdminPage() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const [sources, setSources] = useState<SourceListItem[]>([]);
  const [qualifiedLawyer, setQualifiedLawyer] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<SourceDetail | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/legal-sources", { credentials: "include" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "The legal source queue is unavailable.");
      setSources(data.sources ?? []);
      setQualifiedLawyer(data.qualifiedLawyer === true);
      setSelectedId(current => current ?? data.sources?.[0]?.id ?? null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "The legal source queue is unavailable.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (id: number, signal?: AbortSignal) => {
    setDetailLoading(true);
    setError("");
    setDetail(null);
    setReviewNote("");
    setConfirmed(false);
    try {
      const response = await fetch(`/api/legal-sources/${id}`, { credentials: "include", signal });
      const data = await response.json().catch(() => ({}));
      if (signal?.aborted) return;
      if (!response.ok) throw new Error(data.error ?? "The legal source could not be loaded.");
      setDetail(data);
      setQualifiedLawyer(data.qualifiedLawyer === true);
    } catch (loadError) {
      if (!signal?.aborted) setError(loadError instanceof Error ? loadError.message : "The legal source could not be loaded.");
    } finally {
      if (!signal?.aborted) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user?.isPlatformAdmin) {
      setLoading(false);
      return;
    }
    void loadQueue();
  }, [user?.isPlatformAdmin, loadQueue]);

  useEffect(() => {
    if (selectedId === null) return;
    const request = new AbortController();
    void loadDetail(selectedId, request.signal);
    return () => request.abort();
  }, [selectedId, loadDetail]);

  const saveReview = async (status: "active" | "archived") => {
    if (!detail || detail.source.id !== selectedId || busy) return;
    if (reviewNote.trim().length < 30) {
      setError("Write a review note of at least 30 characters.");
      return;
    }
    if (status === "active" && !confirmed) {
      setError("Confirm that you checked the displayed text against the cited official source and version.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/legal-sources/${detail.source.id}/review`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          expectedDigest: detail.currentDigest,
          reviewNote: reviewNote.trim(),
          confirmed,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "The review could not be saved.");
      setReviewNote("");
      setConfirmed(false);
      await loadQueue();
      await loadDetail(detail.source.id);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The review could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  if (!user?.isPlatformAdmin) {
    return <div className="min-h-screen bg-background p-6 text-foreground"><Card className="mx-auto mt-12 max-w-xl"><CardContent className="p-6">Platform staff access is required to review legal sources.</CardContent></Card></div>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Button variant="ghost" className="mb-2 -ml-3" onClick={() => setLocation("/admin/verifications")}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Verification queue
            </Button>
            <h1 className="text-2xl font-semibold">Legal source review</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Only active sources whose reviewed text and citation still match the saved approval digest can ground AI answers.</p>
          </div>
          <Button variant="outline" onClick={() => void loadQueue()} disabled={loading}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Refresh queue
          </Button>
        </div>

        {error && <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

        <div className="grid gap-5 lg:grid-cols-[310px_minmax(0,1fr)]">
          <Card className="h-fit">
            <CardHeader><CardTitle className="text-base">Sources ({sources.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {loading && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading sources…</div>}
              {!loading && sources.length === 0 && <p className="text-sm text-muted-foreground">No source text has been ingested yet.</p>}
              {sources.map((source) => (
                <button key={source.id} type="button" disabled={busy} onClick={() => setSelectedId(source.id)} className={`w-full rounded-md border p-3 text-left transition-colors hover:bg-muted/60 ${selectedId === source.id ? "border-primary bg-muted/50" : "border-border"}`}>
                  <span className="block text-sm font-medium">{source.title}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{source.citation}</span>
                  <span className="mt-2 inline-flex rounded-full bg-muted px-2 py-0.5 text-xs capitalize">{source.reviewDue ? "Review due" : source.status}</span>
                </button>
              ))}
            </CardContent>
          </Card>

          <section className="min-w-0 space-y-5">
            {(detailLoading || (detail && detail.source.id !== selectedId)) && <Card><CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading source text…</CardContent></Card>}
            {!detail && !detailLoading && <Card><CardContent className="p-6 text-sm text-muted-foreground">Select a source to inspect its exact imported text and review history.</CardContent></Card>}
            {detail && detail.source.id === selectedId && !detailLoading && <>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <CardTitle>{detail.source.title}</CardTitle>
                      <p className="mt-2 text-sm text-muted-foreground">{detail.source.citation} · {detail.source.jurisdiction} · Version: {detail.source.sourceAsOf ?? "not specified"}</p>
                    </div>
                    <a className="inline-flex items-center gap-2 text-sm text-primary underline-offset-4 hover:underline" href={detail.source.officialUrl} target="_blank" rel="noreferrer noopener">
                      Official source <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-md bg-muted/50 p-3"><span className="text-muted-foreground">Workflow status</span><p className="mt-1 font-medium capitalize">{detail.source.status}</p></div>
                    <div className="rounded-md bg-muted/50 p-3"><span className="text-muted-foreground">Last reviewed</span><p className="mt-1 font-medium">{displayDate(detail.source.reviewedAt)}</p></div>
                  </div>
                  {detail.source.reviewedAt && !detail.integrityMatches && <div role="status" className="flex gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />The imported text or citation changed after review. Retrieval will exclude this source until the current version is reviewed again.</div>}
                  {detail.reviewDue && <div role="status" className="flex gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />This source needs a review before it can ground answers again. Active sources require a valid review within the last {detail.reviewWindowDays} days.</div>}
                  <details className="rounded-md border">
                    <summary className="flex cursor-pointer list-none items-center gap-2 p-3 text-sm font-medium"><FileText className="h-4 w-4" />Imported text ({detail.chunks.length} chunks)</summary>
                    <div className="max-h-[34rem] space-y-4 overflow-y-auto border-t p-4">
                      {detail.chunks.map((chunk) => (
                        <article key={chunk.ordinal} className="border-b pb-4 last:border-0">
                          <h3 className="text-sm font-semibold">{chunk.heading || `Text chunk ${chunk.ordinal + 1}`}{chunk.section ? ` · Section ${chunk.section}` : ""}</h3>
                          <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-6 text-muted-foreground">{chunk.content}</pre>
                        </article>
                      ))}
                    </div>
                  </details>
                  <div className="rounded-md border border-border p-4">
                    <h2 className="flex items-center gap-2 font-medium"><BookOpenCheck className="h-4 w-4" />Review decision</h2>
                    <p className="mt-2 text-sm text-muted-foreground">Check the text against the linked official source and the stated version. Add a concise note describing what you checked, including any corrections or limits.</p>
                    {!qualifiedLawyer && <p className="mt-3 rounded-md bg-muted p-3 text-sm">Activation is restricted to a platform administrator whose advocate enrollment has been reviewed. You can inspect the source and archive it, but cannot activate it.</p>}
                    <Textarea className="mt-3 min-h-24" maxLength={2000} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Review note (30 to 2,000 characters)" />
                    <label className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
                      <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1 accent-primary" />
                      I checked the displayed text against the cited official source and version.
                    </label>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button onClick={() => void saveReview("active")} disabled={busy || !qualifiedLawyer || !confirmed || reviewNote.trim().length < 30}>
                        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Activate reviewed source
                      </Button>
                      <Button variant="outline" onClick={() => void saveReview("archived")} disabled={busy || reviewNote.trim().length < 30}>Archive source</Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle className="text-base">Review history</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {detail.history.length === 0 && <p className="text-sm text-muted-foreground">No decisions recorded.</p>}
                  {detail.history.map((event) => (
                    <div key={event.id} className="rounded-md border p-3 text-sm">
                      <p className="font-medium">{event.previousStatus} → {event.newStatus} <span className="font-normal text-muted-foreground">by {event.reviewerName ?? "former account"} · {displayDate(event.createdAt)}</span></p>
                      <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{event.reviewNote}</p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </>}
          </section>
        </div>
      </main>
    </div>
  );
}
