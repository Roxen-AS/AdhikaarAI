import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Capacitor } from "@capacitor/core";
import { ArrowLeft, Wallet, TrendingDown, TrendingUp, Loader2, CreditCard, ShieldAlert, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useAuth } from "@/contexts/AuthContext";
import logoPath from "@assets/AdikaarAI_Logo_1775754358123.png";

interface WalletTransaction {
  id: number;
  type: string;
  amount: number;
  description?: string;
  status: string;
  paymentMethod?: string;
  referenceId?: string;
  createdAt: string;
}

export default function WalletPage() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const showManualPaymentPreview = import.meta.env.DEV && !Capacitor.isNativePlatform();
  const wallet = useQuery<{ balance: number; transactions: WalletTransaction[] }>({
    queryKey: ["wallet", user?.id],
    enabled: Boolean(user),
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/wallet", { credentials: "include", signal });
      if (!response.ok) throw new Error("Wallet unavailable");
      return response.json();
    },
  });
  const { balance, transactions } = wallet.data ?? { balance: 0, transactions: [] };

  const isCredit = (type: string) => ["recharge", "refund", "credit"].includes(type);

  return (
    <div className="flex flex-col h-[100dvh] bg-background text-foreground overflow-hidden">
      <header className="flex-none h-16 border-b border-border flex items-center gap-4 px-4 lg:px-8 bg-card/50">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setLocation("/")} aria-label="Back to Adhikaar.AI">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <img src={logoPath} alt="Adhikaar.AI" className="h-8 object-contain" />
        <span className="font-semibold text-sm flex items-center gap-2"><Wallet className="h-4 w-4 text-primary" /> My Wallet</span>
      </header>

      <ScrollArea className="flex-1">
        <div className="max-w-xl mx-auto p-4 lg:p-8 space-y-6">
          <div className="flex items-start gap-3 p-4 bg-card border border-amber-500/20 rounded-xl">
            <ShieldAlert className="h-5 w-5 text-amber-400 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="font-medium">{showManualPaymentPreview ? "Manual Razorpay preview" : "Payments unavailable"}</p>
              {!showManualPaymentPreview ? (
                <p className="text-sm text-muted-foreground mt-1">Paid plans, wallet top-ups, and consultation payments are currently unavailable.</p>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground mt-1">This is a manual payment page, not an Adhikaar.AI checkout. Do not use it to buy a plan or wallet balance: payments cannot be matched to your account or activate app features.</p>
                  <a
                    href="https://razorpay.me/@akashks12"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    Open manual Razorpay page <ExternalLink className="h-4 w-4" />
                  </a>
                </>
              )}
            </div>
          </div>

          {wallet.isPending ? (
            <div role="status" className="flex justify-center py-16"><Loader2 aria-hidden="true" className="h-8 w-8 animate-spin text-primary" /><span className="sr-only">Loading wallet history…</span></div>
          ) : wallet.isError ? (
            <div className="space-y-3 py-12 text-center">
              <p role="status" className="text-sm text-muted-foreground">Wallet history is temporarily unavailable.</p>
              <Button variant="outline" onClick={() => void wallet.refetch()} disabled={wallet.isFetching}>
                {wallet.isFetching ? "Retrying…" : "Try again"}
              </Button>
            </div>
          ) : (
            <>
              <div className="bg-card border border-border rounded-2xl p-6">
                <p className="text-sm text-muted-foreground mb-1">Current balance</p>
                <p className="text-4xl font-bold text-primary">₹{Number(balance).toLocaleString("en-IN")}</p>
                <p className="text-xs text-muted-foreground mt-2">Balance changes are disabled until payments are configured.</p>
              </div>

              <section>
                <h2 className="font-semibold mb-3">Transaction history</h2>
                {transactions.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground bg-card border border-border rounded-xl">
                    <CreditCard className="h-9 w-9 mx-auto mb-3 opacity-30" />
                    <p className="text-sm">No transactions yet.</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {transactions.map((transaction) => {
                      const credit = isCredit(transaction.type);
                      return (
                        <div key={transaction.id} className="flex items-center justify-between gap-3 p-4 bg-card border border-border rounded-xl">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`h-9 w-9 rounded-full flex items-center justify-center ${credit ? "bg-emerald-500/10" : "bg-red-500/10"}`}>
                              {credit ? <TrendingUp className="h-4 w-4 text-emerald-400" /> : <TrendingDown className="h-4 w-4 text-red-400" />}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{transaction.description ?? transaction.type}</p>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                {new Date(transaction.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {transaction.status}
                              </p>
                            </div>
                          </div>
                          <p className={`font-bold whitespace-nowrap ${credit ? "text-emerald-400" : "text-red-400"}`}>
                            {credit ? "+" : "−"}₹{Math.abs(Number(transaction.amount)).toLocaleString("en-IN")}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
