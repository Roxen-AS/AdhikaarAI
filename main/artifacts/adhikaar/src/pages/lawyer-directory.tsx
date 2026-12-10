import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, MapPin, Award, Scale, UserPlus, LogIn, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import logoPath from "@assets/AdikaarAI_Logo_1775754358123.png";

const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
  "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
  "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
  "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli",
  "Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
];

const PRACTICE_AREAS = [
  "Criminal Law",
  "Civil Law",
  "Family Law & Divorce",
  "Property & Real Estate",
  "Consumer Protection",
  "Labour & Employment",
  "Corporate & Business",
  "Constitutional Law",
  "Cyber Law",
  "RTI & Public Law",
  "Domestic Violence",
  "Debt Recovery",
  "Tax Law",
  "Intellectual Property",
];

interface Lawyer {
  id: number;
  name: string;
  designation: string;
  state: string;
  city: string;
  practiceAreas: string[];
  experience: number;
  barCouncil: string;
  overview: string;
  fee: string;
}

function LawyerCard({ lawyer, onConnect }: { lawyer: Lawyer; onConnect?: (lawyerId: number) => Promise<void> }) {
  const [expanded, setExpanded] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const { user } = useAuth();
  const [, setLocation] = useLocation();

  const handleConnect = async () => {
    if (!user) { setLocation("/auth"); return; }
    if (user.role === "lawyer") return;
    setConnecting(true);
    await onConnect?.(lawyer.id);
    setConnected(true);
    setConnecting(false);
  };

  return (
    <div className="bg-card border border-border/60 rounded-2xl overflow-hidden shadow-sm hover:shadow-md hover:border-primary/20 transition-all duration-200">
      <div className="p-5">
        <div className="flex items-start justify-between gap-4 mb-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <h3 className="font-bold text-foreground text-base">{lawyer.name}</h3>
              <Badge variant="outline" className="text-xs border-primary/30 text-primary/80 px-1.5 py-0">Enrollment reviewed</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{lawyer.designation} · {lawyer.barCouncil}</p>
            <div className="flex items-center gap-1 text-sm text-muted-foreground mt-0.5">
              <MapPin className="h-3 w-3" />
              {lawyer.city}, {lawyer.state}
            </div>
          </div>
          <div className="flex-shrink-0 text-right">
            <p className="text-xs text-muted-foreground">{lawyer.experience} yrs practice</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-3">
          {lawyer.practiceAreas.map((area) => (
            <Badge key={area} className="text-xs bg-secondary text-secondary-foreground border-border px-2 py-0.5">
              {area}
            </Badge>
          ))}
        </div>

        <p className={`text-sm text-foreground/75 leading-relaxed ${expanded ? "" : "line-clamp-2"}`}>
          {lawyer.overview}
        </p>

        <button
          className="text-xs text-primary/70 hover:text-primary mt-1 transition-colors"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : "Read full profile"}
        </button>
      </div>

      <div className="border-t border-border/40 px-5 py-3 flex items-center justify-between bg-background/30">
        <div>
          <p className="text-xs text-muted-foreground">Consultation fee</p>
          <p className="text-sm font-semibold text-foreground">{lawyer.fee}</p>
        </div>
        <div className="flex gap-2">
          {user && user.role === "citizen" ? (
            connected ? (
              <Button size="sm" disabled className="h-8 text-xs gap-1.5 bg-emerald-600/20 text-emerald-400 border-emerald-600/30">
                <Check className="h-3 w-3" /> Request Sent
              </Button>
            ) : (
              <Button
                size="sm"
                className="h-8 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
                onClick={handleConnect}
                disabled={connecting}
              >
                {connecting ? <Loader2 className="h-3 w-3 animate-spin" /> : <UserPlus className="h-3 w-3" />}
                Connect
              </Button>
            )
          ) : !user ? (
            <Button
              size="sm"
              className="h-8 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={() => setLocation("/auth")}
            >
              <LogIn className="h-3 w-3" />
              Sign In to Connect
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function LawyerDirectory() {
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const [selectedState, setSelectedState] = useState("");
  const [selectedArea, setSelectedArea] = useState("");
  const [search, setSearch] = useState<{ state: string; area: string } | null>(null);
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  const [hasMoreMatches, setHasMoreMatches] = useState(false);
  const [loadingLawyers, setLoadingLawyers] = useState(false);
  const [directoryError, setDirectoryError] = useState(false);

  useEffect(() => {
    if (!search) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (search.state) params.set("state", search.state);
    if (search.area) params.set("area", search.area);
    fetch(`/api/lawyers?${params.toString()}`, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Directory unavailable");
        const rows = await response.json();
        if (controller.signal.aborted) return;
        setHasMoreMatches(response.headers.get("X-Directory-Has-More") === "true");
        setLawyers(rows.map((row: any) => ({
          id: row.userId,
          name: row.name,
          designation: "Advocate",
          state: row.state ?? "",
          city: row.city ?? "",
          practiceAreas: row.practiceAreas ?? [],
          experience: row.yearsPractice ?? 0,
          barCouncil: row.barCouncil ?? "",
          overview: row.bio ?? "",
          fee: row.consultationFee ? `₹${Number(row.consultationFee).toLocaleString("en-IN")} per consultation` : "Contact for fee",
        })));
        setDirectoryError(false);
      })
      .catch(() => { if (!controller.signal.aborted) setDirectoryError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoadingLawyers(false); });
    return () => controller.abort();
  }, [search]);

  const handleSearch = () => {
    setLoadingLawyers(true);
    setDirectoryError(false);
    setSearch({ state: selectedState, area: selectedArea });
  };

  const handleConnect = async (lawyerId: number) => {
    if (!user) { setLocation("/auth"); return; }
    try {
      const res = await fetch("/api/connections", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lawyerId, note: "I would like to connect with you regarding a legal matter." }),
      });
      if (res.ok) {
        toast({ title: "Connection request sent!", description: "The lawyer will review your request shortly." });
      } else if (res.status === 409) {
        toast({ title: "Already requested", description: "You already have a pending connection with this lawyer." });
      } else {
        toast({ title: "Could not send request", variant: "destructive" });
      }
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    }
  };

  return (
    <div className="flex flex-col h-[100dvh] bg-background text-foreground overflow-hidden">
      {/* Header */}
      <header className="flex-none h-16 border-b border-border flex items-center gap-4 px-4 lg:px-8 bg-card/50 backdrop-blur-md">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-foreground"
          onClick={() => setLocation("/")}
          data-testid="button-back"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div
          className="flex items-center gap-3 cursor-pointer"
          onClick={() => setLocation("/")}
        >
          <img src={logoPath} alt="Adhikaar.AI" className="h-8 object-contain" />
          <span className="font-bold text-xl text-primary tracking-tight hidden sm:inline-block">
            Adhikaar.AI
          </span>
        </div>
        <div className="h-5 w-px bg-border mx-1" />
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-primary" />
          <span className="font-semibold text-foreground text-sm">Find a Lawyer</span>
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="max-w-4xl mx-auto px-4 py-8">
          {/* Page Title */}
          <div className="text-center mb-8">
            <h1 className="text-2xl font-bold text-foreground mb-2">
              Connect with a Legal Professional
            </h1>
            <p className="text-muted-foreground text-sm max-w-lg mx-auto">
              Find experienced advocates across India. Filter by state and practice area to find the right lawyer for your situation.
            </p>
          </div>

          {/* Filters */}
          <div className="bg-card border border-border/60 rounded-2xl p-5 mb-8 shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">
                  State / UT
                </label>
                <Select value={selectedState} onValueChange={setSelectedState}>
                  <SelectTrigger className="bg-input border-border" data-testid="select-state">
                    <SelectValue placeholder="Select a state or UT" />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {INDIAN_STATES.map((state) => (
                      <SelectItem key={state} value={state}>{state}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">
                  Practice Area
                </label>
                <Select value={selectedArea} onValueChange={setSelectedArea}>
                  <SelectTrigger className="bg-input border-border" data-testid="select-practice-area">
                    <SelectValue placeholder="Select practice area" />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {PRACTICE_AREAS.map((area) => (
                      <SelectItem key={area} value={area}>{area}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <p className="text-xs text-muted-foreground max-w-md">
              Only profiles with enrollment details reviewed against a State Bar Council source appear here. Matches use your selected area, location, and years in practice.
              </p>
              <Button
                className="self-start sm:self-auto bg-primary text-primary-foreground hover:bg-primary/90 gap-2 px-6"
                onClick={handleSearch}
                data-testid="button-search-lawyers"
              >
                <Scale className="h-4 w-4" />
                Find Lawyers
              </Button>
            </div>
          </div>

          {/* Results */}
          {!search ? (
            <div className="text-center py-16 text-muted-foreground">
              <Award className="h-12 w-12 mx-auto mb-4 opacity-20" />
              <p className="font-medium mb-1">Select your state and practice area</p>
              <p className="text-sm">We will match you with qualified lawyers in your region</p>
            </div>
          ) : loadingLawyers ? (
            <div className="text-center py-16 text-muted-foreground"><Loader2 className="h-8 w-8 mx-auto mb-4 animate-spin" /><p>Loading enrollment-reviewed lawyers…</p></div>
          ) : directoryError ? (
            <div className="text-center py-16 text-muted-foreground"><Scale className="h-12 w-12 mx-auto mb-4 opacity-20" /><p>Lawyer directory is temporarily unavailable.</p></div>
          ) : lawyers.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Scale className="h-12 w-12 mx-auto mb-4 opacity-20" />
              <p className="font-medium mb-1">No enrollment-reviewed lawyers found</p>
              <p className="text-sm">Try another state or practice area, or check back later.</p>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-4">
                <p className="text-sm text-muted-foreground">
                  {hasMoreMatches ? "Showing the first " : ""}<span className="font-semibold text-foreground">{lawyers.length}</span> matching lawyer{lawyers.length !== 1 ? "s" : ""}
                  {search.state && ` in ${search.state}`}
                </p>
                <p className="text-xs text-muted-foreground">Filtered by your selections, then sorted by years in practice</p>
              </div>
              {hasMoreMatches && <p className="mb-3 text-xs text-muted-foreground">More profiles match. Narrow your filters to see other relevant profiles.</p>}
              <div className="flex flex-col gap-4">
                {lawyers.map((lawyer) => (
                  <LawyerCard key={lawyer.id} lawyer={lawyer} onConnect={handleConnect} />
                ))}
              </div>
            </div>
          )}

          <div className="mt-8 p-4 bg-card/40 border border-border/40 rounded-xl text-center">
            <p className="text-xs text-muted-foreground">
              Adhikaar.AI does not endorse or guarantee any specific lawyer. Confirm current enrollment with the relevant State Bar Council before engaging. This directory is for informational purposes only.
            </p>
            <p className="text-xs text-muted-foreground mt-2">Plan tier changes the maximum number of profiles shown. It does not change their order; directory placement is not sold.</p>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
