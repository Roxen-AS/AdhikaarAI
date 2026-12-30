import { createRequire } from "node:module";
const { preview } = createRequire(new URL("../artifacts/adhikaar/package.json", import.meta.url))("vite");
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const cases = [1, 2].map(id => ({
  id, title: "Fixture Case " + id, mode: "citizen", language: "en",
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
}));
let releaseHistory;
let releaseDeletion;
let writes = 0;
let resetSession = false;
function fixture(req, res) {
  const path = req.url.split("?")[0];
  const reply = body => {
    res.writeHead(body ? 200 : 404, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "DELETE" && path === "/openai/conversations/1" && !releaseDeletion) {
    const deletedCase = cases.find(item => item.id === 1);
    assert.ok(deletedCase);
    releaseDeletion = () => {
      cases.splice(cases.indexOf(deletedCase), 1);
      res.writeHead(204).end();
    };
    return;
  }
  if (path === "/auth/signup-status") return reply({ available: false, inviteOnly: false, accountEmailAvailable: true });
  if (path === "/auth/password-reset" && req.method === "POST") {
    resetSession = true;
    return reply({ reset: true, sessionRevoked: true });
  }
  if (path === "/auth/me" && resetSession) {
    res.writeHead(401, { "Content-Type": "application/json" });
    return res.end("{}");
  }
  if (req.method !== "GET") {
    writes++;
    return reply(null);
  }
  if (path === "/auth/me") return reply({ id: 777, role: "citizen", name: "QA", email: "qa@example.invalid", emailVerified: true });
  if (path === "/openai/status") return reply({ available: true });
  if (path === "/openai/conversations") return reply(cases);
  const item = cases.find(c => path === "/openai/conversations/" + c.id);
  if (!item) return reply(null);
  const respond = () => reply({ ...item, messages: [
    { id: item.id, role: "user", content: "History " + item.id, createdAt: item.createdAt, sources: [] },
  ] });
  if (item.id === 1 && !releaseHistory) releaseHistory = respond;
  else respond();
}

async function until(check, label, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw Error("Timed out waiting for " + label);
}

// Exercise the release bundle with synthetic API responses only.
const server = await preview({
  configFile: false, root: "artifacts/adhikaar", build: { outDir: "dist/public" },
  preview: { host: "127.0.0.1", port: 5277, strictPort: true },
  plugins: [{ name: "synthetic-cases", configurePreviewServer(app) {
    app.middlewares.use("/api", fixture);
  } }],
});
const profile = mkdtempSync(join(tmpdir(), "case-test-"));
const chrome = spawn(process.env.CHROME_BIN || "google-chrome", [
  "--headless=new", "--disable-gpu", "--disable-background-networking", "--no-first-run",
  "--no-default-browser-check", "--user-data-dir=" + profile, "--remote-debugging-port=0",
  "--window-size=1440,950", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
let startupError;
let diagnostics = "";
chrome.on("error", error => { startupError = error; });
chrome.stderr.on("data", chunk => {
  diagnostics = (diagnostics + chunk.toString()).slice(-1500);
});
let socket;
try {
  const port = await until(() => {
    if (startupError) throw startupError;
    if (chrome.exitCode !== null || chrome.signalCode) {
      throw Error("Chrome exited before startup: " + (chrome.signalCode ?? chrome.exitCode) + " " + diagnostics);
    }
    try { return readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; }
    catch { return false; }
  }, "Chrome startup", 600).catch(error => {
    if (diagnostics) console.error(diagnostics);
    throw error;
  });
  const tab = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find(t => t.type === "page");
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await once(socket, "open");
  let id = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const run = async expression => {
    const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!response.exceptionDetails, expression);
    return response.result.value;
  };
  await send("Page.navigate", { url: "http://127.0.0.1:5277/" });
  const find = key => 'document.querySelector(\'[data-testid="' + key + '"]\')';
  const click = async key => {
    await until(() => run("!!" + find(key)), key);
    await run(find(key) + ".click()");
  };
  const input = find("input-message");
  const history = id => 'document.body.innerText.includes("History ' + id + '")';
  const draft = async () => {
    await run(input + ".focus()");
    await send("Input.insertText", { text: "Synthetic draft" });
    await until(() => run(input + '.value==="Synthetic draft"'), "draft");
  };
  const blank = async () => {
    assert.equal(await run(input + ".value"), "");
    assert.ok(await run(find("button-send") + ".disabled"));
    assert.equal(await run(history(2)), false);
  };
  await click("link-conversation-2");
  await until(() => run(history(2)), "second case");
  await draft();
  await click("link-conversation-2");
  assert.equal(await run(input + ".value"), "Synthetic draft");
  await click("link-conversation-1");
  await until(() => releaseHistory, "pending first case");
  await blank();
  await click("link-conversation-2");
  await until(() => run(history(2)), "return to second case");
  await draft();
  releaseHistory();
  await until(() => run('performance.getEntriesByType("resource").some(e=>e.name.endsWith("/conversations/1") && e.responseEnd>0)'), "late history response");
  await run("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  assert.equal(await run(input + ".value"), "Synthetic draft");
  assert.ok(await run(history(2)));
  assert.equal(await run(history(1)), false);
  await click("link-conversation-1");
  await until(() => run(history(1)), "first case");
  await blank();
  await draft();
  await click("button-new-chat");
  await until(() => run("!" + history(1)), "new consultation");
  await blank();
  // Complete deletion only after the user has switched cases and typed again.
  await click("link-conversation-1");
  await until(() => run(history(1)), "case to delete");
  await run(find("link-conversation-1") + ".querySelector('button').click()");
  await until(() => releaseDeletion, "pending deletion");
  await click("link-conversation-2");
  await until(() => run(history(2)), "second case during deletion");
  await draft();
  releaseDeletion();
  await until(() => run("!" + find("link-conversation-1")), "deleted case removed from sidebar");
  assert.equal(await run(input + ".value"), "Synthetic draft");
  assert.ok(await run(history(2)));
  assert.equal(await run(history(1)), false);
  assert.equal(writes, 0);
  console.log("Chat draft isolation passed across delayed history, case selection, new consultations and delayed deletion.");

  for (const [page, action, submit] of [
    ["verify-email", "resend-verification", "Send verification email"],
    ["reset-password", "request-password-reset", "Send reset link"],
  ]) {
    await send("Page.navigate", { url: "http://127.0.0.1:5277/" + page + "#malformed!fragment" });
    const target = "/auth?action=" + action;
    await until(() => run(`!location.hash && !!document.querySelector('a[href="${target}"]')`), "invalid " + page);
    await run(`document.querySelector('a[href="${target}"]').click()`);
    await until(() => run(`document.querySelector('button[type=submit]:enabled')?.innerText.includes("${submit}")`), action);
    assert.equal(await run("!!document.querySelector('input[type=password]')"), false);
    assert.equal(await run("localStorage.getItem('adhikaar-session-change')"), null);
    assert.equal(writes, 0);
  }
  console.log("Invalid links offer replacement requests to signed-in users without submitting tokens.");

  await send("Page.navigate", { url: "http://127.0.0.1:5277/reset-password#" + "x".repeat(43) });
  await until(() => run("!!document.getElementById('new-password') && !location.hash"), "reset form");
  await run(`(() => {
    for (const id of ["new-password", "confirm-password"]) {
      const field = document.getElementById(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "Synthetic-pass-123");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  })()`);
  await run("document.querySelector('form').requestSubmit()");
  await until(() => run("document.body.innerText.includes('Continue to sign in')"), "reset success");
  assert.ok(resetSession);
  assert.ok(await run("localStorage.getItem('adhikaar-session-change')?.startsWith('signout:')"));
  await run("document.querySelector('a[href=\"/auth\"]').click()");
  await until(() => run("!!document.getElementById('email') && location.pathname === '/auth'"), "sign in after reset");
  console.log("Signed-in password reset clears the cached account and returns to sign in.");
} finally {
  socket?.close();
  const closed = chrome.pid && chrome.exitCode === null && !chrome.signalCode ? once(chrome, "close") : null;
  chrome.kill();
  await server.close();
  if (closed) await closed;
  rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
}
