/** Validate a server-side model endpoint before sending credentials or legal prompts. */
export function reviewedModelBaseUrl(value: string | undefined, production: boolean): string | null {
  const input = value?.trim();
  if (!input) return null;
  try {
    const url = new URL(input);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol === "https:" || (!production && url.protocol === "http:" && url.hostname === "127.0.0.1")) {
      return input;
    }
  } catch {
    // Invalid configuration remains unavailable.
  }
  return null;
}
