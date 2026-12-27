import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Scale, Eye, EyeOff, Loader2, User, Briefcase } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { LEGAL_DOCUMENTS_PUBLISHED, LEGAL_DOCUMENT_VERSIONS } from "@workspace/api-zod";
import logoPath from "@assets/AdikaarAI_Logo_1775754358123.png";

type Tab = "login" | "signup";
type Role = "citizen" | "lawyer";

export default function AuthPage() {
  const [tab, setTab] = useState<Tab>("login");
  const [role, setRole] = useState<Role>("citizen");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const action = new URLSearchParams(useSearch()).get("action");
  const [forgotPassword, setForgotPassword] = useState(() => action === "request-password-reset");
  const [resendMode, setResendMode] = useState(() => action === "resend-verification");
  const [notice, setNotice] = useState("");
  const [verificationEmail, setVerificationEmail] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acknowledgedPrivacyNotice, setAcknowledgedPrivacyNotice] = useState(false);
  const [legalAcceptanceRequired, setLegalAcceptanceRequired] = useState(false);
  const [signupAvailable, setSignupAvailable] = useState(false);
  const [accountEmailAvailable, setAccountEmailAvailable] = useState<boolean | null>(null);
  const requestingAccountEmail = forgotPassword || resendMode;
  const [inviteOnly, setInviteOnly] = useState(false);
  const [invitationCode, setInvitationCode] = useState("");
  const [signupStatusMessage, setSignupStatusMessage] = useState("Checking account setup…");
  const [checkingSignup, setCheckingSignup] = useState(true);
  const [signupCheckAttempt, setSignupCheckAttempt] = useState(0);
  const { login } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  // Consent belongs to one account and one sign-in or registration flow.
  useEffect(() => {
    setAcceptedTerms(false);
    setAcknowledgedPrivacyNotice(false);
    setLegalAcceptanceRequired(false);
  }, [email, tab, role, forgotPassword, resendMode]);

  useEffect(() => {
    if (tab !== "signup" && !requestingAccountEmail) return;
    let active = true;
    const controller = new AbortController();
    // A native client may be the first request to wake the staging API.
    const slowNotice = window.setTimeout(() => {
      setSignupStatusMessage("The service is taking longer to respond. We’re still checking account setup…");
    }, 10_000);
    const timeout = window.setTimeout(() => controller.abort(), 120_000);
    setCheckingSignup(true);
    setSignupAvailable(false);
    setAccountEmailAvailable(null);
    setSignupStatusMessage("Checking account setup…");
    fetch("/api/auth/signup-status", {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Signup availability is unavailable");
        return response.json() as Promise<{ available: boolean; message: string | null; inviteOnly?: boolean; accountEmailAvailable?: boolean }>;
      })
      .then((data) => {
        if (!active) return;
        setSignupAvailable(data.available === true);
        setInviteOnly(data.inviteOnly === true);
        setAccountEmailAvailable(data.accountEmailAvailable !== false); // Older APIs let the request itself report availability.
        setSignupStatusMessage(data.available ? "" : (data.message ?? "Account creation is temporarily unavailable."));
      })
      .catch(() => {
        if (!active) return;
        setSignupAvailable(false);
        setSignupStatusMessage("We couldn’t check whether account creation is available.");
      })
      .finally(() => {
        window.clearTimeout(slowNotice);
        window.clearTimeout(timeout);
        if (active) setCheckingSignup(false);
      });
    return () => {
      active = false;
      window.clearTimeout(slowNotice);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [tab, requestingAccountEmail, signupCheckAttempt]);

  const signupClosed = tab === "signup" && !requestingAccountEmail && !signupAvailable;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signupClosed || loading || (requestingAccountEmail && (checkingSignup || accountEmailAvailable !== true))) return;
    setLoading(true);
    try {
      const legalAcceptance = {
        acceptedTerms,
        acknowledgedPrivacyNotice,
        termsVersion: LEGAL_DOCUMENT_VERSIONS.terms,
        privacyNoticeVersion: LEGAL_DOCUMENT_VERSIONS.privacyNotice,
      };
      const body =
        forgotPassword || resendMode
          ? { email }
          : tab === "signup"
          ? { name, email, password, role, ...(inviteOnly ? { invitationCode } : {}), ...legalAcceptance }
          : { email, password, ...(legalAcceptanceRequired ? legalAcceptance : {}) };

      const endpoint = resendMode ? "/api/auth/email/resend-verification" : forgotPassword ? "/api/auth/password-reset/request" : `/api/auth/${tab}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });

      const data = await res.json();
      if (requestingAccountEmail && res.status === 503) {
        setAccountEmailAvailable(false);
        return;
      }
      if (resendMode) {
        setNotice(res.ok ? (data.message ?? "If verification is needed, a new email has been sent.") : (data.error ?? "Could not resend the verification email."));
        return;
      }
      if (forgotPassword) {
        if (res.ok) setNotice(data.message ?? "If an account exists, password reset instructions have been sent.");
        else setNotice(data.error ?? "Password recovery is unavailable right now.");
        return;
      }
      if (!res.ok) {
        if (data.legalDocumentVersionConflict) {
          setAcceptedTerms(false);
          setAcknowledgedPrivacyNotice(false);
          setNotice(data.error);
          return;
        }
        if (data.signupPaused) {
          setSignupAvailable(false);
          setSignupStatusMessage(data.error ?? "Account creation is temporarily unavailable.");
          return;
        }
        if (data.legalAcceptanceRequired) {
          setLegalAcceptanceRequired(true);
          setNotice(data.error ?? "Review the current Terms and Privacy Notice to continue.");
          return;
        }
        if (tab === "signup" && (data.accountAlreadyExists || data.emailVerificationRequired)) {
          setInvitationCode("");
          setName("");
        }
        if (data.accountAlreadyExists && tab === "signup") {
          setVerificationEmail(email.trim());
          setNotice("An account already exists for this email. Sign in or request a new verification email.");
          setPassword("");
          setTab("login");
          return;
        }
        if (data.emailVerificationRequired) {
          setVerificationEmail(email.trim());
          setNotice(data.error ?? "Verify your email address before signing in.");
          setPassword("");
          setTab("login");
          return;
        }
        toast({ title: "Error", description: data.error, variant: "destructive" });
        return;
      }

      if (data.emailVerificationRequired) {
        setInvitationCode("");
        setVerificationEmail(email.trim());
        setNotice("We sent a verification link to your email. Open it to finish creating your account, then sign in.");
        setPassword("");
        setName("");
        setTab("login");
        return;
      }

      login(data);
    } catch {
      toast({ title: "Error", description: "Something went wrong. Try again.", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img src={logoPath} alt="Adhikaar.AI" className="mx-auto mb-4 h-14 w-14 object-contain" />
          <h1 className="text-2xl font-semibold">Adhikaar.AI</h1>
          <p className="text-muted-foreground text-sm">India's Legal AI Platform</p>
        </div>

        <div className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden">
          {/* Tabs */}
          {!forgotPassword && !resendMode && <div className="flex border-b border-border">
            {(["login", "signup"] as Tab[]).map((t) => (
              <button
                key={t}
                disabled={loading}
                className={`flex-1 py-3.5 text-sm font-semibold capitalize transition-colors ${
                  tab === t
                    ? "text-primary border-b-2 border-primary bg-primary/5"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => { setTab(t); setNotice(""); setVerificationEmail(""); setAcceptedTerms(false); setAcknowledgedPrivacyNotice(false); setLegalAcceptanceRequired(false); }}
              >
                {t === "login" ? "Sign In" : "Create Account"}
              </button>
            ))}
          </div>}

          <form onSubmit={handleSubmit} aria-busy={loading}>
            <fieldset disabled={loading} className="min-w-0 p-6 space-y-4">
            {resendMode && <div className="space-y-1"><h2 className="text-lg font-semibold">Request a new verification email</h2><p className="text-sm text-muted-foreground">Enter the email address you used to create your account.</p></div>}
            {forgotPassword && <div className="space-y-1"><h2 className="text-lg font-semibold">Forgot your password?</h2><p className="text-sm text-muted-foreground">Enter your account email and we’ll send a reset link if an account exists.</p></div>}
            {signupClosed ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 p-3 text-sm text-muted-foreground">
                <p role="status">{signupStatusMessage}</p>
                {!checkingSignup && <Button type="button" size="sm" variant="outline" onClick={() => setSignupCheckAttempt(attempt => attempt + 1)}>Check again</Button>}
              </div>
            ) : (
              <>
              {/* Role selector — signup only */}
              {!forgotPassword && tab === "signup" && (
                <div className="space-y-2">
                  <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">I am a</Label>
                  <div className="grid grid-cols-2 gap-3">
                    {(["citizen", "lawyer"] as Role[]).map((r) => (
                      <button
                        type="button"
                        key={r}
                        aria-pressed={role === r}
                        onClick={() => setRole(r)}
                        className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all ${
                          role === r
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:border-primary/40"
                        }`}
                      >
                        {r === "citizen" ? <User className="h-6 w-6" /> : <Briefcase className="h-6 w-6" />}
                        <span className="text-sm font-semibold capitalize">{r}</span>
                        <span className="text-xs text-center leading-tight opacity-70">
                          {r === "citizen" ? "Seeking legal help" : "Legal professional"}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {!forgotPassword && !resendMode && tab === "signup" && signupAvailable && inviteOnly && (
                <div className="space-y-1.5">
                  <Label htmlFor="invitation-code">Pilot invitation code</Label>
                  <Input id="invitation-code" type="password" value={invitationCode} onChange={(event) => setInvitationCode(event.target.value)} autoComplete="off" maxLength={32} required />
                  <p className="text-sm text-muted-foreground">Use the email address and code from your invitation.</p>
                </div>
              )}

              {!forgotPassword && tab === "signup" && (
                <div className="space-y-1.5">
                  <Label htmlFor="name" className="text-sm font-medium">Full Name</Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your full name"
                    required
                    className="bg-input border-border"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-sm font-medium">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setNotice(""); setVerificationEmail(""); }}
                  placeholder="you@example.com"
                  required
                  className="bg-input border-border"
                />
              </div>

              {!forgotPassword && !resendMode && <div className="space-y-1.5">
                <Label htmlFor="password" className="text-sm font-medium">Password</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPass ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tab === "signup" ? "Min. 8 characters" : "Your password"}
                    required
                    className="bg-input border-border pr-10"
                  />
                  <button
                    type="button"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowPass((v) => !v)}
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>}

              {notice && <div className="rounded-lg border border-border bg-background/60 p-3 text-sm text-muted-foreground" role="status">{notice}{verificationEmail && <Button type="button" variant="link" className="mt-1 h-auto p-0 text-primary" onClick={() => { setEmail(verificationEmail); setNotice(""); setVerificationEmail(""); setResendMode(true); }} disabled={loading}>Resend verification email</Button>}</div>}

              {!forgotPassword && !resendMode && (tab === "signup" || legalAcceptanceRequired) && (
                <div className="space-y-3 rounded-lg border border-border bg-background/40 p-3">
                  {!LEGAL_DOCUMENTS_PUBLISHED && (
                    <p className="text-sm leading-5 text-muted-foreground" role="note">
                      The Terms and Privacy Notice are drafts for pilot review. Read both before continuing.
                    </p>
                  )}
                  <div className="flex items-start gap-3 text-sm leading-5">
                    <Checkbox id="accept-terms" checked={acceptedTerms} onCheckedChange={(checked) => setAcceptedTerms(checked === true)} className="mt-0.5" />
                    <Label htmlFor="accept-terms" className="cursor-pointer font-normal">I agree to the <a href="/terms" target="_blank" rel="noreferrer" className="text-primary underline">Terms of Service</a> (version {LEGAL_DOCUMENT_VERSIONS.terms}).</Label>
                  </div>
                  <div className="flex items-start gap-3 text-sm leading-5">
                    <Checkbox id="acknowledge-privacy" checked={acknowledgedPrivacyNotice} onCheckedChange={(checked) => setAcknowledgedPrivacyNotice(checked === true)} className="mt-0.5" />
                    <Label htmlFor="acknowledge-privacy" className="cursor-pointer font-normal">I have read the <a href="/privacy" target="_blank" rel="noreferrer" className="text-primary underline">Privacy Notice</a> (version {LEGAL_DOCUMENT_VERSIONS.privacyNotice}).</Label>
                  </div>
                </div>
              )}

              {requestingAccountEmail && (checkingSignup || accountEmailAvailable !== true) && (
                <div role="status" className="rounded-lg border border-border bg-background/60 p-3 text-sm text-muted-foreground">
                  {checkingSignup ? signupStatusMessage : accountEmailAvailable === false
                    ? "Account email is currently unavailable. Contact support for help accessing your account."
                    : "We couldn’t check whether account email is available."}
                  {!checkingSignup && (
                    <Button type="button" variant="link" className="mt-1 block h-auto p-0 text-primary" onClick={() => setSignupCheckAttempt(attempt => attempt + 1)}>
                      Check again
                    </Button>
                  )}
                </div>
              )}

              <Button
                type="submit"
                className="w-full bg-primary text-primary-foreground hover:bg-primary/90 h-11 font-semibold mt-2"
                disabled={loading || (requestingAccountEmail && (checkingSignup || accountEmailAvailable !== true)) || (!forgotPassword && !resendMode && ((tab === "signup" && !signupAvailable) || ((tab === "signup" || legalAcceptanceRequired) && (!acceptedTerms || !acknowledgedPrivacyNotice))))}
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : resendMode ? (
                  "Send verification email"
                ) : forgotPassword ? (
                  "Send reset link"
                ) : tab === "login" ? (
                  "Sign In"
                ) : !signupAvailable ? (
                  checkingSignup ? "Checking availability…" : "Sign-up unavailable"
                ) : (
                  `Create ${role === "lawyer" ? "Lawyer" : "Citizen"} Account`
                )}
              </Button>
              </>
            )}

            {resendMode ? <p className="text-center text-xs"><button type="button" className="text-primary hover:underline" onClick={() => { setResendMode(false); setNotice(""); setLocation("/auth", { replace: true }); }}>Back to sign in</button></p> : forgotPassword ? <p className="text-center text-xs text-muted-foreground pt-1"><button type="button" className="text-primary hover:underline font-medium" onClick={() => { setForgotPassword(false); setNotice(""); setLocation("/auth", { replace: true }); }}>Back to sign in</button></p> : tab === "login" ? <p className="text-right text-xs"><button type="button" className="text-primary hover:underline" onClick={() => { setForgotPassword(true); setNotice(""); setVerificationEmail(""); }}>Forgot password?</button></p> : null}

            {!forgotPassword && !resendMode && <p className="text-center text-xs text-muted-foreground pt-1">
              {tab === "login" ? "Don't have an account? " : "Already have an account? "}
              <button
                type="button"
                className="text-primary hover:underline font-medium"
                onClick={() => { setTab(tab === "login" ? "signup" : "login"); setNotice(""); setVerificationEmail(""); }}
              >
                {tab === "login" ? "Sign up" : "Sign in"}
              </button>
            </p>}
            </fieldset>
          </form>
        </div>

        <p className="text-center text-xs text-muted-foreground/50 mt-6">
          Need help? <a href="/support" className="text-primary hover:underline">Support &amp; Contact</a>
        </p>
      </div>
    </div>
  );
}
