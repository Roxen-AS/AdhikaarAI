import { pool, type LegalSourceReference } from "@workspace/db";
import { legalSourceReviewDigest, type LegalSourceReviewChunk, type LegalSourceReviewMaterial } from "../../lib/legal-source-integrity";
import { legalSourceReviewCutoff } from "../../lib/legal-source-freshness";

export interface RetrievedLegalSource extends LegalSourceReference {
  excerpt: string;
  reviewDigest: string;
}

interface CandidateRow extends LegalSourceReference {
  sourceId: number;
  relevance: number;
  excerpt: string;
}

export interface IntegrityRow extends LegalSourceReviewMaterial {
  sourceId: number;
  reviewedContentSha256: string | null;
  ordinal: number;
  section: string | null;
  heading: string;
  content: string;
}

const reviewEligibility = (cutoff: "$1" | "$2", now: "$2" | "$3") => `
  from legal_sources ls
  join users reviewer on reviewer.id = ls.reviewed_by
    and reviewer.is_platform_admin = true and reviewer.role = 'lawyer'
  join lawyer_profiles reviewer_profile on reviewer_profile.user_id = reviewer.id
    and reviewer_profile.verified = true
    and reviewer_profile.verification_status = 'verified'
    and ls.reviewed_at >= reviewer_profile.verification_reviewed_at
  where ls.status = 'active'
    and ls.reviewed_at > ${cutoff}::timestamptz
    and ls.reviewed_at <= ${now}::timestamptz
    and nullif(trim(ls.review_note), '') is not null
    and ls.reviewed_content_sha256 is not null
`;

const sourceIntegrityColumns = `
         ls.id as "sourceId",
         ls.title,
         ls.citation,
         ls.official_url as "officialUrl",
         ls.jurisdiction,
         ls.source_as_of as "sourceAsOf",
         ls.reviewed_content_sha256 as "reviewedContentSha256",
         lsc.ordinal,
         lsc.section,
         lsc.heading,
         lsc.content`;
const sourceIntegrityJoin = "join legal_source_chunks lsc on lsc.source_id = ls.id";

export function matchingReviewDigests(rows: IntegrityRow[]): Map<number, string> {
  const materialBySource = new Map<number, { source: LegalSourceReviewMaterial; chunks: LegalSourceReviewChunk[]; reviewedHash: string | null }>();
  for (const row of rows) {
    let material = materialBySource.get(row.sourceId);
    if (!material) {
      material = {
        source: {
          title: row.title,
          citation: row.citation,
          officialUrl: row.officialUrl,
          jurisdiction: row.jurisdiction,
          sourceAsOf: row.sourceAsOf,
        },
        chunks: [],
        reviewedHash: row.reviewedContentSha256,
      };
      materialBySource.set(row.sourceId, material);
    }
    material.chunks.push({
      ordinal: row.ordinal,
      section: row.section,
      heading: row.heading,
      content: row.content,
    });
  }

  const validDigests = new Map<number, string>();
  for (const [sourceId, material] of materialBySource) {
    if (material.reviewedHash && legalSourceReviewDigest(material.source, material.chunks) === material.reviewedHash) {
      validDigests.set(sourceId, material.reviewedHash);
    }
  }
  return validDigests;
}

async function verifiedSourceDigests(ids: number[] | null): Promise<Map<number, string>> {
  const now = new Date();
  const eligible = reviewEligibility("$1", "$2");
  const { rows } = await pool.query<IntegrityRow>(
    `select ${sourceIntegrityColumns}
     from (select ls.* ${eligible} and ($3::int[] is null or ls.id = any($3::int[]))) ls
     ${sourceIntegrityJoin}
     order by ls.id, lsc.ordinal`,
    [legalSourceReviewCutoff(now), now, ids],
  );
  return matchingReviewDigests(rows);
}

export async function currentReviewedSourceDigests(ids: number[]): Promise<Map<number, string>> {
  return ids.length ? verifiedSourceDigests(ids) : new Map();
}

export async function hasReviewedLegalMaterial(): Promise<boolean> {
  return (await verifiedSourceDigests(null)).size > 0;
}

// With the simple PostgreSQL dictionary, conversational lead-ins become
// required terms. Strip only known wrappers and preserve the remaining query.
function legalSearchQuery(question: string): string {
  const trimmed = question.trim();
  return trimmed.replace(
    /^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:explain|tell me about|help me understand)\s+/iu,
    "",
  ).trim();
}

function explicitStatuteSections(question: string): { title: string; section: string }[] | null {
  const titles: Record<string, string> = {
    BNSS: "Bharatiya Nagarik Suraksha Sanhita",
    "BHARATIYA NAGARIK SURAKSHA SANHITA": "Bharatiya Nagarik Suraksha Sanhita",
    BNS: "Bharatiya Nyaya Sanhita",
    "BHARATIYA NYAYA SANHITA": "Bharatiya Nyaya Sanhita",
    BSA: "Bharatiya Sakshya Adhiniyam",
    "BHARATIYA SAKSHYA ADHINIYAM": "Bharatiya Sakshya Adhiniyam",
    "CONSUMER PROTECTION ACT": "Consumer Protection Act, 2019",
    "CPA 2019": "Consumer Protection Act, 2019",
  };
  const matches = question.matchAll(/\bsections?\s+(\d{1,3}[a-z]?)(?:\s*\(\w+\))*\s+(?:of\s+(?:the\s+)?)?(BNSS|BNS|BSA|Bharatiya\s+Nagarik\s+Suraksha\s+Sanhita|Bharatiya\s+Nyaya\s+Sanhita|Bharatiya\s+Sakshya\s+Adhiniyam|Consumer\s+Protection\s+Act|CPA\s+2019)\b(?:\s*,?\s*(\d{4})\b)?/gi);
  const requests = [...matches];
  if (requests.length > 5) return null;
  const sections = [];
  for (const [, section, act, year] of requests) {
    const title = titles[act.toUpperCase().replace(/\s+/g, " ")];
    const expectedYear = title.includes("Consumer Protection Act") ? "2019" : "2023";
    if (year && year !== expectedYear) return null;
    sections.push({ title, section: section.toUpperCase() });
  }
  return sections;
}

/** Return only reviewed, active material whose metadata and full chunk text still match its approval digest. */
export async function retrieveLegalSources(query: string): Promise<RetrievedLegalSource[]> {
  const searchQuery = legalSearchQuery(query);
  const requestedSections = explicitStatuteSections(query);
  if (!searchQuery || !requestedSections) return [];
  const client = await pool.connect();
  try {
    await client.query("begin isolation level repeatable read read only");
    const now = new Date();
    const candidates = await client.query<CandidateRow>(
      `with requested as (
         select title, section from jsonb_to_recordset($4::jsonb) as request(title text, section text)
       ),
       search_terms as (
         select websearch_to_tsquery('simple', $1) as exact_query,
                websearch_to_tsquery('english', $1) as english_query
       ),
       eligible_chunks as (
         select ls.id as source_id, lsc.id as chunk_id,
           exists (select 1 from requested
             where lower(ls.title) like '%' || lower(requested.title) || '%'
               and upper(lsc.section) = requested.section) as exact_section,
           to_tsvector('simple', coalesce(lsc.heading, '') || ' ' || coalesce(lsc.section, '') || ' ' || lsc.content) as searchable,
           to_tsvector('english', coalesce(lsc.heading, '') || ' ' || coalesce(lsc.section, '') || ' ' || lsc.content) as english_searchable
         from legal_source_chunks lsc
         join (select ls.id, ls.title ${reviewEligibility("$2", "$3")}) ls on ls.id = lsc.source_id
       ),
       exact_matches as (
         select
           source_id, chunk_id,
           case when exact_section then 1 else 0 end
             + ts_rank(searchable, exact_query) as relevance
         from eligible_chunks cross join search_terms
         where exact_section or (not exists (select 1 from requested) and querytree(exact_query) not in ('', 'T')
           and querytree(english_query) not in ('', 'T') and searchable @@ exact_query)
       ),
       matched as (
         select source_id, chunk_id, relevance from exact_matches
         union all
         select source_id, chunk_id, ts_rank(english_searchable, english_query) as relevance
         from eligible_chunks cross join search_terms
         where not exists (select 1 from requested) and not exists (select 1 from exact_matches)
           and querytree(english_query) not in ('', 'T')
           and english_searchable @@ english_query
       ),
       relevant_sources as (
         select source_id, max(relevance) as best_rank
         from matched
         group by source_id
         order by best_rank desc
         limit 10
       )
       select
         ls.id as "sourceId",
         ls.id,
         ls.title,
         ls.citation,
         ls.official_url as "officialUrl",
         lsc.section,
         ls.source_as_of as "sourceAsOf",
         lsc.content as excerpt,
         matched.relevance
       from matched
       join relevant_sources using (source_id)
       join legal_sources ls on ls.id = matched.source_id
       join legal_source_chunks lsc on lsc.id = matched.chunk_id
       order by matched.relevance desc, ls.id, lsc.ordinal
       limit 50`,
      [searchQuery, legalSourceReviewCutoff(now), now, JSON.stringify(requestedSections)],
    );
    if (!candidates.rowCount) {
      await client.query("commit");
      return [];
    }

    const sourceIds = [...new Set(candidates.rows.map((row) => row.sourceId))];
    const integrityRows = await client.query<IntegrityRow>(
      `select ${sourceIntegrityColumns}
       from legal_sources ls
       ${sourceIntegrityJoin}
       where ls.id = any($1::int[])
       order by ls.id, lsc.ordinal`,
      [sourceIds],
    );
    const validDigests = matchingReviewDigests(integrityRows.rows);
    await client.query("commit");

    const reviewed = candidates.rows
      .flatMap(({ sourceId, relevance: _relevance, ...source }) => {
        const reviewDigest = validDigests.get(sourceId);
        return reviewDigest ? [{ ...source, reviewDigest }] : [];
      })
      .slice(0, 5);
    // A partial comparison can mislead even when every returned excerpt is reviewed.
    if (requestedSections.some(request => !reviewed.some(source =>
      source.title.toLowerCase().includes(request.title.toLowerCase()) &&
      source.section?.toUpperCase() === request.section
    ))) return [];
    return reviewed;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
