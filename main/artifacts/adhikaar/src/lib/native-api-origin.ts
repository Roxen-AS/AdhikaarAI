/** Keep the installed app and native packaging checks on the same origin policy. */
export function nativeApiOrigin(value: string | undefined): string | null {
  if (!value || !/^https:\/\/[^/?#\\\s@]+\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    const host = url.hostname;
    const labels = host.split(".");
    const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
    if (host.length > 253 || labels.length < 2 || !labels.every(part => label.test(part))
      || /^\d+$/.test(labels.at(-1)!) || /\.(localhost|local|test|invalid|example)$/.test(host)) return null;
    return url.origin;
  } catch {
    return null;
  }
}
