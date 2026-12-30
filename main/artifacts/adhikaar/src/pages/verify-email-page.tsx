import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Loader2, MailCheck, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

type Result = "loading" | "ready" | "verified" | "invalid" | "limited" | "error";

export default function VerifyEmailPage() {
  const [result, setResult] = useState<Result>("loading");
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const tokenRead = useRef(false);

  useEffect(() => {
    if (tokenRead.current) return;
    tokenRead.current = true;
    const linkToken = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(linkToken)) {
      setResult("invalid");
      return;
    }
    setToken(linkToken);
    setResult("ready");
  }, []);

  const verify = async () => {
    if (!token || submitting) return;
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/email/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (response.ok) {
        setToken("");
        setResult("verified");
      } else if (response.status === 400) {
        setToken("");
        setResult("invalid");
      } else {
        setResult(response.status === 429 ? "limited" : "error");
      }
    } catch {
      setResult("error");
    } finally {
      setSubmitting(false);
    }
  };

  const isSuccess = result === "verified";
  const title = result === "loading" ? "Loading verification…" : isSuccess ? "Email verified" : "Verify your email";
  const description = result === "loading"
    ? "Please wait while we prepare the verification step."
    : isSuccess
      ? "Your email address is verified. You can now sign in to Adhikaar.AI."
      : result === "error"
        ? "We couldn't verify your email right now. Try again."
        : result === "limited"
          ? "Too many attempts. Wait before trying again or request a new link."
        : result === "invalid"
          ? "This link is invalid, expired, or already used. Request a new verification email and try again."
          : "Select below to confirm this email address for your Adhikaar.AI account.";

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
      <section className="w-full max-w-md bg-card border border-border rounded-2xl shadow-xl p-7 text-center space-y-4">
        <div className={`mx-auto w-fit rounded-xl p-3 ${isSuccess ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
          {result === "loading" || submitting ? <Loader2 className="h-6 w-6 animate-spin" /> : isSuccess ? <MailCheck className="h-6 w-6" /> : result === "ready" ? <MailCheck className="h-6 w-6" /> : <ShieldAlert className="h-6 w-6" />}
        </div>
        <h1 className="text-2xl font-bold">{title}</h1>
        <p role="status" className="text-sm leading-6 text-muted-foreground">{description}</p>
        {(result === "ready" || result === "error" || result === "limited") && <Button onClick={verify} disabled={submitting} className="w-full bg-primary text-primary-foreground">{submitting ? "Verifying…" : result === "ready" ? "Verify email" : "Try again"}</Button>}
        {(result === "invalid" || result === "limited") && <Button asChild variant={result === "limited" ? "outline" : "default"} className="w-full"><Link href="/auth?action=resend-verification">Request a new verification email</Link></Button>}
        {result === "verified" && <Button asChild className="w-full bg-primary text-primary-foreground"><Link href="/auth">Continue to sign in</Link></Button>}
      </section>
    </main>
  );
}
