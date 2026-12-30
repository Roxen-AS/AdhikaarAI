import { nativeApiOrigin } from "../artifacts/adhikaar/src/lib/native-api-origin.ts";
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

const origin = nativeApiOrigin(apiBaseUrl);
if (!origin) {
  throw new Error("VITE_API_BASE_URL must be an HTTPS origin with a public hostname and no path, credentials, query, or fragment.");
}
const apiUrl = new URL(origin);
const apiHostname = apiUrl.hostname;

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
