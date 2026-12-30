/** Target recognisable credential and identity formats, not arbitrary case numbers. */
const labelledAadhaar = /(?:\b(?:aadhaar|aadhar|adhar|uidai|uid)\b|आधार)(?:\s+(?:number|no\.?|id|card|नंबर|संख्या)){0,2}\s*(?:[:=]|\bis\b|है)?\s*\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/iu;
const labelledOtp = /(?:\b(?:otp|one[ -]time password|verification code|upi[ -]pin|atm[ -]pin|cvv|cvc)\b|ओटीपी|पिन)\s*(?:[:=]|\bis\b|है)?\s*\d(?:[ -]?\d){2,7}(?!\d)/iu;
const assignedSecret = /(?:\b|_)(?:password|passcode|pin|api[ _-]?key|cvv|cvc|key[ _-]?secret|api[ _-]?secret|access[ _-]?token|client[ _-]?secret|webhook[ _-]?secret)\s*[:=]\s*\S+/iu;
const paymentKey = /\brzp_(?:test|live)_[a-z0-9]{8,}\b/iu;
const labelledPan = /\b(?:pan|permanent account number)(?:\s+(?:card|no\.?|number)){0,2}\s*(?:[:=]|\bis\b)?\s*[a-z]{5}\d{4}[a-z]\b/iu;
const connectionUrl = /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis(?:s)?):\/\/[^\s/@]+:[^\s/@]+@/iu;
const accessToken = /\b(?:bearer\s+[a-z0-9._~+/-]{16,}|sk-(?:proj-)?[a-z0-9_-]{20,})/iu;

// Normalize decimal digits used by the app's supported Indian scripts before matching.
const zeroes = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0660, 0x06f0];
function normalizeSensitiveText(content: string): string {
  return content.normalize("NFKC")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, "")
    .replace(/[\u2010-\u2015\u2212]/gu, "-")
    .replace(/["\x27“”‘’](?=\s*[:=])/gu, "")
    .replace(/\p{Nd}/gu, digit => {
      const code = digit.codePointAt(0)!;
      const zero = zeroes.find(base => code >= base && code < base + 10);
      return zero === undefined ? digit : String(code - zero);
    });
}

function matchesSecret(normalized: string): boolean {
  return [labelledAadhaar, labelledOtp, assignedSecret, labelledPan, paymentKey, connectionUrl, accessToken]
    .some(pattern => pattern.test(normalized));
}

export function containsExplicitChatSecret(content: string): boolean {
  return matchesSecret(normalizeSensitiveText(content));
}

// Enrollment fields have a narrow purpose. Reject standalone identity-number
// formats even without a label, while allowing ordinary DL/1234/2010 IDs.
export function containsPrivateEnrollmentData(content: string): boolean {
  const normalized = normalizeSensitiveText(content);
  return matchesSecret(normalized)
    || /(?:^|[^0-9])\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/u.test(normalized)
    || /\b[a-z]{5}\d{4}[a-z]\b/iu.test(normalized);
}
