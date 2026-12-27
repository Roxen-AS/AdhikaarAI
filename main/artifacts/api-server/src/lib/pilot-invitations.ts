// Reject the entire list if an operator assigns an ambiguous or malformed invitation.
export function parsePilotInvitations(raw: string, normalizeEmail: (value: string) => string | null): Map<string, string> {
  const invitations = new Map<string, string>();
  const hashes = new Set<string>();
  for (const entry of raw.split(",")) {
    const separator = entry.lastIndexOf("=");
    if (separator < 0) return new Map();
    const email = normalizeEmail(entry.slice(0, separator));
    const hash = entry.slice(separator + 1).trim();
    if (!email || !/^[0-9a-f]{64}$/.test(hash) || invitations.has(email) || hashes.has(hash)) {
      return new Map();
    }
    hashes.add(hash);
    invitations.set(email, hash);
  }
  return invitations;
}
