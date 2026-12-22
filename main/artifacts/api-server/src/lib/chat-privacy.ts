/**
 * Catch common, explicitly labelled secrets before legal chat stores or
 * forwards them. This is a narrow precaution, not general PII detection.
 */
const labelledAadhaar = /(?:\b(?:aadhaar|aadhar|uidai)\b|आधार)(?:\s+(?:number|no\.?|id|card|नंबर|संख्या)){0,2}\s*(?:[:=]|\bis\b|है)?\s*\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/iu;
const labelledOtp = /(?:\b(?:otp|one[ -]time password|verification code)\b|ओटीपी)\s*(?:[:=]|\bis\b|है)?\s*\d{4,8}(?!\d)/iu;
const assignedSecret = /\b(?:password|passcode|pin|api[ _-]?key|cvv|cvc)\s*[:=]\s*\S+/iu;

export function containsExplicitChatSecret(content: string): boolean {
  const normalized = content.normalize("NFKC")
    .replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x0966));
  return labelledAadhaar.test(normalized) || labelledOtp.test(normalized) || assignedSecret.test(normalized);
}
