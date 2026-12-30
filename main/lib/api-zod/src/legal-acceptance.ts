/** Bump these identifiers whenever the corresponding published document changes. */
export const LEGAL_DOCUMENT_VERSIONS = {
  terms: "2026-12-09",
  privacyNotice: "2026-12-09",
} as const;

// Update together with the approved public text and its version identifiers.
export const LEGAL_DOCUMENTS_PUBLISHED: boolean = false;

// Check the document bodies separately from the draft-only layout banner.
export function unfinishedLegalPages(source: string) {
  const pending: string[] = [];
  for (const page of ["PrivacyPage", "TermsPage", "SupportPage"]) {
    const start = source.indexOf("export function " + page + "(");
    const end = source.indexOf("</LegalLayout>", start);
    if (start < 0 || end < 0 || /\b(?:drafts?|placeholders?|before (?:public )?launch|to be confirmed|to be added|proposes to|final policy must)\b/i.test(source.slice(start, end))) {
      pending.push(page);
    }
  }
  return pending;
}
