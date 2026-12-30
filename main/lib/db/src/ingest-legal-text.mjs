import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const [manifestPath, textPath, mode] = process.argv.slice(2);
const dryRun = mode === "--dry-run";
if (mode && !dryRun) throw new Error(`Unknown option '${mode}'`);
if (!manifestPath || !textPath) {
  throw new Error("Usage: node lib/db/src/ingest-legal-text.mjs <manifest.json> <official-text.txt> [--dry-run]");
}
if (!dryRun && !process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const rawText = await readFile(textPath, "utf8");
const content = rawText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
const sourceUrl = new URL(manifest.officialUrl);
if (sourceUrl.protocol !== "https:" || !/(^|\.)((nic\.in)|(gov\.in))$/.test(sourceUrl.hostname)) {
  throw new Error("Only HTTPS sources hosted on Indian government domains can be ingested");
}
for (const field of ["title", "citation", "sourceAsOf"]) {
  if (typeof manifest[field] !== "string" || !manifest[field].trim()) {
    throw new Error(`Manifest field '${field}' is required`);
  }
}
if (content.length < 2000) throw new Error("Source text is unexpectedly short; refusing to ingest incomplete material");

const contentSha256 = createHash("sha256").update(content, "utf8").digest("hex");
const maxChunkLength = 1500;
const chunks = [];
let current = "";
let currentSection = null;
let currentHeading = "";
const pushChunk = () => {
  const text = current.trim();
  if (text) chunks.push({ section: currentSection, heading: currentHeading.slice(0, 240), content: text });
  current = "";
};
for (const rawLine of content.split("\n")) {
  const line = rawLine.trimEnd();
  if (!line.trim()) {
    if (current && !current.endsWith("\n\n")) current += "\n";
    continue;
  }
  const sectionStart = line.match(/^\s*(\d{1,3}[A-Z]?)\s*\.\s*(?:\(|[A-Z]|$)/);
  // Keep section boundaries intact where possible, with the section id on every
  // split chunk so retrieval can cite it without guessing from OCR text.
  if (sectionStart && current && currentSection !== sectionStart[1]) {
    pushChunk();
    currentHeading = "";
  }
  if (sectionStart) currentSection = sectionStart[1];
  if (!currentHeading && !/^\[PAGE \d+\]$/.test(line)) currentHeading = line;
  const piece = `${current ? "\n" : ""}${line}`;
  if (current.length + piece.length > maxChunkLength && current) pushChunk();
  if (line.length > maxChunkLength) {
    let remainder = line;
    while (remainder.length > maxChunkLength) {
      const splitAt = remainder.lastIndexOf(" ", maxChunkLength);
      const boundary = splitAt > maxChunkLength / 2 ? splitAt : maxChunkLength;
      current = remainder.slice(0, boundary);
      pushChunk();
      remainder = remainder.slice(boundary).trimStart();
    }
    current = remainder;
  } else {
    current += piece;
  }
  if (current.length >= maxChunkLength) pushChunk();
}
pushChunk();

if (dryRun) {
  const sections = new Set(chunks.map(({ section }) => section).filter(Boolean));
  console.log(JSON.stringify({
    title: manifest.title,
    contentCharacters: content.length,
    chunks: chunks.length,
    maxChunkCharacters: Math.max(...chunks.map(({ content: chunk }) => chunk.length)),
    distinctSectionLabels: sections.size,
    contentSha256,
    destinationStatus: "draft",
  }));
  process.exit(0);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const client = await pool.connect();
try {
  await client.query("begin");
  const existing = await client.query(
    "select id from legal_sources where official_url = $1 and content_sha256 = $2 limit 1",
    [manifest.officialUrl, contentSha256],
  );
  if (existing.rowCount) {
    await client.query("rollback");
    console.log(`Already ingested as source ${existing.rows[0].id}; no changes made.`);
  } else {
    const inserted = await client.query(
      `insert into legal_sources (title, citation, official_url, jurisdiction, source_as_of, content_sha256, status)
       values ($1, $2, $3, $4, $5, $6, 'draft') returning id`,
      [manifest.title, manifest.citation, manifest.officialUrl, manifest.jurisdiction ?? "India", manifest.sourceAsOf, contentSha256],
    );
    const sourceId = inserted.rows[0].id;
    for (let ordinal = 0; ordinal < chunks.length; ordinal += 1) {
      const { content: text, heading, section } = chunks[ordinal];
      await client.query(
        "insert into legal_source_chunks (source_id, ordinal, section, heading, content) values ($1, $2, $3, $4, $5)",
        [sourceId, ordinal, section, heading, text],
      );
    }
    await client.query("commit");
    console.log(`Imported ${chunks.length} chunks as draft source ${sourceId} (${contentSha256}).`);
    console.log("Review the source text and then explicitly activate it before it can ground user answers.");
  }
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  client.release();
  await pool.end();
}
