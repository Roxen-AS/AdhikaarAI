import assert from "node:assert/strict";
import test from "node:test";
import { authEmailIssues } from "../artifacts/api-server/src/lib/auth-email.ts";

const config = {
  NODE_ENV: "production",
  RESEND_API_KEY: "fixture-only",
  AUTH_EMAIL_FROM: "Pilot <accounts@adhikaar.in>",
  AUTH_PUBLIC_URL: "https://pilot.onrender.com",
  RENDER_EXTERNAL_HOSTNAME: "pilot.onrender.com",
};

test("Report missing email settings without logging their values", () => {
  assert.deepEqual(authEmailIssues({ NODE_ENV: "production" }), [
    "RESEND_API_KEY missing", "AUTH_EMAIL_FROM missing or invalid sender", "AUTH_PUBLIC_URL missing or invalid app origin",
  ]);
  assert.deepEqual(authEmailIssues(config), []);
  assert.deepEqual(authEmailIssues({ ...config, AUTH_PUBLIC_URL: "https://app.adhikaar.in", CORS_ALLOWED_ORIGINS: "https://app.adhikaar.in" }), []);
  assert.deepEqual(authEmailIssues({ ...config, AUTH_PUBLIC_URL: "https://other.adhikaar.in" }), ["AUTH_PUBLIC_URL outside allowed origins"]);
  for (const sender of ["sender@resend.dev", "sender@pilot.invalid", "Test\nSender <user@adhikaar.in>"]) {
    assert.deepEqual(authEmailIssues({ ...config, AUTH_EMAIL_FROM: sender }), ["AUTH_EMAIL_FROM missing or invalid sender"]);
  }
});

test("Production links need a trusted HTTPS root while localhost works in development", () => {
  for (const url of ["http://localhost:5000", "https://pilot.onrender.com/reset", "https://pilot.onrender.com/?a=1",
    "https://pilot.onrender.com/#test", "https://user:fixture@pilot.onrender.com", "invalid"]) {
    assert.deepEqual(authEmailIssues({ ...config, AUTH_PUBLIC_URL: url }), ["AUTH_PUBLIC_URL missing or invalid app origin"]);
  }
  assert.deepEqual(authEmailIssues({ ...config, NODE_ENV: "development", AUTH_PUBLIC_URL: "http://localhost:5173" }), []);
});
