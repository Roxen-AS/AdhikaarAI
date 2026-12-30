import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { KeyRound, Loader2, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function ResetPasswordPage() {
  const { clearUser, retrySession } = useAuth();
  const [token, setToken] = useState<string | null>(null);
  const tokenRead = useRef(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (tokenRead.current) return;
    tokenRead.current = true;
    const linkToken = window.location.hash.slice(1);
    setToken(/^[A-Za-z0-9_-]{32,128}$/.test(linkToken) ? linkToken : "");
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const resetPassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || submitting) return;
    setError("");
    if (password !== confirmation) {
      setError("The passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 400 && data.invalidResetLink === true) {
          setToken("");
          return;
        }
        setError(data.error ?? "Could not reset your password.");
        return;
      }
      setToken("");
      setPassword("");
      setConfirmation("");
      if (data.sessionRevoked === true) clearUser();
      else retrySession();
      setCompleted(true);
    } catch {
      setError("Could not reach the service. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
      <section className="w-full max-w-md bg-card border border-border rounded-2xl shadow-xl p-6 sm:p-8 space-y-5">
        <div className="text-center space-y-3">
          <div className="mx-auto w-fit rounded-xl bg-primary/10 p-3 text-primary"><KeyRound className="h-6 w-6" /></div>
          <h1 className="text-2xl font-bold">Reset your password</h1>
          <p className="text-sm text-muted-foreground">Choose a new password for your Adhikaar.AI account.</p>
        </div>
        {completed ? (
          <div className="space-y-4 text-center">
            <p role="status" className="text-sm text-primary">Your password has been reset. Sign in with your new password.</p>
            <Button asChild className="w-full bg-primary text-primary-foreground"><Link href="/auth">Continue to sign in</Link></Button>
          </div>
        ) : token === null ? (
          <p role="status" className="text-center text-sm text-muted-foreground">Checking reset link…</p>
        ) : !token ? (
          <div className="space-y-4 text-center">
            <p className="text-sm text-muted-foreground flex items-center justify-center gap-2"><ShieldAlert className="h-4 w-4" /> This reset link is missing or expired.</p>
            <Button asChild variant="outline" className="w-full"><Link href="/auth?action=request-password-reset">Request another link</Link></Button>
          </div>
        ) : (
          <form onSubmit={resetPassword} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-password">New password</Label>
              <Input id="new-password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required />
              <p className="text-xs text-muted-foreground">Use at least 8 characters.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">Confirm new password</Label>
              <Input id="confirm-password" type="password" autoComplete="new-password" minLength={8} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full bg-primary text-primary-foreground" disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save new password"}
            </Button>
          </form>
        )}
      </section>
    </main>
  );
}
