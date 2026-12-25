/* Dimitris Pens — Express app (Postgres).
 *
 * Imported by server/index.js (local: listens) and api/index.js (Vercel:
 * exported as the serverless function). No app.listen here.
 *
 * Public:
 *   GET    /api/health
 *   GET    /api/cron/cleanup         daily housekeeping (Bearer CRON_SECRET; Vercel Cron)
 *   GET    /api/settings             public storefront settings (+ field metadata)
 *   GET    /api/products             (sort_order; includes category_name)
 *   GET    /api/categories           (with product_count)
 *   POST   /api/orders/quote         {items, state, ship_method} -> server totals
 *   POST   /api/payments/mock        {amount_cents, currency?, card:{number,...}}
 *   POST   /api/orders               {items, address, email, ship_method?, payment_id}
 *   POST   /api/admin/login          {password}
 *   POST   /api/admin/logout
 *   GET    /api/admin/session        {admin: bool}
 * Admin (session cookie required, see server/auth.js):
 *   GET    /api/admin/settings       all settings incl. private ones
 *   PUT    /api/settings             {key: value | null(reset)}
 *   POST   /api/products             {name, price_cents, category_id?, description?, inventory?, image_key?, image_data_url?}
 *   PUT    /api/products/reorder     {order: [id, ...]}
 *   PUT    /api/products/:id         (partial)
 *   DELETE /api/products/:id
 *   POST   /api/categories           {name}
 *   PUT    /api/categories/:id       {name}
 *   DELETE /api/categories/:id
 *   GET    /api/alerts               (shipping alert outbox, latest first)
 *   POST   /api/alerts/:id/send      retry emailing a queued/failed alert
 *   GET    /api/admin/feedback       feedback items + status from their GitHub issues
 *   POST   /api/admin/feedback       {title, description?, category?, severity?} -> opens a GitHub issue
 *   POST   /api/admin/feedback/:id/send  retry opening the issue
 *   GET    /api/admin/sales-summary  units + revenue by model, revenue by month
 *   GET    /api/orders               ?status=&q= (latest 200, PII decrypted, with items)
 *   GET    /api/orders/:id           (by id or order_number, with items)
 *   PUT    /api/orders/:id/status    {status, tracking_number?} paid→shipped|cancelled, shipped→delivered
 *
 * Money is integer cents. Tax + shipping are computed server-side from the
 * site settings and shipping address — client totals are never trusted, and
 * an order must reference an unused, succeeded payment for exactly the total.
 * Customer name/street/city/zip and alert bodies are encrypted at rest.
 *
 * TODO(live Stripe): the mock endpoint is the seam. For real charges:
 *  1. client: load Stripe.js, set publishable key (see public/payments.js),
 *  2. server: add POST /api/payments/intent {items, state, ship_method} that
 *     computes the total itself, creates a PaymentIntent with the SECRET key,
 *     and records it in `payments`; confirm with stripe.confirmCardPayment().
 *  3. verify succeeded status via webhook (or retrieve the intent) instead of
 *     the mock ledger row, and add js.stripe.com to the CSP below.
 */
"use strict";

const path = require("path");
const express = require("express");
const helmet = require("helmet");
const { pool, uid } = require("./db");
const pii = require("./crypto");
const { sha256 } = require("./crypto");
const auth = require("./auth");
const settings = require("./settings");
const email = require("./email");
const feedback = require("./feedback");
const { wrap, httpError } = require("./http");
const { EMAIL_RE } = require("./messages");

const app = express();
// Client IP for login rate limiting. Vercel sets a trustworthy
// X-Forwarded-For; behind Caddy on the same host, trust loopback only.
app.set(
  "trust proxy",
  process.env.TRUST_PROXY || (process.env.VERCEL ? true : "loopback"),
);
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
      },
    },
  }),
);
// Photo uploads arrive as data URLs on product routes; everything else is small.
app.use("/api/products", express.json({ limit: "5mb" }));
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));

const requireAdmin = auth.requireAdmin;

/* ---------------- health, favicon, cron ---------------- */
app.get("/api/health", (req, res) => res.json({ ok: true }));
// Browsers still ask for /favicon.ico; the icon is SVG (public/favicon.svg).
app.get("/favicon.ico", (req, res) => res.redirect(301, "/favicon.svg"));

// Daily housekeeping (vercel.json "crons"). Vercel sends
// "Authorization: Bearer $CRON_SECRET"; without the secret configured the
// endpoint is disabled rather than open.
app.get(
  "/api/cron/cleanup",
  wrap(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    const got = String(req.headers.authorization || "");
    const expected = "Bearer " + secret;
    if (!secret || got.length !== expected.length ||
        !require("crypto").timingSafeEqual(Buffer.from(got), Buffer.from(expected)))
      throw httpError(401, "unauthorized");
    const removed = await auth.cleanup();
    console.log("cleanup:", JSON.stringify(removed));
    res.json({ ok: true, removed });
  }),
);

/* ---------------- admin auth ---------------- */
app.post("/api/admin/login", wrap(auth.login));
app.post("/api/admin/logout", wrap(auth.logout));
app.get("/api/admin/session", wrap(auth.session));

/* ---------------- site settings ---------------- */
app.get(
  "/api/settings",
  wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({
      values: await settings.getPublic(),
      fields: settings.fieldMeta(),
      fonts: settings.FONT_STACKS,
    });
  }),
);
app.get(
  "/api/admin/settings",
  requireAdmin,
  wrap(async (req, res) => {
    res.json({
      values: await settings.getAll(),
      fields: settings.fieldMeta(),
      fonts: settings.FONT_STACKS,
    });
  }),
);
app.put(
  "/api/settings",
  requireAdmin,
  wrap(async (req, res) => {
    res.json({ ok: true, values: await settings.update(req.body) });
  }),
);

app.use(require("./catalog"));

/* ---------------- shipping alert outbox (admin) ---------------- */
app.get(
  "/api/alerts",
  requireAdmin,
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT sa.*, o.order_number FROM shipping_alerts sa
     JOIN orders o ON o.id = sa.order_id
     ORDER BY sa.created_at DESC LIMIT 100`,
    );
    res.json(rows.map((r) => ({ ...r, recipient: pii.decrypt(r.recipient), body: pii.decrypt(r.body) })));
  }),
);

/* ---------------- admin feedback -> GitHub issues (#40) ---------------- */
app.get(
  "/api/admin/feedback",
  requireAdmin,
  wrap(async (req, res) => {
    res.json(await feedback.list());
  }),
);

app.post(
  "/api/admin/feedback",
  requireAdmin,
  wrap(async (req, res) => {
    res.status(201).json({ ok: true, item: await feedback.create(req.body || {}) });
  }),
);

app.post(
  "/api/admin/feedback/:id/send",
  requireAdmin,
  wrap(async (req, res) => {
    const item = await feedback.sendIssue(req.params.id);
    if (!item) throw httpError(404, "not found");
    res.json({ ok: Boolean(item.issue_number), item });
  }),
);

app.post(
  "/api/alerts/:id/send",
  requireAdmin,
  wrap(async (req, res) => {
    if (!email.enabled()) throw httpError(409, "email not configured (set RESEND_API_KEY)");
    const r = await email.deliverAlert(req.params.id);
    if (r.status === "missing") throw httpError(404, "not found");
    res.json({ ok: r.status === "sent", ...r });
  }),
);

/* ---------------- mailing list (#79) ---------------- */
app.post(
  "/api/subscribe",
  wrap(async (req, res) => {
    const emailAddr = String((req.body || {}).email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(emailAddr) || emailAddr.length > 200)
      throw httpError(422, "a valid email is required");
    const s = await settings.getAll();
    const { rowCount } = await pool.query(
      `INSERT INTO subscribers (id, email_hash, email) VALUES ($1, $2, $3)
       ON CONFLICT (email_hash) DO NOTHING`,
      [uid("sub"), sha256(emailAddr), pii.encrypt(emailAddr)]);
    if (rowCount) {
      // Interim welcome text; the playbook's version replaces it when it arrives.
      await email.sendDirect({
        to: emailAddr,
        subject: `${s.shop_name} — welcome to the mailing list`,
        text: [
          `Thanks for joining the ${s.shop_name} mailing list.`,
          "",
          "You'll hear about new pens, small batches, and the Kentucky",
          "shows where you can try them in person. No noise — just pens.",
          "",
          `-- ${s.shop_name}`
        ].join("\n")
      });
    }
    res.json({ ok: true });
  }),
);

/* ---------------- contact form (#77) ---------------- */
app.post(
  "/api/contact",
  wrap(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || "").trim().slice(0, 120);
    const emailAddr = String(b.email || "").trim().toLowerCase();
    const message = String(b.message || "").trim().slice(0, 5000);
    if (!name) throw httpError(422, "your name is required");
    if (!EMAIL_RE.test(emailAddr) || emailAddr.length > 200)
      throw httpError(422, "a valid email is required");
    if (!message) throw httpError(422, "a message is required");
    const s = await settings.getAll();
    await pool.query(
      "INSERT INTO contact_messages (id, name, email, message) VALUES ($1, $2, $3, $4)",
      [uid("cm"), pii.encrypt(name), pii.encrypt(emailAddr), pii.encrypt(message)]);
    // A copy goes straight to the shop inbox when email is configured;
    // the stored message is the record either way.
    await email.sendDirect({
      to: s.alert_recipient,
      subject: `Contact form — ${name}`,
      text: `From: ${name} <${emailAddr}>\n\n${message}`
    });
    res.status(201).json({ ok: true });
  }),
);

app.get(
  "/api/admin/contact-messages",
  requireAdmin,
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 200");
    res.json(rows.map((r) => ({
      id: r.id, created_at: r.created_at,
      name: pii.decrypt(r.name), email: pii.decrypt(r.email), message: pii.decrypt(r.message)
    })));
  }),
);

app.use(require("./orders"));

/* ---------------- fallback + errors ---------------- */
app.all("/api/*", (req, res) =>
  res.status(404).json({ ok: false, error: "not found" }),
);
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Expected errors carry a status and a safe message; anything else is a
  // 500 with a generic message so DB/internal details never leak.
  if (err.type === "entity.too.large")
    return res.status(413).json({ ok: false, error: "request too large" });
  if (err.type === "entity.parse.failed")
    return res.status(400).json({ ok: false, error: "invalid JSON" });
  if (err.status && err.status < 500)
    return res.status(err.status).json({ ok: false, error: err.message });
  console.error("api error:", err.message);
  res.status(500).json({ ok: false, error: "internal error" });
});

module.exports = app;
