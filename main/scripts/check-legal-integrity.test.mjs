import { unfinishedLegalPages } from "../lib/api-zod/src/legal-acceptance.ts";

test("Release review detects missing documents and unfinished copy outside the draft banner", () => {
  const page = (name, body) => `export function ${name}() { return <LegalLayout>${body}</LegalLayout>; }`;
  const ready = page("PrivacyPage", "Privacy notice") + page("TermsPage", "Terms") + page("SupportPage", "Contact us");
  assert.deepEqual(unfinishedLegalPages("Draft for product review" + ready), []);
  assert.deepEqual(unfinishedLegalPages(ready.replace("Privacy notice", "This draft explains")), ["PrivacyPage"]);
  assert.deepEqual(unfinishedLegalPages(ready.replace("Terms</", "[City to be confirmed]</")), ["TermsPage"]);
  assert.deepEqual(unfinishedLegalPages(ready.replace("Contact us", "Check before public launch")), ["SupportPage"]);
  assert.deepEqual(unfinishedLegalPages(""), ["PrivacyPage", "TermsPage", "SupportPage"]);
});
import { nativeApiOrigin } from "../artifacts/adhikaar/src/lib/native-api-origin.ts";
import { explicitStatuteSections } from "../artifacts/api-server/src/lib/statute-sections.ts";
import { parsePilotInvitations } from "../artifacts/api-server/src/lib/pilot-invitations.ts";
import { unapprovedPublicContacts, invalidPublicContacts, isPublicContactPhone, contactEmailLink, isProductionContactAddress } from "../lib/api-zod/src/contact-email.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { reviewedModelBaseUrl } from "../artifacts/api-server/src/lib/ai-provider-url.ts";
import { containsExplicitChatSecret } from "../artifacts/api-server/src/lib/chat-privacy.ts";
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

test("legal chat blocks labelled credentials without rejecting ordinary legal questions", () => {
  for (const content of [
    "Aadhaar number: 0000 0000 0000",
    "Aadhar card no. 0000-0000-0000",
    "आधार नंबर: ०००० ०००० ००००",
    "OTP is 000000",
    JSON.stringify({ password: "synthetic-secret" }),
    "Aadhaar: 1234\u20115678\u20119012",
    "UPI\u2011PIN: 0000",
    "verification code: 0000",
    "password = fixture-secret",
    "UPI PIN: 0000",
    "api_key: fixture-key",
    "Aadhaar: ১২৩৪ ৫৬৭৮ ৯০১২",
    "Aadhaar: ૧૨૩૪ ૫૬૭૮ ૯૦૧૨",
    "आधार नंबर १२३४\u200b५६७८\u200f९०१२",
    "OTP is ௧௨௩ ௪௫௬",
    "UPI PIN is 1234",
    "CVV 123",
    "PAN card no. ABCDE1234F",
    "rzp_test_FixtureOnly1234",
    "client_secret = synthetic",
    "RAZORPAY_KEY_SECRET=synthetic-test-value",
    "postgresql://fixture:synthetic@example.invalid/db",
    "Authorization: Bearer synthetic.token.fixture",
  ]) assert.equal(containsExplicitChatSecret(content), true, content);
  for (const content of [
    "Can a landlord demand my Aadhaar number?",
    "What are my rights if someone asks for my OTP?",
    "How do I report password theft?",
    "Do I need a PAN card to file a complaint?",
    "Is it legal to ask for a UPI PIN?",
    "What is the court jurisdiction for postal PIN 110001?",
    "What is the appeal procedure for case 123456789012?",
  ]) assert.equal(containsExplicitChatSecret(content), false, content);
});
test("model endpoints require HTTPS in production and reject embedded credentials", () => {
  assert.equal(reviewedModelBaseUrl("https://provider.example/v1", true), "https://provider.example/v1");
  assert.equal(reviewedModelBaseUrl("http://127.0.0.1:8000/v1", false), "http://127.0.0.1:8000/v1");
  for (const input of [
    "http://provider.example/v1", "http://127.0.0.1:8000/v1",
    "https://user:password@provider.example/v1", "https://provider.example/v1?key=test",
    "https://provider.example/v1#fragment", "not a url", undefined,
  ]) assert.equal(reviewedModelBaseUrl(input, true), null);
  assert.equal(reviewedModelBaseUrl("http://provider.example/v1", false), null);
});



test("published contact links and production mailbox checks agree", () => {
  for (const address of [
    "privacy@adhikaar.example", "help@foo.example.com", "user@local.invalid", "x@local.test",
    "abc..def@company.in", "support@-company.in", "support@company..in", "help@domain.in?subject=data",
    "help@company.in\r\nBcc:other@company.in", "a".repeat(65) + "@company.in",
  ]) {
    assert.equal(isProductionContactAddress(address), false, address);
    assert.equal(contactEmailLink(address), undefined, address);
  }
  assert.equal(isProductionContactAddress("help+pilot@support.company.in"), true);
  assert.equal(contactEmailLink("help+pilot@support.company.in"), "mailto:help%2Bpilot@support.company.in");
});
test("public phone configuration rejects placeholders and link payloads", () => {
  for (const phone of ["TBD", "0000000000", "1234", "+91-12-34567890?body=x", "1234567890123456", "12+3456789"]) {
    assert.equal(isPublicContactPhone(phone), false, phone);
  }
  for (const phone of ["+91 98765 43210", "011-23456789", "1800 123 4567"]) {
    assert.equal(isPublicContactPhone(phone), true, phone);
  }
});

test("pilot signup rejects conflicting email or code assignments and malformed lists", () => {
  const parse = raw => parsePilotInvitations(raw, value => value.trim().toLowerCase() || null);
  const a = "a".repeat(64);
  const b = "b".repeat(64);
  const first = "one@example.invalid=" + a;
  assert.deepEqual([...parse(first + ", two@example.invalid=" + b)], [["one@example.invalid", a], ["two@example.invalid", b]]);
  for (const suffix of ["ONE@example.invalid=" + b, "two@example.invalid=" + a, "missing", "bad=short", "=" + b, ""]) {
    assert.equal(parse(first + "," + suffix).size, 0);
  }
});

test("statute citations retain all numbered sections regardless of order", () => {
  const bsa = "Bharatiya Sakshya Adhiniyam";
  for (const query of ["Sections 7 and 8 of BSA", "BSA, 2023: Secs. 7, 8", "BSA sections 7(1) & 8"]) {
    assert.deepEqual(explicitStatuteSections(query), ["7", "8"].map(section => ({ title: bsa, section })));
  }
  assert.equal(explicitStatuteSections("BNS Section 7")?.[0].title, "Bharatiya Nyaya Sanhita");
  assert.equal(explicitStatuteSections("BSA 2022 section 7"), null);
  assert.equal(explicitStatuteSections("Sections 7–9 of BSA"), null);
  assert.deepEqual(explicitStatuteSections("How do I return a faulty product?"), []);
});

test("native clients and packaging accept the same HTTPS service origins", () => {
  assert.equal(nativeApiOrigin("https://API.adhikaar.in:443/"), "https://api.adhikaar.in");
  for (const value of [undefined, "", "http://api.adhikaar.in", "https://127.0.0.1", "https://[::1]",
    "https://dev.localhost", "https://pilot.invalid", "https://user@app.in", "https://app.in/a/..",
    "https://app.in?", "https://app.in#", "https://app.in/path", "https://-bad.in"]) {
    assert.equal(nativeApiOrigin(value), null, value);
  }
});

test("Published signup and client builds require all public contact fields", () => {
  const contacts = {
    VITE_LEGAL_OPERATOR_NAME: "Synthetic QA",
    VITE_LEGAL_REGISTERED_ADDRESS: "Synthetic office",
    VITE_LEGAL_SUPPORT_EMAIL: "support@adhikaar.in",
    VITE_LEGAL_SUPPORT_PHONE: "+91 90000 10001",
    VITE_LEGAL_GRIEVANCE_OFFICER: "Synthetic reviewer",
    VITE_LEGAL_GRIEVANCE_EMAIL: "officer@adhikaar.in",
    VITE_LEGAL_GRIEVANCE_PHONE: "+91 90000 10002",
    VITE_LEGAL_PRIVACY_EMAIL: "privacy@adhikaar.in",
  };
  assert.deepEqual(invalidPublicContacts(contacts), []);
  assert.deepEqual(unapprovedPublicContacts(contacts, {}), Object.keys(contacts));
  assert.deepEqual(unapprovedPublicContacts(contacts, contacts), []);
  assert.deepEqual(unapprovedPublicContacts({ ...contacts, VITE_LEGAL_OPERATOR_NAME: " Synthetic QA " }, contacts), []);
  assert.deepEqual(unapprovedPublicContacts({ ...contacts, VITE_LEGAL_PRIVACY_EMAIL: "other@adhikaar.in" }, contacts), ["VITE_LEGAL_PRIVACY_EMAIL"]);
  for (const field of Object.keys(contacts)) {
    for (const value of [undefined, "  ", "[To be added]", "To be published"]) {
      assert.deepEqual(invalidPublicContacts({ ...contacts, [field]: value }), [field]);
    }
  }
  assert.deepEqual(invalidPublicContacts({
    ...contacts, VITE_LEGAL_SUPPORT_PHONE: "0000000000", VITE_LEGAL_PRIVACY_EMAIL: "privacy@adhikaar.example",
  }), ["VITE_LEGAL_SUPPORT_PHONE", "VITE_LEGAL_PRIVACY_EMAIL"]);
});
