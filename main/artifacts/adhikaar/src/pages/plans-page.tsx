import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useLocation } from "wouter";
import { ArrowLeft, Crown, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";

type PlanTier = "free" | "pro" | "max" | "ultra";
interface PlanData {
  role: "citizen" | "lawyer";
  currentPlan: PlanTier;
  monthlyAiRequests: { used: number; limit: number; remaining: number; resetsAt: string };
  lawyersPerSearch: number | null;
  plans: Array<{ tier: PlanTier; monthlyAiRequests: number; lawyersPerSearch: number; amountPaise: number }>;
  lawyerDirectoryAvailable?: boolean;
  sandboxCheckout?: { attemptId: string; linkAvailable: boolean; tier: string; amountPaise: number; subscriptionId: string | null; expiresAt: string; verifiedPeriodEnd: string | null; reconciledAt: string | null } | null;
  sandboxPlans?: Array<{ tier: "pro" | "max" | "ultra"; amountPaise: number }>;
  upgradeAvailable: boolean;
  upgradeMessage: string;
}

const lawyerDirectoryEntitlement = "Directory ranking uses the same criteria for every lawyer plan.";

export default function PlansPage() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const plans = useQuery<PlanData>({
    queryKey: ["plans", user?.id],
    enabled: Boolean(user),
    retry: false,
    refetchInterval: query => query.state.data?.sandboxCheckout?.linkAvailable ? 30_000 : false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/plans/me", { credentials: "include", signal });
      if (!response.ok) throw new Error("Plan information is unavailable");
      return response.json();
    },
  });
  const data = plans.data;
  const [checkout, setCheckout] = useState<{ url: string; subscriptionId: string; expiresAt: number } | null>(null);
  const checkoutGeneration = useRef(0);
  const sandbox = useMutation({
    mutationFn: async (plan: { tier: "pro" | "max" | "ultra"; amountPaise: number }) => {
      const response = await fetch("/api/plans/sandbox-checkout", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier: plan.tier, expectedAmountPaise: plan.amountPaise, confirm: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Sandbox checkout is unavailable.");
      if (typeof result.checkoutUrl !== "string" || !/^https:\/\/rzp\.io\/[A-Za-z0-9/_-]+$/.test(result.checkoutUrl)) throw new Error("Invalid checkout link.");
      const expiresAt = Date.parse(result.expiresAt);
      if (typeof result.subscriptionId !== "string" || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        throw new Error("Checkout expired. Refresh the status before continuing.");
      }
      return { url: result.checkoutUrl as string, subscriptionId: result.subscriptionId as string, expiresAt };
    },
    onMutate: () => {
      setCheckout(null);
      return ++checkoutGeneration.current;
    },
    onSettled: async (result, _error, _plan, generation) => {
      await plans.refetch({ cancelRefetch: true });
      if (generation === checkoutGeneration.current && !document.hidden) {
        setCheckout(result ?? null);
      }
    },
  });
  const sandboxPlans = Capacitor.isNativePlatform() ? [] : data?.sandboxPlans ?? [];
  const sandboxCheckout = Capacitor.isNativePlatform() ? null : data?.sandboxCheckout;
  const cancelSandbox = useMutation({
    mutationFn: async (subscriptionId: string) => {
      const response = await fetch("/api/plans/sandbox-cancel", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId, confirm: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Cancellation could not be confirmed.");
    },
    onMutate: () => setCheckout(null),
    onSettled: async () => {
      sandbox.reset();
      await plans.refetch({ cancelRefetch: true });
    },
  });

  const recoverSandbox = useMutation({
    mutationFn: async (subscriptionId: string) => {
      const response = await fetch("/api/plans/sandbox-recover", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId }),
      });
      const result = await response.json();
      if (!response.ok || result.status !== "linked") throw new Error(result.error || "Test subscription could not be verified.");
    },
    onMutate: () => setCheckout(null),
    onSettled: async () => {
      sandbox.reset();
      await plans.refetch({ cancelRefetch: true });
    },
  });

  const expiresAt = Date.parse(sandboxCheckout?.expiresAt ?? "");
  const verifiedUntil = Date.parse(sandboxCheckout?.verifiedPeriodEnd ?? "");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number | undefined;
    const refreshTime = () => {
      window.clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const next = Math.min(...[expiresAt, verifiedUntil].filter(time => time > current));
      // A monthly billing period can exceed the browser's signed 32-bit timer limit.
      if (Number.isFinite(next)) timer = window.setTimeout(refreshTime, Math.min(next - current, 2_147_483_647));
    };
    refreshTime();
    window.addEventListener("focus", refreshTime);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refreshTime);
    };
  }, [expiresAt, verifiedUntil]);
  // After leaving the tab, require a new provider check before displaying a link.
  useEffect(() => {
    const discardLink = () => {
      checkoutGeneration.current++;
      setCheckout(null);
    };
    const onVisibility = () => { if (document.hidden) discardLink(); };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", discardLink);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", discardLink);
    };
  }, []);

  const canResume = sandboxCheckout?.linkAvailable === true && expiresAt > now && !sandboxCheckout.verifiedPeriodEnd;
  const checkoutUrl = canResume && checkout && checkout.subscriptionId === sandboxCheckout.subscriptionId
    && checkout.expiresAt === expiresAt && !cancelSandbox.isPending && !cancelSandbox.isError
    && sandboxPlans.some(plan => plan.tier === sandboxCheckout.tier && plan.amountPaise === sandboxCheckout.amountPaise)
    ? checkout.url : null;
  const checkoutMessage = () => {
    if (verifiedUntil > now) return "Verified test payment through " + new Date(verifiedUntil).toLocaleDateString("en-IN") + ".";
    if (!sandboxCheckout?.subscriptionId) return "Checkout requires staff review.";
    if (expiresAt <= now) return "The test link expired. Refresh status and check Razorpay before starting another test.";
    if (!canResume) return "The test link is closed. Check Razorpay for the latest payment status.";
    return "Awaiting verified test payment.";
  };

  const isLawyer = (data?.role ?? user?.role) === "lawyer";
  const usagePercent = data
    ? Math.min(100, Math.round((data.monthlyAiRequests.used / data.monthlyAiRequests.limit) * 100))
    : 0;

  return (
    <div className="flex flex-col h-[100dvh] bg-background text-foreground overflow-hidden">
      <header className="flex-none h-16 border-b border-border flex items-center gap-4 px-4 lg:px-8 bg-card/50">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setLocation(user?.role === "lawyer" ? "/lawyer/dashboard" : "/")} aria-label="Back">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <Crown className="h-5 w-5 text-primary" />
        <span className="font-semibold text-sm">Plans &amp; Usage</span>
      </header>

      <main className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto p-4 sm:p-8 space-y-8">
          <section className="text-center space-y-2">
            <h1 className="text-2xl sm:text-3xl font-bold">Plans for {isLawyer ? "legal professionals" : "citizens"}</h1>
          </section>

          {plans.isPending ? (
            <div role="status" className="flex justify-center py-14"><Loader2 aria-hidden="true" className="h-7 w-7 animate-spin text-primary" /><span className="sr-only">Loading plans and usage…</span></div>
          ) : plans.isError || !data ? (
            <div className="space-y-3 rounded-xl border border-border bg-card p-5 text-center text-sm text-muted-foreground">
              <p role="status">Plan information is temporarily unavailable.</p>
              <Button variant="outline" onClick={() => void plans.refetch()} disabled={plans.isFetching}>
                {plans.isFetching ? "Retrying…" : "Try again"}
              </Button>
            </div>
          ) : (
            <>
              <section className="rounded-2xl border border-border bg-card p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wider">Current plan</p>
                    <h2 className="mt-1 text-xl font-semibold capitalize">{data.currentPlan}</h2>
                  </div>
                  <span className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{data.monthlyAiRequests.remaining} AI requests remaining</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-secondary">
                  <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${usagePercent}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">{data.monthlyAiRequests.used} of {data.monthlyAiRequests.limit} monthly AI requests used · Resets {new Date(data.monthlyAiRequests.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</p>
              </section>

              {data.lawyerDirectoryAvailable === false && (
                <p className="rounded-xl border border-border bg-card p-4 text-center text-sm text-muted-foreground">
                  Lawyer discovery is currently unavailable. {isLawyer ? "The ranking policy applies when the directory opens." : "The search limits below apply when the directory opens."}
                </p>
              )}
              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {data.plans.map((plan) => {
                  const current = plan.tier === data.currentPlan;
                  return (
                    <article key={plan.tier} className={`flex flex-col rounded-2xl border bg-card p-5 ${current ? "border-primary shadow-md shadow-primary/10" : "border-border"}`}>
                      <div className="mb-4 flex items-center justify-between">
                        <h2 className="text-lg font-semibold capitalize">{plan.tier}</h2>
                        {current && <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">Current</span>}
                      </div>
                      <p className="text-xl font-bold text-primary mb-2">₹{(plan.amountPaise / 100).toLocaleString("en-IN")}<span className="text-xs text-muted-foreground font-normal"> / month</span></p>
                      <p className="text-sm font-medium">{plan.monthlyAiRequests} AI requests / month</p>
                      <ul className="mt-4 flex-1 space-y-3 text-sm text-muted-foreground">
                        {isLawyer ? (
                          <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{lawyerDirectoryEntitlement}</li>
                        ) : (
                          <>
                            <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />Up to {plan.lawyersPerSearch} enrollment-reviewed lawyers per search</li>
                            <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />Same profile order across plans; plan tier only changes the result limit</li>
                          </>
                        )}
                      </ul>
                      <Button className="mt-5 w-full" variant={current ? "outline" : "secondary"} disabled={!current || !data.upgradeAvailable}>
                        {current ? "Your current plan" : data.upgradeAvailable ? "Choose plan" : "Payments coming soon"}
                      </Button>
                    </article>
                  );
                })}
              </section>
              {(sandboxPlans.length > 0 || sandboxCheckout) && (
                <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
                  <h2 className="font-semibold">Staff payment testing</h2>
                  <p className="text-sm text-muted-foreground">Test-mode Razorpay checkout. No real money is charged and your app plan stays unchanged. Each test subscription has up to 12 monthly billing cycles.</p>
                  <div className="flex flex-wrap gap-2">
                    {sandboxPlans.map(plan => (
                      <Button key={plan.tier} variant="outline" disabled={sandbox.isPending || cancelSandbox.isPending || Boolean(sandboxCheckout && (sandboxCheckout.tier !== plan.tier || !canResume || !sandboxCheckout.subscriptionId))} onClick={() => sandbox.mutate(plan)}>
                        Test {plan.tier.toUpperCase()} · ₹{(plan.amountPaise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}/month
                      </Button>
                    ))}
                  </div>
                  {sandboxCheckout && (
                    <div className="space-y-2 text-sm">
                      <p>Test plan: {sandboxCheckout.tier.toUpperCase()} · ₹{(sandboxCheckout.amountPaise / 100).toLocaleString("en-IN")}/month</p>
                      <p className="text-muted-foreground" role="status">{checkoutMessage()}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" onClick={() => void plans.refetch()} disabled={plans.isFetching}>Refresh status</Button>
                        {sandboxCheckout.subscriptionId && <Button variant="outline" size="sm" disabled={cancelSandbox.isPending || sandbox.isPending} onClick={() => {
                          if (window.confirm("Cancel this Razorpay test subscription?")) cancelSandbox.mutate(sandboxCheckout.subscriptionId!);
                        }}>Cancel test subscription</Button>}
                      </div>
                      {!sandboxCheckout.subscriptionId && sandboxPlans.length > 0 && (
                        <form className="space-y-2" onSubmit={event => {
                          event.preventDefault();
                          const id = String(new FormData(event.currentTarget).get("subscriptionId") ?? "").trim();
                          recoverSandbox.mutate(id);
                        }}>
                          <p>In Razorpay Test Mode, find the subscription whose adhikaar_attempt note matches this reference.</p>
                          <code className="block select-all break-all text-xs">{sandboxCheckout.attemptId}</code>
                          <label className="block" htmlFor="test-subscription">Razorpay test subscription ID</label>
                          <input id="test-subscription" name="subscriptionId" required pattern="sub_[A-Za-z0-9]{1,96}"
                            placeholder="sub_…" autoComplete="off" maxLength={100}
                            className="w-full rounded-md border border-border bg-background px-3 py-2" />
                          <Button type="submit" size="sm" variant="outline" disabled={recoverSandbox.isPending || sandbox.isPending}>
                            {recoverSandbox.isPending ? "Checking Razorpay…" : "Verify and link test subscription"}
                          </Button>
                          {recoverSandbox.isError && <p role="alert" className="text-destructive">{recoverSandbox.error.message}</p>}
                        </form>
                      )}
                      {cancelSandbox.isError && <p role="alert" className="text-destructive">{cancelSandbox.error.message}</p>}

                    </div>
                  )}
                  {recoverSandbox.isSuccess && sandboxCheckout?.subscriptionId && <p role="status" className="text-sm text-primary">Test subscription linked for payment checks. Your plan is unchanged.</p>}
                  {cancelSandbox.isSuccess && <p role="status" className="text-sm text-primary">Test subscription cancelled.</p>}
                  {sandbox.isPending && <p role="status" className="text-sm text-muted-foreground">Preparing test checkout…</p>}
                  {sandbox.isError && <p role="alert" className="text-sm text-destructive">{sandbox.error.message}</p>}
                  {checkoutUrl && (
                    <a href={checkoutUrl} target="_blank" rel="noopener noreferrer"
                      onClick={event => {
                        if (Date.now() >= expiresAt) {
                          event.preventDefault();
                          setNow(Date.now());
                        }
                        setCheckout(null);
                      }}
                      className="inline-flex text-sm font-medium text-primary underline">
                      Open Razorpay test checkout
                    </a>
                  )}
                </section>
              )}
              <p className="rounded-xl border border-border/60 bg-card/40 p-4 text-center text-xs leading-5 text-muted-foreground">{data.upgradeMessage} Prices and billing terms will be shown before purchase. Search filters and years in practice determine the order.</p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
