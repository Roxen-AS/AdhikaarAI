const RESEND_EMAILS_API = "https://api.resend.com/emails";

export function supportInboxAddress(): string | undefined {
  const address = process.env.SUPPORT_INBOX_EMAIL?.trim();
  if (!address || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) return undefined;
  return address;
}

export function isAuthEmailConfigured(): boolean {
  const apiKey = process.env["RESEND_API_KEY"];
  const from = process.env["AUTH_EMAIL_FROM"];
  const publicUrl = process.env["AUTH_PUBLIC_URL"];
  if (!apiKey || !from || !publicUrl) return false;

  try {
    const parsed = new URL(publicUrl);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    if (process.env.NODE_ENV === "production"
      && (parsed.protocol !== "https:" || ["localhost", "127.0.0.1"].includes(parsed.hostname))) return false;
    return parsed.protocol === "https:" || (process.env.NODE_ENV !== "production" && parsed.hostname === "localhost");
  } catch {
    return false;
  }
}

export function authActionUrl(path: "verify-email" | "reset-password", token: string): string {
  if (!isAuthEmailConfigured()) throw new Error("Transactional email is not configured");
  const base = new URL(process.env["AUTH_PUBLIC_URL"]!);
  base.pathname = `${base.pathname.replace(/\/$/, "")}/${path}`.replace(/^\/\//, "/");
  base.search = "";
  base.hash = token;
  return base.toString();
}

export async function sendAuthEmail(args: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  if (!isAuthEmailConfigured()) throw new Error("Transactional email is not configured");
  const response = await fetch(RESEND_EMAILS_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env["RESEND_API_KEY"]}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env["AUTH_EMAIL_FROM"],
      to: [args.to],
      subject: args.subject,
      text: args.text,
      html: args.html,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    // Do not include provider response bodies: they may echo recipient data.
    throw new Error(`Transactional email provider returned HTTP ${response.status}`);
  }
}
