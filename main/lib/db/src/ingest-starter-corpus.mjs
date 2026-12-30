import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--dry-run")) {
  console.error("Usage: node lib/db/src/ingest-starter-corpus.mjs [--dry-run]");
  process.exit(1);
}
if (args.length === 0 && !process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL to the migrated database where you want to stage the drafts.");
  process.exit(1);
}

const ingest = fileURLToPath(new URL("./ingest-legal-text.mjs", import.meta.url));
const corpus = new URL("../../../data/legal-sources/official-acts/", import.meta.url);
const sources = ["bns-2023", "bnss-2023", "bsa-2023", "consumer-protection-2019"];

// Check all files before any database write. A matching snapshot is not legal approval.
const baseline = JSON.parse(readFileSync(new URL("review-baseline.json", corpus), "utf8"));
const digest = value => createHash("sha256").update(value).digest("hex");
for (const source of sources) {
  const read = suffix => readFileSync(new URL(source + suffix, corpus));
  const actual = {
    pdf: digest(read(".pdf")),
    text: digest(read(".txt").toString("utf8").replaceAll("\r\n", "\n")),
    metadata: digest(JSON.stringify(JSON.parse(read(".manifest.json").toString("utf8")))),
  };
  for (const [field, value] of Object.entries(actual)) {
    if (baseline[source]?.[field] !== value) {
      throw new Error(source + " " + field + " changed. Review the official copy, extraction and metadata before updating the baseline.");
    }
  }
}

for (const source of sources) {
  const manifest = fileURLToPath(new URL(`${source}.manifest.json`, corpus));
  const extractedText = fileURLToPath(new URL(`${source}.txt`, corpus));
  const result = spawnSync(process.execPath, [ingest, manifest, extractedText, ...args], { stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`Stopped at ${source}. Run the same command again after resolving the issue.`);
    process.exit(result.status ?? 1);
  }
}
