import { useCallback, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, BadgeCheck, BookOpenCheck, ClipboardCheck, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";

interface PendingLawyer {
  userId: number;
  name: string;
  requiresCorrection?: boolean;
  barId: string | null;
  barCouncil: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
}

interface ReviewEvent {
  id: number;
  lawyerUserId: number;
  reviewerUserId: number | null;
  previousStatus: string;
  newStatus: string;
  note: string | null;
  evidenceType: string | null;
  evidenceReference: string | null;
  createdAt: string;
}

function reviewKey(lawyer: PendingLawyer): string {
  return `${lawyer.userId}:${lawyer.reviewedAt ?? lawyer.submittedAt ?? ""}`;
}

type EvidenceType = "state_council_roll" | "state_council_confirmation" | "no_public_source";

export default function VerificationAdminPage() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const [pending, setPending] = useState<PendingLawyer[]>([]);
  const [reviews, setReviews] = useState<ReviewEvent[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [evidenceTypes, setEvidenceTypes] = useState<Record<string, EvidenceType | "">>({});
  const [confirmedMatches, setConfirmedMatches] = useState<Record<string, boolean>>({});
  const [evidenceReferences, setEvidenceReferences] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [approvedId, setApprovedId] = useState("");
  const [approvedLawyer, setApprovedLawyer] = useState<PendingLawyer | null>(null);
  const [lookingUp, setLookingUp] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [pendingResponse, reviewsResponse] = await Promise.all([
        fetch("/api/verification/lawyers/pending", { credentials: "include" }),
        fetch("/api/verification/lawyers/reviews", { credentials: "include" }),
      ]);
      if (pendingResponse.status === 403 || reviewsResponse.status === 403) throw new Error("Staff account access is required.");
      if (!pendingResponse.ok || !reviewsResponse.ok) throw new Error("The verification queue is unavailable.");
      const [pendingData, reviewsData] = await Promise.all([pendingResponse.json(), reviewsResponse.json()]);
      setPending(pendingData);
      setReviews(reviewsData);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "The verification queue is unavailable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (user?.isPlatformAdmin) void loadQueue(); else setLoading(false); }, [user?.isPlatformAdmin, loadQueue]);

  const lookupApproved = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setApprovedLawyer(null);
    setLookingUp(true);
    setLoadError("");
    try {
      const response = await fetch(`/api/verification/lawyers/approved/${encodeURIComponent(approvedId.trim())}`, { credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The approved profile could not be loaded.");
      setApprovedLawyer(data);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "The approved profile could not be loaded.");
    } finally {
      setLookingUp(false);
    }
  };

  const review = async (lawyer: PendingLawyer, status: "verified" | "rejected" | "needs_changes" | "revoked") => {
    if ((notes[reviewKey(lawyer)] ?? "").trim().length < 5) {
      setLoadError("Add a review note of at least 5 characters before saving a decision.");
      return;
    }
    const evidenceType = evidenceTypes[reviewKey(lawyer)];
    if (!evidenceType) {
      setLoadError("Select the source used to review this enrollment.");
      return;
    }
    if (status === "verified" && evidenceType === "no_public_source") {
      setLoadError("A profile can only be approved after checking the State Bar Council roll or receiving direct Council confirmation.");
      return;
    }
    if (status === "verified" && !confirmedMatches[reviewKey(lawyer)]) {
      setLoadError("Confirm that the name, enrollment ID, and current status match the State Bar Council record.");
      return;
    }
    if ((evidenceReferences[reviewKey(lawyer)] ?? "").trim().length < 8) {
      setLoadError("Add the official source URL or Council reference and date.");
      return;
    }
    setBusyId(lawyer.userId);
    setLoadError("");
    try {
      const response = await fetch(`/api/verification/lawyer/${lawyer.userId}/review`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          expectedRevision: lawyer.reviewedAt ?? lawyer.submittedAt,
          note: notes[reviewKey(lawyer)] ?? "",
          evidenceType,
          confirmedEnrollmentMatch: status === "verified" && confirmedMatches[reviewKey(lawyer)] === true,
          evidenceReference: evidenceReferences[reviewKey(lawyer)] ?? "",
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Review could not be saved.");
      if (status === "revoked") setApprovedLawyer(null);
      setNotes((current) => ({ ...current, [reviewKey(lawyer)]: "" }));
      setEvidenceTypes((current) => ({ ...current, [reviewKey(lawyer)]: "" }));
      setEvidenceReferences((current) => ({ ...current, [reviewKey(lawyer)]: "" }));
      await loadQueue();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Review could not be saved.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <header className="h-16 border-b border-border bg-card/50 px-4 sm:px-8 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => setLocation("/")} aria-label="Back to app"><ArrowLeft className="h-4 w-4" /></Button>
          <BadgeCheck className="h-5 w-5 text-primary" />
          <span className="font-semibold text-sm">Lawyer Verification</span>
        </div>
        <div className="flex items-center gap-2">
          {user?.isPlatformAdmin && <Button variant="outline" size="sm" onClick={() => setLocation("/admin/legal-sources")} className="gap-2"><BookOpenCheck className="h-3.5 w-3.5" /> Legal sources</Button>}
          {user?.isPlatformAdmin && <Button variant="outline" size="sm" onClick={() => void loadQueue()} disabled={loading} className="gap-2"><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>}
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 sm:p-8 space-y-8">
        <section>
          <h1 className="text-2xl font-bold">Review lawyer enrollment</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Match the applicant’s name and enrollment ID to the relevant State Bar Council’s official roll, and confirm current status or obtain direct Council confirmation before approval. Record the source, date, and reason for every decision. Do not approve based only on a profile, visiting card, or unverified document.</p>
        </section>

        {loadError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">{loadError}</div>}
        {!user?.isPlatformAdmin && !loading ? (
          <div role="alert" className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">This account is not authorized to review lawyer submissions.</div>
        ) : loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
        ) : (
          <>
            <section className="space-y-4">
              <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Pending submissions</h2><span className="text-xs text-muted-foreground">{pending.length} pending</span></div>
              {pending.length === 0 && (
                <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">No lawyer submissions are waiting for review.</div>
              )}
              <form onSubmit={(event) => void lookupApproved(event)} className="flex flex-wrap items-end gap-2">
                <label className="space-y-1 text-sm">
                  <span>Approved lawyer account ID</span>
                  <Input value={approvedId} onChange={(event) => { setApprovedId(event.target.value); setApprovedLawyer(null); }} inputMode="numeric" pattern="[0-9]+" required disabled={lookingUp || busyId !== null} />
                </label>
                <Button type="submit" variant="outline" disabled={lookingUp || busyId !== null}>Find approved profile</Button>
              </form>
              {(approvedLawyer ? [approvedLawyer, ...pending] : pending).map((lawyer) => (
                <article key={reviewKey(lawyer)} className="rounded-2xl border border-border bg-card p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold">{lawyer.name}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">{lawyer.barCouncil || "Bar Council not supplied"}</p>
                      <p className="text-sm font-medium">Enrollment ID: {lawyer.barId || "Not supplied"}</p>
                    </div>
                    <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-200">{lawyer === approvedLawyer ? "Approved" : "Pending"}</span>
                  </div>
                  {lawyer.submittedAt && <p className="text-xs text-muted-foreground">Submitted {new Date(lawyer.submittedAt).toLocaleString("en-IN")}</p>}
                  <div className="space-y-2">
                    <label className="block text-sm font-medium" htmlFor={`evidence-type-${lawyer.userId}`}>Review source</label>
                    <select
                      id={`evidence-type-${lawyer.userId}`}
                      value={evidenceTypes[reviewKey(lawyer)] ?? ""}
                      onChange={(event) => { setConfirmedMatches(current => ({ ...current, [reviewKey(lawyer)]: false })); setEvidenceTypes((current) => ({ ...current, [reviewKey(lawyer)]: event.target.value as EvidenceType | "" })); }}
                      className="h-10 w-full rounded-md border border-border bg-input px-3 text-sm text-foreground"
                    >
                      <option value="">Choose a review source</option>
                      <option value="state_council_roll">State Bar Council official roll</option>
                      <option value="state_council_confirmation">Direct State Bar Council confirmation</option>
                      <option value="no_public_source">No reliable official source found</option>
                    </select>
                    <Textarea
                      value={evidenceReferences[reviewKey(lawyer)] ?? ""}
                      onChange={(event) => setEvidenceReferences((current) => ({ ...current, [reviewKey(lawyer)]: event.target.value.slice(0, 1000) }))}
                      placeholder="Official source URL or Council reference and date checked. Do not include Aadhaar or private identity documents."
                      className="bg-input border-border min-h-16"
                      maxLength={1000}
                      aria-label={`Evidence reference for ${lawyer.name}`}
                    />
                  </div>
                  <Textarea
                    aria-label="Decision reason shared with the lawyer"
                    value={notes[reviewKey(lawyer)] ?? ""}
                    onChange={(event) => setNotes((current) => ({ ...current, [reviewKey(lawyer)]: event.target.value.slice(0, 1000) }))}
                    placeholder="Required reason shared with the lawyer. Keep private evidence and identity numbers out of this note."
                    className="bg-input border-border min-h-20"
                    maxLength={1000}
                  />
                  {lawyer.userId === user?.id ? (
                    <p className="text-sm text-muted-foreground">Another staff member must review your enrollment.</p>
                  ) : lawyer === approvedLawyer ? (
                    <div className="space-y-2">
                      <p className="text-sm text-muted-foreground">Revoking approval hides the profile and prevents new connection requests. The lawyer can submit their enrollment details for a fresh review.</p>
                      <Button variant="destructive" onClick={() => void review(lawyer, "revoked")} disabled={busyId !== null}>Revoke enrollment approval</Button>
                    </div>
                  ) : <div className="flex flex-wrap gap-2">
                    <label className="flex w-full items-start gap-2 text-sm text-muted-foreground">
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-primary"
                        checked={confirmedMatches[reviewKey(lawyer)] === true}
                        disabled={busyId !== null || lawyer.requiresCorrection || !evidenceTypes[reviewKey(lawyer)] || evidenceTypes[reviewKey(lawyer)] === "no_public_source"}
                        onChange={(event) => setConfirmedMatches(current => ({ ...current, [reviewKey(lawyer)]: event.target.checked }))}
                      />
                      I confirmed that the applicant’s name, enrollment ID, and current status match the State Bar Council record.
                    </label>
                    <Button onClick={() => void review(lawyer, "verified")} disabled={busyId !== null || lawyer.requiresCorrection || !confirmedMatches[reviewKey(lawyer)] || evidenceTypes[reviewKey(lawyer)] === "no_public_source"} className="gap-2"><ClipboardCheck className="h-4 w-4" /> Approve</Button>
                    <Button variant="outline" onClick={() => void review(lawyer, "needs_changes")} disabled={busyId !== null}>Request changes</Button>
                    <Button variant="destructive" onClick={() => void review(lawyer, "rejected")} disabled={busyId !== null}>Reject</Button>
                  </div>}
                </article>
              ))}
            </section>

            <section className="space-y-3">
              <h2 className="text-lg font-semibold">Recent review history</h2>
              {reviews.length === 0 ? (
                <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">No decisions have been recorded.</div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border bg-card">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead className="border-b border-border text-xs text-muted-foreground"><tr><th className="p-3">Date</th><th className="p-3">Lawyer account</th><th className="p-3">Decision</th><th className="p-3">Reviewer</th><th className="p-3">Source</th><th className="p-3">Evidence reference</th><th className="p-3">Reason</th></tr></thead>
                    <tbody>{reviews.map((event) => <tr key={event.id} className="border-b border-border/60 last:border-0"><td className="p-3 whitespace-nowrap">{new Date(event.createdAt).toLocaleDateString("en-IN")}</td><td className="p-3">#{event.lawyerUserId}</td><td className="p-3 capitalize">{event.newStatus.replaceAll("_", " ")}</td><td className="p-3">{event.reviewerUserId ? `#${event.reviewerUserId}` : "Former staff"}</td><td className="p-3">{event.evidenceType?.replaceAll("_", " ") || "Legacy record"}</td><td className="p-3 max-w-xs truncate" title={event.evidenceReference ?? ""}>{event.evidenceReference || "—"}</td><td className="p-3 max-w-xs truncate" title={event.note ?? ""}>{event.note || "—"}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
