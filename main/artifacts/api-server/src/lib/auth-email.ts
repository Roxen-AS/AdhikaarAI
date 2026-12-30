import { isProductionContactAddress } from "@workspace/api-zod";
export { isProductionContactAddress };

const RESEND_EMAILS_API = "https://api.resend.com/emails";
const emailPattern = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;

export function supportInboxAddress(): string | undefined {
  const address = process.env.SUPPORT_INBOX_EMAIL?.trim();
  if (!address || !emailPattern.test(address)) return undefined;
  if (process.env.NODE_ENV === "production" && !isProductionContactAddress(address)) return undefined;
  return address;
}

// Only fixed labels should reach the startup log.
export function authEmailIssues(env: NodeJS.ProcessEnv = process.env): string[] {
  const issues: string[] = [];
  const from = env.AUTH_EMAIL_FROM?.trim() ?? "";
  const address = from.match(/^[^<>\r\n]+<([^<>]+)>$/)?.[1] ?? from;
  const production = env.NODE_ENV === "production";
  if (!env.RESEND_API_KEY?.trim()) issues.push("RESEND_API_KEY missing");
  if (!emailPattern.test(address) || /[\r\n]/.test(from)
    || (production && (!isProductionContactAddress(address) || address.toLowerCase().endsWith("@resend.dev")))) {
    issues.push("AUTH_EMAIL_FROM missing or invalid sender");
  }

  const url = URL.parse(env.AUTH_PUBLIC_URL?.trim() ?? "");
  const localHttp = !production && url?.protocol === "http:" && url.hostname === "localhost";
  if (!url || url.username || url.password || url.search || url.hash
    || (url.protocol !== "https:" && !localHttp) || (production && url.pathname !== "/")) {
    issues.push("AUTH_PUBLIC_URL missing or invalid app origin");
  } else if (production) {
    const allowed = (env.CORS_ALLOWED_ORIGINS ?? "").split(",").map(origin => origin.trim());
    if (env.RENDER_EXTERNAL_HOSTNAME) allowed.push("https://" + env.RENDER_EXTERNAL_HOSTNAME);
    if (!allowed.includes(url.origin)) issues.push("AUTH_PUBLIC_URL outside allowed origins");
  }
  return issues;
}

export function isAuthEmailConfigured(): boolean {
  return authEmailIssues().length === 0;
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
