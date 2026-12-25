/* Fake Resend and GitHub servers, the API client and the browser helpers. */
"use strict";

const { spawn } = require("child_process");
const { Client } = require("pg");
const crypto = require("crypto");
const { hashPassword } = require("../server/password");

const ADMIN_PASSWORD = "smoke-test-password-123";
// Fake Resend API: records every email; `failNext` makes the next one 500.
const RESEND_PORT = 3199;
const fakeResend = { emails: [], failNext: false, server: null };
function startFakeResend() {
  fakeResend.server = require("http").createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const fail = fakeResend.failNext;
      fakeResend.failNext = false;
      fakeResend.emails.push({ headers: req.headers, body: JSON.parse(body || "{}"), failed: fail });
      res.writeHead(fail ? 500 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(fail ? { message: "simulated outage" } : { id: "re_test_" + fakeResend.emails.length }));
    });
  }).listen(RESEND_PORT);
}

// Fake GitHub Issues API for admin feedback (#40): POST creates an issue,
// GET returns its current state; tests change state via fakeGitHub.issues.
const GITHUB_PORT = 3198;
const fakeGitHub = { issues: {}, created: [], failNext: false, server: null };
function startFakeGitHub() {
  fakeGitHub.server = require("http").createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (fakeGitHub.failNext) { fakeGitHub.failNext = false; return send(502, { message: "simulated outage" }); }
      const create = req.method === "POST" && /^\/repos\/[^/]+\/[^/]+\/issues$/.test(req.url);
      const get = req.method === "GET" && req.url.match(/^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)$/);
      if (create) {
        const n = 100 + fakeGitHub.created.length + 1;
        const data = JSON.parse(body || "{}");
        fakeGitHub.created.push({ number: n, headers: req.headers, url: req.url, data });
        fakeGitHub.issues[n] = { number: n, state: "open", state_reason: null, labels: (data.labels || []).map((name) => ({ name })) };
        return send(201, { number: n, html_url: "https://github.com/test/shop/issues/" + n });
      }
      if (get && fakeGitHub.issues[get[1]]) return send(200, fakeGitHub.issues[get[1]]);
      send(404, { message: "Not Found" });
    });
  }).listen(GITHUB_PORT);
}

const SECRETS = {
  ADMIN_PASSWORD_HASH: hashPassword(ADMIN_PASSWORD),
  PII_ENC_KEY: crypto.randomBytes(32).toString("base64"),
  COOKIE_SECURE: "false",
  RESEND_API_KEY: "re_smoke_key",
  CRON_SECRET: "cron-smoke-secret",
  RESEND_API_URL: `http://localhost:${RESEND_PORT}/emails`,
  GITHUB_TOKEN: "gh_smoke_token",
  GITHUB_API_URL: `http://localhost:${GITHUB_PORT}`,
  FEEDBACK_REPO: "test/shop"
};

// Own port, so a dev server on :3001 doesn't get tested by mistake.
const PORT = process.env.SMOKE_PORT || "3101";
const BASE_URL = process.env.SMOKE_BASE || "http://localhost:" + PORT;

let stepNo = 0;
function step(name) { stepNo++; console.log(`\n[step ${stepNo}] ${name}`); }
function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT FAILED: " + msg);
  console.log("  ok — " + msg);
}
// Tiny cookie jar: holds the admin session cookie once logged in.
let adminCookie = null;
let lastSetCookie = "";
async function api(method, path, body, expectStatus, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  if (adminCookie && !opts.anon) headers.Cookie = adminCookie;
  Object.assign(headers, opts.headers || {});
  const r = await fetch(BASE_URL + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = r.headers.get("set-cookie");
  if (setCookie) lastSetCookie = setCookie;
  if (setCookie && !opts.anon) adminCookie = setCookie.split(";")[0];
  const data = await r.json().catch(() => ({}));
  if (expectStatus !== undefined && r.status !== expectStatus) {
    throw new Error(`ASSERT FAILED: ${method} ${path} -> ${r.status}, expected ${expectStatus} (${JSON.stringify(data)})`);
  }
  return { status: r.status, data };
}

function testDbUrl() {
  const u = new URL(process.env.POSTGRES_URL || process.env.DATABASE_URL);
  u.pathname = "/dimitris_test";
  return u.toString();
}

function dbUrl(name) {
  const u = new URL(process.env.POSTGRES_URL || process.env.DATABASE_URL);
  u.pathname = "/" + name;
  return u.toString();
}

async function resetDb(name) {
  const admin = new Client({ connectionString: process.env.POSTGRES_URL || process.env.DATABASE_URL });
  await admin.connect();
  // terminate stray connections so DROP works
  await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid <> pg_backend_pid()`, [name]);
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
}
const resetTestDb = () => resetDb("dimitris_test");

// axe-core accessibility scan. Injected with page.evaluate (not a <script>
// tag) so the app's strict CSP doesn't block it. Fails on serious/critical.
const AXE_SOURCE = require("fs").readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
async function axeCheck(page, label) {
  await page.evaluate(AXE_SOURCE);
  const res = await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ["violations"] });
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => v.id + " (" + v.nodes.length + "): " + v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(", "));
  });
  assert(res.length === 0, "axe: no serious/critical issues — " + label + (res.length ? " → " + res.join(" | ") : ""));
}

async function fillAddress(page) {
  await page.fill('#checkoutForm input[name="name"]', "Browser Buyer");
  await page.fill('#checkoutForm input[name="email"]', "browser.buyer@example.com");
  await page.fill('#checkoutForm input[name="street"]', "2 Test Ave");
  await page.fill('#checkoutForm input[name="city"]', "Olympia");
  await page.selectOption("#stateSelect", "WA");
  await page.fill('#checkoutForm input[name="zip"]', "98501");
}
async function fillCard(page, number) {
  await page.fill("#ccNum", number);
  await page.fill("#ccExp", "1230");
  await page.fill("#ccCvc", "123");
  await page.fill("#ccName", "Browser Buyer");
}

let serverProc = null;
async function startServer() {
  const env = { ...process.env, ...SECRETS, POSTGRES_URL: testDbUrl(), PORT };
  delete env.DATABASE_URL;
  serverProc = spawn("node", ["server/index.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
  serverProc.stdout.on("data", (d) => process.stdout.write("[srv] " + d));
  serverProc.stderr.on("data", (d) => process.stderr.write("[srv] " + d));
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    try {
      const r = await fetch(BASE_URL + "/api/health");
      if (r.ok) return;
    } catch (e) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("ASSERT FAILED: server did not become healthy in 30s");
}
function stopServer() {
  if (serverProc) serverProc.kill();
  if (fakeResend.server) fakeResend.server.close();
  if (fakeGitHub.server) fakeGitHub.server.close();
}

module.exports = {
  ADMIN_PASSWORD, SECRETS, BASE_URL, fakeResend, fakeGitHub, startFakeResend, startFakeGitHub,
  step, stepCount: () => stepNo, assert, api, adminSession: () => adminCookie, lastCookie: () => lastSetCookie,
  testDbUrl, dbUrl, resetDb, resetTestDb, startServer, stopServer, axeCheck, fillAddress, fillCard
};
