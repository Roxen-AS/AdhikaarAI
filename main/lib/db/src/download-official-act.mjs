import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, basename, resolve } from "node:path";

const [manifestPath] = process.argv.slice(2);
if (!manifestPath) throw new Error("Usage: node lib/db/src/download-official-act.mjs <manifest.json>");
const absoluteManifestPath = resolve(manifestPath);
const manifest = JSON.parse(await readFile(absoluteManifestPath, "utf8"));
const url = new URL(manifest.officialUrl);
const allowedHosts = new Set(["www.indiacode.nic.in", "www.mha.gov.in", "consumeraffairs.gov.in"]);
if (url.protocol !== "https:" || !allowedHosts.has(url.hostname)) {
  throw new Error("Downloads are restricted to allowlisted HTTPS government source URLs");
}
const outputPath = resolve(dirname(absoluteManifestPath), `${basename(absoluteManifestPath).replace(/\.manifest\.json$/, "")}.pdf`);
const response = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "follow" });
if (new URL(response.url).hostname !== url.hostname) throw new Error("Refusing a redirect away from the configured official source");
if (!response.ok) throw new Error(`Official source returned HTTP ${response.status}`);
const bytes = Buffer.from(await response.arrayBuffer());
if (bytes.length < 10_000 || bytes.length > 30_000_000 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
  throw new Error("Response is not a complete PDF within the expected size range; no file was written");
}
await writeFile(outputPath, bytes, { flag: "wx" });
console.log(`Saved ${bytes.length} bytes to ${outputPath}`);
console.log(`SHA-256: ${createHash("sha256").update(bytes).digest("hex")}`);
