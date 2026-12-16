import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Loader2, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { hasSupportContact } from "@/lib/legal-contact";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type RequestRow = {
  id: string;
  category: string;
  subject: string;
  description: string;
  status: "open" | "in_review" | "resolved";
  acknowledgedAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type RequestEvent = {
  id: number;
  requestId: string;
  fromStatus: string | null;
  toStatus: string;
  publicMessage: string | null;
  createdAt: string;
};

const categories = [
  ["account", "Account access"],
  ["privacy", "Privacy request"],
  ["lawyer", "Lawyer profile or verification"],
  ["safety", "Safety or conduct"],
  ["billing", "Plans or payments"],
  ["other", "Other"],
] as const;

function reference(id: string) {
  return `ADH-${id.slice(0, 8).toUpperCase()}`;
}

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString();
}

function statusLabel(status: string) {
  return status === "in_review" ? "In review" : status === "resolved" ? "Resolved" : "Open";
}

export default function SupportRequestPortal() {
  const { user, loading: authLoading } = useAuth();
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [events, setEvents] = useState<RequestEvent[]>([]);
  const [category, setCategory] = useState("account");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submissionAvailable, setSubmissionAvailable] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lastSubmission = useRef<{ payload: string; id: string } | null>(null);

  const loadRequests = useCallback(async () => {
    if (!user) return undefined;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/support/mine", { credentials: "include" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Your requests are unavailable.");
      const rows: RequestRow[] = data.requests ?? [];
      setRequests(rows);
      setEvents(data.events ?? []);
      setSubmissionAvailable(typeof data.submissionAvailable === "boolean" ? data.submissionAvailable : null);
      return rows;
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Your requests are unavailable.");
      return undefined;
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { void loadRequests(); }, [loadRequests]);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || submitting || submissionAvailable !== true) return;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const payload = JSON.stringify([user.id, category, subject.trim(), description.trim()]);
      if (lastSubmission.current?.payload !== payload) {
        lastSubmission.current = { payload, id: crypto.randomUUID() };
      }
      const response = await fetch("/api/support", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, subject, description, submissionId: lastSubmission.current.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.reference !== "string") {
        throw new Error(data.error ?? "Your request could not be confirmed.");
      }
      lastSubmission.current = null;
      setSubject("");
      setDescription("");
      setNotice(`Request ${data.reference} received. You can track its status below.`);
      await loadRequests();
    } catch (submitError) {
      const attempted = lastSubmission.current;
      const rows = attempted ? await loadRequests() : undefined;
      if (attempted && rows?.some((request) => request.id === attempted.id)) {
        lastSubmission.current = null;
        setSubject("");
        setDescription("");
        setNotice(`Request ${reference(attempted.id)} received. You can track its status below.`);
      } else {
        setError(submitError instanceof Error ? submitError.message : "Your request could not be submitted.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="space-y-5 rounded-xl border border-border bg-card/40 p-4 sm:p-6" aria-labelledby="support-portal-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="support-portal-title" className="text-lg font-semibold text-foreground">In-app support requests</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">Submit an account support or privacy request and track staff updates here. Do not include passwords, OTPs, Aadhaar numbers, payment credentials, or confidential case details.</p>
        </div>
        {user?.isPlatformAdmin && <Button asChild size="sm" variant="outline"><Link href="/admin/support">Staff queue</Link></Button>}
      </div>

      {authLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Checking your account…</div>
      ) : !user ? (
        <div className="rounded-lg border border-border bg-background p-4 text-sm text-muted-foreground">
          <p>Sign in with a verified email to submit and track an in-app request.</p>
          <Button asChild size="sm" className="mt-3"><Link href="/auth">Sign in</Link></Button>
          {hasSupportContact && <p className="mt-3">You can also use the contact details on this page.</p>}
        </div>
      ) : user.emailVerified !== true ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">Verify your account email before submitting an in-app request.</p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {submissionAvailable === true ? <form onSubmit={submit} className="space-y-3 rounded-lg border border-border bg-background p-4">
            <label className="block space-y-1.5 text-sm">
              <span className="text-foreground">Request type</span>
              <select disabled={submitting} value={category} onChange={(event) => setCategory(event.target.value)} className="h-10 w-full rounded-md border border-input bg-card px-3 text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
                {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="text-foreground">Subject</span>
              <Input disabled={submitting} value={subject} onChange={(event) => setSubject(event.target.value)} minLength={4} maxLength={120} required placeholder="Briefly describe the request" />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="text-foreground">Details</span>
              <Textarea disabled={submitting} value={description} onChange={(event) => setDescription(event.target.value)} minLength={20} maxLength={4000} required rows={5} placeholder="Explain what happened and what help you need. Include dates or an app reference if relevant." />
              <span className="text-xs text-muted-foreground">{description.length}/4,000 characters. Do not include sensitive identity or payment data.</span>
            </label>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              Submit request
            </Button>
          </form> : (
            <p role="status" className="rounded-lg border border-border bg-background p-4 text-sm text-muted-foreground">
              {loading ? "Checking whether new requests are available…" : submissionAvailable === false
                ? hasSupportContact
                  ? "In-app support is temporarily closed. Use the contact details on this page."
                  : "In-app support is temporarily closed."
                : "Could not check whether new requests are available. Refresh your requests to try again."}
            </p>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-medium text-foreground">Your requests</h3>
              <Button size="sm" variant="ghost" onClick={() => void loadRequests()} disabled={loading} aria-label="Refresh requests"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
            </div>
            {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {loading && requests.length === 0 ? (
              <p className="text-sm text-muted-foreground">Loading requests…</p>
            ) : requests.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-5 text-sm text-muted-foreground">No in-app requests yet.</p>
            ) : requests.map((request) => {
              const requestEvents = events.filter((entry) => entry.requestId === request.id).slice(0, 6);
              return (
                <Card key={request.id} className="bg-background shadow-none">
                  <CardHeader className="p-4 pb-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-sm">{reference(request.id)} · {request.subject}</CardTitle>
                      <span className={`rounded-full px-2.5 py-1 text-xs ${request.status === "resolved" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}>{statusLabel(request.status)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{request.category} · Submitted {dateLabel(request.createdAt)}</p>
                  </CardHeader>
                  <CardContent className="space-y-3 p-4 pt-2">
                    {requestEvents.map((entry) => (
                      <div key={entry.id} className="border-l-2 border-primary/40 pl-3 text-sm">
                        <p className="text-foreground">{entry.publicMessage ?? statusLabel(entry.toStatus)}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{statusLabel(entry.toStatus)} · {dateLabel(entry.createdAt)}</p>
                      </div>
                    ))}
                    {request.status === "resolved" && <p className="flex items-center gap-2 text-xs text-primary"><ShieldCheck className="h-4 w-4" />Resolved {request.resolvedAt ? dateLabel(request.resolvedAt) : ""}</p>}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}
      <p className="text-xs leading-5 text-muted-foreground">This request form is not an emergency service or a substitute for contacting the appropriate authority or an advocate about urgent legal deadlines.</p>
    </section>
  );
}
