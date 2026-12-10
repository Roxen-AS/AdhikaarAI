import React, { useState } from "react";
import {
  ExternalLink,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Gavel,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface LandmarkPrecedent {
  caseTitle: string;
  citation: string;
  court: string;
  benchStrength: string;
  year: number | string;
  ratioDecidendi: string;
  bindingStatus: string;
  url: string;
}

// Canonical database of landmark precedents for auto-detection in responses
export const LANDMARK_PRECEDENTS: Record<string, LandmarkPrecedent> = {
  "arnesh kumar": {
    caseTitle: "Arnesh Kumar v. State of Bihar",
    citation: "(2014) 8 SCC 273",
    court: "Supreme Court of India",
    benchStrength: "2-Judge Bench",
    year: 2014,
    ratioDecidendi:
      "Arrest should not be automatic for offenses punishable with up to 7 years imprisonment. Mandatory notice of appearance under Section 41A CrPC (now Section 35 BNSS) must be served within 14 days.",
    bindingStatus: "Binding under Article 141",
    url: "https://indiankanoon.org/doc/2982624/",
  },
  "d.k. basu": {
    caseTitle: "D.K. Basu v. State of West Bengal",
    citation: "(1997) 1 SCC 416",
    court: "Supreme Court of India",
    benchStrength: "2-Judge Bench",
    year: 1997,
    ratioDecidendi:
      "Mandated 11 non-negotiable arrest safeguards including visible name tags, contemporaneous arrest memo, right to inform next-of-kin, and medical examination every 48 hours.",
    bindingStatus: "Constitutional Directive (Art. 21)",
    url: "https://indiankanoon.org/doc/501198/",
  },
  "lalita kumari": {
    caseTitle: "Lalita Kumari v. Govt. of U.P.",
    citation: "(2014) 2 SCC 1",
    court: "Supreme Court of India (Constitution Bench)",
    benchStrength: "5-Judge Bench",
    year: 2014,
    ratioDecidendi:
      "Registration of FIR is mandatory under Section 154 CrPC (Section 173 BNSS) if the information discloses the commission of a cognizable offense. Police have no discretion to refuse.",
    bindingStatus: "Binding Constitution Bench Precedent",
    url: "https://indiankanoon.org/doc/102852623/",
  },
  "sushila aggarwal": {
    caseTitle: "Sushila Aggarwal v. State (NCT of Delhi)",
    citation: "(2020) 5 SCC 1",
    court: "Supreme Court of India (Constitution Bench)",
    benchStrength: "5-Judge Bench",
    year: 2020,
    ratioDecidendi:
      "Anticipatory bail is not ordinarily restricted to a fixed period or until filing of charge sheet. Protection can continue until the end of the trial unless exceptional circumstances exist.",
    bindingStatus: "Binding Constitution Bench Precedent",
    url: "https://indiankanoon.org/doc/146059639/",
  },
  "kesavananda bharati": {
    caseTitle: "Kesavananda Bharati v. State of Kerala",
    citation: "(1973) 4 SCC 225",
    court: "Supreme Court of India",
    benchStrength: "13-Judge Bench",
    year: 1973,
    ratioDecidendi:
      "Established the Basic Structure Doctrine. Parliament's constituent power to amend the Constitution under Article 368 does not extend to altering or destroying its basic structure.",
    bindingStatus: "Highest Bench Ruling in Indian History",
    url: "https://indiankanoon.org/doc/257876/",
  },
};

export function detectPrecedents(text: string): LandmarkPrecedent[] {
  if (!text) return [];
  const textLower = text.toLowerCase();
  const matched: LandmarkPrecedent[] = [];

  for (const [key, precedent] of Object.entries(LANDMARK_PRECEDENTS)) {
    if (textLower.includes(key) || textLower.includes(precedent.caseTitle.toLowerCase())) {
      matched.push(precedent);
    }
  }
  return matched;
}

interface PrecedentCardProps {
  precedent: LandmarkPrecedent;
}

export function PrecedentCard({ precedent }: PrecedentCardProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-xl border border-primary/20 bg-card/70 p-3.5 shadow-sm transition-all hover:border-primary/40">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Gavel className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground text-sm">
                {precedent.caseTitle}
              </span>
              <span className="text-xs text-muted-foreground font-mono">
                {precedent.citation}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              <Badge variant="outline" className="border-border text-muted-foreground text-[10px] py-0 px-1.5">
                {precedent.court}
              </Badge>
              <Badge variant="outline" className="border-border text-muted-foreground text-[10px] py-0 px-1.5">
                {precedent.benchStrength}
              </Badge>
              <span className="text-[10px] text-primary/90 font-medium flex items-center gap-1">
                <ShieldCheck className="h-3 w-3 text-primary inline" />
                {precedent.bindingStatus}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
            onClick={() => setExpanded(!expanded)}
            title={expanded ? "Show less" : "Show principle"}
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
          <a
            href={precedent.url}
            target="_blank"
            rel="noreferrer"
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
            title="View on Indian Kanoon"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pt-2.5 border-t border-border/50 text-xs text-muted-foreground leading-relaxed animate-in fade-in duration-200">
          <span className="font-semibold text-foreground block mb-0.5">Ratio Decidendi (Core Legal Holding):</span>
          {precedent.ratioDecidendi}
        </div>
      )}
    </div>
  );
}
