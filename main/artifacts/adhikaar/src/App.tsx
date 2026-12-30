import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Switch, Route, Router as WouterRouter, useLocation, useSearch } from "wouter";
import { Component, lazy, Suspense, useEffect, type ComponentType, type ReactNode } from "react";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";

const ChatPage = lazy(() => import("@/pages/chat-page"));
const LawyerDirectory = lazy(() => import("@/pages/lawyer-directory"));
const AuthPage = lazy(() => import("@/pages/auth-page"));
const LawyerDashboard = lazy(() => import("@/pages/lawyer-dashboard"));
const CitizenConnections = lazy(() => import("@/pages/citizen-connections"));
const WalletPage = lazy(() => import("@/pages/wallet-page"));
const PrivacyPage = lazy(() => import("@/pages/legal-pages").then((pages) => ({ default: pages.PrivacyPage })));
const SupportPage = lazy(() => import("@/pages/legal-pages").then((pages) => ({ default: pages.SupportPage })));
const TermsPage = lazy(() => import("@/pages/legal-pages").then((pages) => ({ default: pages.TermsPage })));
const IdentityVerificationPage = lazy(() => import("@/pages/identity-verification"));
const PlansPage = lazy(() => import("@/pages/plans-page"));
const VerificationAdminPage = lazy(() => import("@/pages/verification-admin-page"));
const LegalSourcesAdminPage = lazy(() => import("@/pages/legal-sources-admin-page"));
const SupportAdminPage = lazy(() => import("@/pages/support-admin-page"));
const AccountPage = lazy(() => import("@/pages/account-page"));
const AccountDeletionPage = lazy(() => import("@/pages/account-deletion-page"));
const VerifyEmailPage = lazy(() => import("@/pages/verify-email-page"));
const ResetPasswordPage = lazy(() => import("@/pages/reset-password-page"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

function SessionUnavailable({ retry }: { retry: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <section className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center">
        <h1 className="text-xl font-semibold text-primary">Adhikaar.AI</h1>
        <p role="status" className="text-sm text-muted-foreground">We couldn’t check your session. Check your connection or give the service a moment, then try again.</p>
        <Button onClick={retry}>Try again</Button>
      </section>
    </main>
  );
}

function ProtectedRoute({ component: Component }: { component: ComponentType }) {
  const { user, loading, sessionUnavailable, retrySession } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!loading && !sessionUnavailable && !user) {
      setLocation("/auth");
    }
  }, [loading, sessionUnavailable, user, setLocation]);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center p-4 text-center" role="status">Checking your session. The service may take a moment to start.</div>;
  }

  if (sessionUnavailable) return <SessionUnavailable retry={retrySession} />;

  if (!user) {
    return null;
  }

  return <Component key={user.id} />;
}

function AuthRoute() {
  const { user, loading, sessionUnavailable, retrySession } = useAuth();
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(useSearch());
  const accountRequested = params.get("next") === "account";
  const action = params.get("action");
  const recovering = action === "resend-verification" || action === "request-password-reset";

  useEffect(() => {
    if (!loading && !sessionUnavailable && user && !recovering) {
      setLocation(accountRequested ? "/account" : user.isPlatformAdmin ? "/admin/verifications" : user.role === "lawyer" ? "/lawyer/dashboard" : "/", { replace: true });
    }
  }, [accountRequested, loading, sessionUnavailable, user, setLocation, recovering]);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center p-4 text-center" role="status">Checking your session. The service may take a moment to start.</div>;
  }

  if (sessionUnavailable) return <SessionUnavailable retry={retrySession} />;

  return <AuthPage key={recovering ? action : null} />;
}

class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
        <section className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center">
          <h1 className="text-xl font-semibold text-primary">Adhikaar.AI</h1>
          <p role="alert" className="text-sm text-muted-foreground">This page couldn’t load. Check your connection and reload. Unsaved changes may be lost.</p>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </section>
      </main>
    );
  }
}

function AppRoutes() {
  const [path] = useLocation();
  return (
    <PageErrorBoundary key={path}>
      <Suspense fallback={<div className="min-h-screen bg-background text-foreground flex items-center justify-center" role="status" aria-live="polite">Loading Adhikaar.AI…</div>}>
        <Switch>
          <Route path="/privacy" component={PrivacyPage} />
          <Route path="/terms" component={TermsPage} />
          <Route path="/support" component={SupportPage} />
          <Route path="/verify-email" component={VerifyEmailPage} />
          <Route path="/reset-password" component={ResetPasswordPage} />
          <Route path="/delete-account" component={AccountDeletionPage} />
          <Route path="/auth" component={AuthRoute} />
          <Route path="/" component={() => <ProtectedRoute component={ChatPage} />} />
          <Route path="/lawyers" component={() => <ProtectedRoute component={LawyerDirectory} />} />
          <Route path="/lawyer/dashboard" component={() => <ProtectedRoute component={LawyerDashboard} />} />
          <Route path="/connections" component={() => <ProtectedRoute component={CitizenConnections} />} />
          <Route path="/wallet" component={() => <ProtectedRoute component={WalletPage} />} />
          <Route path="/verification" component={() => <ProtectedRoute component={IdentityVerificationPage} />} />
          <Route path="/plans" component={() => <ProtectedRoute component={PlansPage} />} />
          <Route path="/admin/verifications" component={() => <ProtectedRoute component={VerificationAdminPage} />} />
          <Route path="/admin/legal-sources" component={() => <ProtectedRoute component={LegalSourcesAdminPage} />} />
          <Route path="/admin/support" component={() => <ProtectedRoute component={SupportAdminPage} />} />
          <Route path="/account" component={() => <ProtectedRoute component={AccountPage} />} />
        </Switch>
      </Suspense>
    </PageErrorBoundary>
  );
}

function App() {
  useEffect(() => {
    document.documentElement.classList.add("dark");
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <AppRoutes />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
