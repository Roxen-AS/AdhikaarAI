/** Production release control for lawyer discovery while counsel review is pending. */
export function isLawyerDirectoryEnabled(): boolean {
  const configured = process.env.LAWYER_DIRECTORY_ENABLED;
  if (configured === "true") return true;
  if (configured === "false") return false;
  return process.env.NODE_ENV !== "production";
}

export function sendLawyerDirectoryUnavailable(res: { status: (code: number) => { json: (body: unknown) => unknown } }): void {
  res.status(503).json({ error: "Lawyer discovery is temporarily unavailable while launch review is completed." });
}
