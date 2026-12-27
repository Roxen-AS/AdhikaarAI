# Legal source review workflow

This workflow is for internal source control. It does not certify that a legal answer is correct, establish that the source is up to date, or replace review by qualified Indian counsel.

## Reviewer eligibility changes

When a reviewer loses enrollment verification, their approvals stop supporting answers. A later enrollment approval requires a fresh source review for each affected text. The review queue marks those sources as **Review due**. A qualified reviewer must check the current official version and record a new approval. Prior conversation citations show that review is unavailable until the same material is eligible again.

## Before using it

From the app workspace, run `node lib/db/src/ingest-starter-corpus.mjs --dry-run` to check all four bundled Acts without a database. With `DATABASE_URL` pointing to the migrated Neon staging database, run the same command without `--dry-run` to import BNS, BNSS, BSA, and the Consumer Protection Act as drafts. You can rerun the import after a partial failure. The importer recognizes the same source URL and text hash and leaves existing records in their current state.

1. Apply the current Drizzle schema to the intended database after reviewing the migration plan. The workflow needs `legal_sources`, `legal_source_chunks`, `legal_source_reviews`, `users`, and `lawyer_profiles`.
2. Ingest an official government-hosted source with `lib/db/src/ingest-legal-text.mjs`. Ingestion creates a `draft`; it does not make the source available to answers.
3. Sign in to a platform administrator account and open `/admin/legal-sources`.
4. Compare the displayed imported text, citation, official URL, and source version against the official document. If extraction or OCR needs correction, fix the source text and ingest a new draft before review.
5. Add a note recording what was checked, what source/version was used, and any important limits. A platform administrator whose lawyer enrollment has not been reviewed can inspect or archive a source, but cannot activate it.
6. Confirm the review and activate. Each decision is appended to `legal_source_reviews` with the reviewer, previous/new status, review digest, note, and timestamp. Archive a source when it is superseded or should no longer ground answers.

## Integrity behavior

The review digest covers a versioned canonical JSON payload containing the source title, citation, official URL, jurisdiction, stated version, and every ordered chunk's ordinal, section, heading, and text. The review form submits the digest it displayed; the server recomputes it while locking the source row and refuses a stale approval. Retrieval recomputes the digest for the complete retrieved source material in a repeatable-read transaction and uses it only if it still matches the saved review. A changed citation or chunk therefore drops the source from AI retrieval until an eligible reviewer reviews the current material again.

Before an answer is saved or sent to the user, the API buffers the generated text, keeps numeric `[n]` references only when they map to a source retrieved for that turn, and marks unsupported references. It removes model-generated links and URLs so they cannot appear to be reviewed official sources; users open links from the separate reviewed-source list. This is a citation-format safeguard only: it does not prove that a retrieved source supports the adjacent claim, so answers still need substantive legal review and users must check the official text.

The API verifies the complete source text again before saving the answer and recording usage. If a source is edited or re-approved with different text during generation, the user can retry without losing a request from their allowance. Saved citations are tied to the review digest used for the answer. Chat history flags citations whose reviewed version is no longer available, including older citations saved without a digest. Assistant replies with those citations are excluded from context for new answers.

Only an account marked as platform staff, with the lawyer role and an approved lawyer profile, can activate material. Keep this account limited to a qualified reviewer. The role flags alone are not legal advice or proof of competence; the reviewer must compare the exact text to current authoritative material and record that process.

Each question is limited to 8,000 characters. The API limits chat submissions to 20 attempts per account and 100 per IP per ten minutes, and conversation creation to 30 per account and 120 per IP per ten minutes. Rejected attempts do not consume the monthly successful-answer allowance.

## Launch limits

After a qualified reviewer activates the BNS and BNSS sources in staging, use a synthetic account to send each suggested question from the chat homepage. Confirm that the returned source list includes the expected Act and section, then have the reviewer compare the answer with the cited passages. The four expected references are BNSS § 173 for FIR refusal, BNSS § 35 for arrest notice, BNSS § 482 for anticipatory bail, and BNS § 318 for cheating. An isolated engineering check with the bundled texts, synthetic approvals, and a mock model verified retrieval for all four. Live answer accuracy needs its own review.

Active sources require a review less than 90 days old to remain eligible for retrieval in the pilot. The admin queue marks overdue sources as **Review due**. Recheck the official material and record a new decision using the existing activation flow. Archive superseded material promptly when a change is discovered, including changes within the review window.

- Keep drafts inactive until a qualified reviewer checks the complete source and source version.
- Do not infer that a statute database verifies judgments, amendments, commencement dates, rules, or state-specific law unless those materials were separately ingested and reviewed.
- The current starter corpus contains selected enacted Acts, not a complete or consolidated statement of Indian law. Users must still be told when a reviewed source did not match their question.
- Do not apply a production database schema push from the deployment startup command. Apply reviewed schema changes deliberately and confirm backup/recovery first.
The starter importer checks the PDF, extracted text (LF-normalized) and parsed manifest against data/legal-sources/official-acts/review-baseline.json before importing any Act. For a changed source, compare the official PDF and text, record the new provenance and inspect the changed hashes in review. This snapshot detects changes only. It does not establish currency, accuracy or legal approval. Run the dry run and submit the new draft for independent review.
