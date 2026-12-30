/** Allow the same public mailboxes in onboarding checks and clickable support links. */
export function isProductionContactAddress(address: string): boolean {
  if (address.length > 254 || !/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address)) return false;
  const [local, domain] = address.split("@");
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (domain.split(".").some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) return false;
  return !/\.(?:example|invalid|test|localhost)$/i.test(domain)
    && !/(?:^|\.)example\.(?:com|net|org)$/i.test(domain);
}

export function contactEmailLink(address: string): string | undefined {
  if (!isProductionContactAddress(address)) return undefined;
  const [local, domain] = address.split("@");
  return `mailto:${encodeURIComponent(local)}@${domain}`;
}

// Check formatting only. Operators must verify delivery before opening signup.
export function isPublicContactPhone(value: string): boolean {
  if (value.length > 32 || !/^\+?[0-9]+(?:[ -][0-9]+)*$/.test(value)) return false;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 && !/^(\d)\1+$/.test(digits);
}

const publicContactFields = [
  "VITE_LEGAL_OPERATOR_NAME", "VITE_LEGAL_REGISTERED_ADDRESS",
  "VITE_LEGAL_SUPPORT_EMAIL", "VITE_LEGAL_SUPPORT_PHONE",
  "VITE_LEGAL_GRIEVANCE_OFFICER", "VITE_LEGAL_GRIEVANCE_EMAIL",
  "VITE_LEGAL_GRIEVANCE_PHONE", "VITE_LEGAL_PRIVACY_EMAIL",
] as const;

export function invalidPublicContacts(env: Record<string, string | undefined>) {
  return publicContactFields.filter(field => {
    const value = env[field]?.trim();
    if (!value || /^\[.*\]$/.test(value) || /^to be published$/i.test(value)) return true;
    if (field.endsWith("_PHONE")) return !isPublicContactPhone(value);
    if (field.endsWith("_EMAIL")) return !isProductionContactAddress(value);
    return false;
  });
}

// Only the eight public fields above belong in the reviewed release snapshot.
// Never copy the rest of the service environment into source control.
export const approvedPublicContacts: Readonly<Partial<Record<typeof publicContactFields[number], string>>> = {};

export function unapprovedPublicContacts(
  env: Record<string, string | undefined>,
  approved = approvedPublicContacts,
) {
  const invalid = new Set(invalidPublicContacts(env));
  return publicContactFields.filter(field => invalid.has(field) || env[field]?.trim() !== approved[field]);
}
