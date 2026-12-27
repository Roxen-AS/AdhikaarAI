import { useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";

export default function AccountPage() {
  const { user, logout, clearUser } = useAuth();
  const [, setLocation] = useLocation();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  const deleteAccount = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (confirmation !== "DELETE" || !password || deleting) return;
    setDeleting(true);
    setError("");
    try {
      const response = await fetch("/api/auth/account", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, confirmation }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error ?? "Account deletion could not be completed.");
        return;
      }
      clearUser();
      setLocation("/auth");
    } catch {
      setError("Could not reach the service. Your account was not confirmed as deleted; please try again.");
    } finally {
      setPassword("");
      setConfirmation("");
      setDeleting(false);
    }
  };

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
              <h1 className="text-2xl font-bold">Account &amp; privacy</h1>
              <p className="text-sm text-muted-foreground mt-1">Signed in as {user?.name} · {user?.email}</p>
            </div>
          </div>

          <div className="border-t border-border pt-5 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">Sign out</h2>
              <p className="text-sm text-muted-foreground">End this session on this device.</p>
            </div>
            <Button variant="outline" onClick={async () => {
              if (await logout()) setLocation("/auth");
              else setError("Sign-out could not be confirmed. Try again.");
            }} className="gap-2">
              <LogOut className="h-4 w-4" /> Sign out
            </Button>
          </div>
        </section>

        <section className="bg-card border border-destructive/30 rounded-2xl p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-4">
            <div className="rounded-xl bg-destructive/10 p-3 text-destructive"><Trash2 className="h-6 w-6" /></div>
            <div>
              <h2 className="text-xl font-bold">Delete account</h2>
              <p className="text-sm leading-6 text-muted-foreground mt-1">This removes your account and its conversations, messages, support requests and status history, Terms and Privacy Notice acknowledgment records, lawyer profile and cases, profile photo uploads, connections, and verification details from the service. This cannot be undone. Provider backups, soft-delete policies, or legally required records may remain for their configured retention periods.</p>
            </div>
          </div>

          {user?.isPlatformAdmin ? (
            <p className="rounded-xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">Administrator accounts cannot be deleted here. Transfer or remove administrator access first.</p>
          ) : (
            <form onSubmit={deleteAccount} className="space-y-4 border-t border-border pt-5">
              <div className="space-y-2">
                <Label htmlFor="delete-password">Confirm your password</Label>
                <Input id="delete-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="delete-confirmation">Type DELETE to confirm</Label>
                <Input id="delete-confirmation" autoComplete="off" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
              </div>
              <p className="text-xs text-muted-foreground">Cancel any active paid plan first. If you have a wallet balance, payment records or a past checkout attempt, <Link href="/support" className="text-primary underline">contact support for a deletion review</Link>. Never share your password or verification codes.</p>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button type="submit" variant="destructive" disabled={deleting || !password || confirmation !== "DELETE"}>
                {deleting ? "Deleting account…" : "Permanently delete account"}
              </Button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
