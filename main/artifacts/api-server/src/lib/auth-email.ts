const RESEND_EMAILS_API = "https://api.resend.com/emails";
const emailPattern = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;

export function isProductionContactAddress(address: string): boolean {
  return emailPattern.test(address)
    && !/\.(?:example|invalid|test|localhost)$/i.test(address)
    && !/@(?:[^@]+\.)?example\.(?:com|net|org)$/i.test(address);
}

export function supportInboxAddress(): string | undefined {
  const address = process.env.SUPPORT_INBOX_EMAIL?.trim();
  if (!address || !emailPattern.test(address)) return undefined;
  if (process.env.NODE_ENV === "production" && !isProductionContactAddress(address)) return undefined;
  return address;
}

export function isAuthEmailConfigured(): boolean {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.AUTH_EMAIL_FROM?.trim();
  const publicUrl = process.env.AUTH_PUBLIC_URL?.trim();
  if (!apiKey || !from || !publicUrl) return false;
  const senderAddress = from.match(/^[^<>\r\n]+<([^<>]+)>$/)?.[1] ?? from;
  if (!emailPattern.test(senderAddress)) return false;

  const parsed = URL.parse(publicUrl);
  if (!parsed || parsed.username || parsed.password || parsed.search || parsed.hash) return false;
  if (process.env.NODE_ENV !== "production") {
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && parsed.hostname === "localhost");
  }
  if (senderAddress.toLowerCase().endsWith("@resend.dev") || parsed.protocol !== "https:" || parsed.pathname !== "/") return false;
  const origins = (process.env.CORS_ALLOWED_ORIGINS ?? "").split(",").map((origin) => origin.trim());
  if (process.env.RENDER_EXTERNAL_HOSTNAME) origins.push(`https://${process.env.RENDER_EXTERNAL_HOSTNAME}`);
  return origins.includes(parsed.origin);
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
      Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.AUTH_EMAIL_FROM!.trim(),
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
