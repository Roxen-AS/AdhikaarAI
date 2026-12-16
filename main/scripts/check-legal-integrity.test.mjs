import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeLegalAnswer } from "../artifacts/api-server/src/lib/legal-answer-integrity.ts";
import { legalSourceNeedsReview, legalSourceReviewCutoff } from "../artifacts/api-server/src/lib/legal-source-freshness.ts";
import { legalSourceReviewDigest } from "../artifacts/api-server/src/lib/legal-source-integrity.ts";

test("an answer requires at least one citation from the retrieved set", () => {
  assert.equal(sanitizeLegalAnswer("Uncited answer", 2), null);
  assert.equal(sanitizeLegalAnswer("Wrong references [0] and [3]", 2), null);
  assert.equal(sanitizeLegalAnswer("Supported marker [2] and unknown [3]", 2),
    "Supported marker [2] and unknown [unverified source reference]");
});

test("the answer sanitizer removes common model-generated links", () => {
  const answer = sanitizeLegalAnswer("See [site](https://example.test), https://example.test and ![image](https://example.test/p.png). [1]", 1);
  assert.ok(answer);
  assert.doesNotMatch(answer, /example\.test/);
  assert.match(answer, /\[1\]/);
});

test("source approval binds metadata and every ordered excerpt", () => {
  const source = { title: "Synthetic Act", citation: "Example", officialUrl: "https://example.test",
    jurisdiction: "India", sourceAsOf: "Fixture version" };
  const first = { ordinal: 0, section: "1", heading: "First", content: "Synthetic first passage" };
  const second = { ordinal: 1, section: "1", heading: "Second", content: "Synthetic second passage" };
  const digest = legalSourceReviewDigest(source, [first, second]);
  assert.equal(legalSourceReviewDigest(source, [second, first]), digest);
  assert.notEqual(legalSourceReviewDigest({ ...source, sourceAsOf: "Changed version" }, [first, second]), digest);
  assert.notEqual(legalSourceReviewDigest(source, [first, { ...second, content: "Changed text" }]), digest);
});

test("expired, missing and future reviews require a new review", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  const cutoff = legalSourceReviewCutoff(now);
  assert.equal(legalSourceNeedsReview(now, now), false);
  assert.equal(legalSourceNeedsReview(cutoff, now), true);
  assert.equal(legalSourceNeedsReview(new Date(now.getTime() + 1), now), true);
  assert.equal(legalSourceNeedsReview(null, now), true);
});
