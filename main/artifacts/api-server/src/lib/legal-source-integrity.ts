import { createHash } from "node:crypto";

export interface LegalSourceReviewChunk {
  ordinal: number;
  section: string | null;
  heading: string;
  content: string;
}

export interface LegalSourceReviewMaterial {
  title: string;
  citation: string;
  officialUrl: string;
  jurisdiction: string;
  sourceAsOf: string | null;
}

/** Hash exactly the source metadata and ordered chunk text shown in the review UI. */
export function legalSourceReviewDigest(
  source: LegalSourceReviewMaterial,
  chunks: LegalSourceReviewChunk[],
): string {
  const payload = {
    format: "adhikaar-legal-source-review-v1",
    source: {
      title: source.title,
      citation: source.citation,
      officialUrl: source.officialUrl,
      jurisdiction: source.jurisdiction,
      sourceAsOf: source.sourceAsOf,
    },
    chunks: [...chunks]
      .sort((a, b) => a.ordinal - b.ordinal)
      .map((chunk) => ({
        ordinal: chunk.ordinal,
        section: chunk.section,
        heading: chunk.heading,
        content: chunk.content,
      })),
  };
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}
