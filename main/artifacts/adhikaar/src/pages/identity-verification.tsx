import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, ShieldCheck, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";

type Verification = { role: string; status: string; available?: boolean; note?: string | null };

const lawyerReviewStatus: Record<string, string> = {
  unverified: "Not submitted",
  pending: "Under review",
  needs_changes: "Changes requested",
  rejected: "Not approved",
  revoked: "Approval revoked",
  verified: "Enrollment reviewed",
};

export default function IdentityVerificationPage() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const [verification, setVerification] = useState<Verification | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/verification/status", { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Verification status is unavailable");
        return response.json() as Promise<Verification>;
      })
      .then((data) => { if (active) setVerification(data); })
      .catch(() => { if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const isLawyer = user?.role === "lawyer";
  const status = verification?.status ?? "unverified";
  const statusLabel = loading
    ? "loading…"
    : loadError
      ? "unavailable"
      : !isLawyer && !verification?.available
        ? "not available"
        : isLawyer ? lawyerReviewStatus[status] ?? status : status.replaceAll("_", " ");
  return (
    <main className="min-h-screen bg-background text-foreground p-4 sm:p-8">
      <div className="max-w-2xl mx-auto space-y-6">
        <Button variant="ghost" onClick={() => setLocation(user?.role === "lawyer" ? "/lawyer/dashboard" : "/")} className="-ml-3 gap-2">
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
        <section className="bg-card border border-border rounded-2xl p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-4">
            <div className="rounded-xl bg-primary/10 p-3 text-primary"><ShieldCheck className="h-6 w-6" /></div>
            <div>
              <h1 className="text-2xl font-bold">Identity verification</h1>
              <p className="text-muted-foreground mt-1">Status: <span className="text-foreground capitalize">{statusLabel}</span></p>
            </div>
          </div>
          {loadError && <p role="alert" className="text-sm text-destructive">We couldn’t load your verification status. Try refreshing this page.</p>}
          {isLawyer ? (
            <>
              <p className="text-sm text-muted-foreground">
                {status === "pending" ? "Your enrollment details are with a reviewer. You can check for a decision from your lawyer profile."
                  : status === "verified" ? "Your Bar Council enrollment has been reviewed."
                  : "Open your lawyer profile to submit or update your State Bar Council and enrollment ID."}
              </p>
              {verification?.note && <p className="text-sm text-amber-400">Review note: {verification.note}</p>}
              <Button asChild variant="outline">
                <Link href="/lawyer/dashboard#enrollment-review">Open enrollment review</Link>
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm leading-6 text-muted-foreground">Aadhaar verification is not available yet. We have not enabled an authorized UIDAI verification route. Adhikaar.AI will not ask you to type your Aadhaar number or OTP into this site. You can continue using the service without Aadhaar verification.</p>
              <div className="flex items-start gap-3 rounded-xl border border-border bg-background/60 p-4 text-sm">
                <ShieldAlert className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                <p>Before enabling this optional check, we will complete the required UIDAI route, explain what data is shared, obtain your consent, and provide an alternative way to continue.</p>
              </div>
              {verification?.available && status === "verified" && <p className="text-sm text-emerald-400">Your identity verification is complete.</p>}
              {(!verification?.available || status !== "verified") && <p className="text-sm text-muted-foreground">You can continue using Adhikaar.AI without identity verification. We’ll offer this check after an authorized provider and consent flow are ready.</p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
