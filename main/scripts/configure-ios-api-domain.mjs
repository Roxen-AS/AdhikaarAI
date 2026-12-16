import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const infoPlistPath = path.resolve(scriptDir, "../artifacts/adhikaar/ios/App/App/Info.plist");
const apiBaseUrl = process.env.VITE_API_BASE_URL;
const validateOnly = process.argv[2] === "--validate-only";

if (!apiBaseUrl) {
  throw new Error("Set VITE_API_BASE_URL to the deployed HTTPS API origin before syncing the mobile app.");
}

let apiUrl;
try {
  apiUrl = new URL(apiBaseUrl);
} catch {
  throw new Error("VITE_API_BASE_URL must be a valid HTTPS API origin.");
}

const apiHostname = apiUrl.hostname.toLowerCase();
const hostnameLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const labels = apiHostname.split(".");
if (apiUrl.protocol !== "https:" || apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash
  || apiUrl.pathname !== "/" || apiHostname.length > 253 || labels.length < 2
  || !labels.every((label) => hostnameLabel.test(label)) || /^\d+$/.test(labels.at(-1))
  || [".localhost", ".local", ".test", ".invalid", ".example"].some((suffix) => apiHostname.endsWith(suffix))) {
  throw new Error("VITE_API_BASE_URL must be an HTTPS origin with a public hostname and no path, credentials, query, or fragment.");
}

if (validateOnly) {
  console.log(`Validated mobile API origin ${apiUrl.origin}.`);
  process.exit(0);
}

const plist = await readFile(infoPlistPath, "utf8");
const appBoundDomains = `\t<key>WKAppBoundDomains</key>\n\t<array>\n\t\t<string>${apiHostname}</string>\n\t</array>`;
const existing = /\s*<key>WKAppBoundDomains<\/key>\s*<array>[\s\S]*?<\/array>/;
const updated = existing.test(plist)
  ? plist.replace(existing, `\n${appBoundDomains}`)
  : plist.replace(/\s*<\/dict>\s*<\/plist>\s*$/, `\n${appBoundDomains}\n</dict>\n</plist>\n`);

if (!existing.test(updated)) {
  throw new Error("Could not update WKAppBoundDomains in the iOS Info.plist.");
}

if (updated !== plist) await writeFile(infoPlistPath, updated, "utf8");
console.log(`Configured iOS WKAppBoundDomains for ${apiHostname}.`);
