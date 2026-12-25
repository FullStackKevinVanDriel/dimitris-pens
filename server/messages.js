/* Prices, photo checks, row shapes and the text of every email. */
"use strict";

const { uid } = require("./db");
const pii = require("./crypto");
const { httpError } = require("./http");

/* ---------------- pricing (server-side, cents, from settings) ---------------- */
function taxRate(s, state) {
  const r = s.tax_rates[String(state || "").toUpperCase()];
  return r === undefined ? s.default_tax : r;
}
function shipCents(s, method, subtotalCents) {
  if (method === "express") return s.ship_express_cents;
  return s.free_ship_at_cents > 0 && subtotalCents >= s.free_ship_at_cents
    ? 0
    : s.ship_standard_cents;
}
const cents = (n) => "$" + (n / 100).toFixed(2);

/* ---------------- helpers ---------------- */
// Photos: raster images only, base64 data URLs (no SVG — it can carry script).
const IMAGE_DATA_URL =
  /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
const IMAGE_KEYS = [
  "classic",
  "forest",
  "midnight",
  "roller",
  "brassrb",
  "pencil",
];

function checkImage(b) {
  if (b.image_data_url && !IMAGE_DATA_URL.test(b.image_data_url))
    throw httpError(422, "image must be a PNG, JPEG, WebP or GIF");
  if (b.image_key && !IMAGE_KEYS.includes(b.image_key))
    throw httpError(422, "unknown image_key");
}

function productRow(p) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    price_cents: p.price_cents,
    category_id: p.category_id,
    category_name: p.category_name || "Uncategorized",
    image_data_url: p.image_data_url,
    image_key: p.image_key,
    inventory: p.inventory,
    sort_order: p.sort_order,
  };
}
const PRODUCT_SELECT = `SELECT p.*, c.name AS category_name FROM products p
                        LEFT JOIN categories c ON c.id = p.category_id`;

function decryptOrder(o) {
  for (const c of ["customer_name", "street", "city", "zip", "customer_email"])
    o[c] = pii.decrypt(o[c]);
  return o;
}

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>".]+(\.[^\s@<>".]+)+$/;
const shipTo = (o) => [`  ${o.customer_name}`, `  ${o.street}`, `  ${o.city}, ${o.state} ${o.zip}`];
const itemLines = (items) => items.map((it) =>
  `  ${it.qty}x ${it.product_name} @ ${cents(it.unit_price_cents)} = ${cents(it.qty * it.unit_price_cents)}`);

function alertBody(o, items, s) {
  return [
    `New paid order ${o.order_number} (${new Date(o.created_at).toISOString()})`,
    "",
    "Items:",
    ...items.map(
      (it) =>
        `  ${it.qty}x ${it.product_name} @ ${cents(it.unit_price_cents)} = ${cents(it.qty * it.unit_price_cents)}`,
    ),
    "",
    `Subtotal:        ${cents(o.subtotal_cents)}`,
    `Tax (est):       ${cents(o.tax_cents)}`,
    `Shipping (${o.ship_method}): ${o.shipping_cents === 0 ? "FREE" : cents(o.shipping_cents)}`,
    `Total charged:   ${cents(o.total_cents)}`,
    "",
    "Ship to:",
    ...shipTo(o),
    `  ${o.customer_email || "(no email)"}`,
    "",
    `Payment: ${o.payment_id || "n/a"} (mock/test mode)`,
    "",
    "-- " + (s && s.shop_name ? s.shop_name : "Bluegrass Artisans LLC"),
  ].join("\n");
}

// Customer-facing emails (#30). Plain text, shop name + message from settings.
function confirmationBody(o, items, s) {
  return [
    `Thank you for your order, ${o.customer_name}.`, "",
    s.confirm_body, "",
    `Order ${o.order_number}`, "",
    ...itemLines(items), "",
    `Subtotal:  ${cents(o.subtotal_cents)}`,
    `Tax:       ${cents(o.tax_cents)}`,
    `Shipping:  ${o.shipping_cents === 0 ? "FREE" : cents(o.shipping_cents)} (${o.ship_method})`,
    `Total:     ${cents(o.total_cents)}`, "",
    "Shipping to:", ...shipTo(o), "",
    `-- ${s.shop_name}`
  ].join("\n");
}

function shippedBody(o, s) {
  return [
    `Good news, ${o.customer_name}: order ${o.order_number} is on its way.`, "",
    o.tracking_number ? `Tracking number: ${o.tracking_number}` : "Tracking: not provided.", "",
    "Shipping to:", ...shipTo(o), "",
    `-- ${s.shop_name}`
  ].join("\n");
}

function deliveredBody(o, s) {
  return [
    `Hello ${o.customer_name}, your order ${o.order_number} is marked as delivered.`, "",
    "How does it write? Reply to the shop with what you like, or anything that is not right,",
    "through the contact form at the bottom of the shop page.", "",
    `-- ${s.shop_name}`
  ].join("\n");
}

// Every email goes through the outbox table (shipping_alerts, `kind` says
// which): queued inside the order transaction so it can't be lost, then
// sent through Resend after commit (server/email.js). Recipient and body
// can contain customer PII, so both are encrypted at rest. Admin Outbox
// shows status + retry.
async function queueEmail(client, { orderId, kind, recipient, subject, body }) {
  const id = uid("sa");
  await client.query(
    `INSERT INTO shipping_alerts (id, order_id, kind, recipient, subject, body, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'queued')`,
    [id, orderId, kind, pii.encrypt(recipient), subject, pii.encrypt(body)]);
  return id;
}

module.exports = {
  taxRate, shipCents, checkImage, productRow, PRODUCT_SELECT, decryptOrder, EMAIL_RE,
  alertBody, confirmationBody, shippedBody, deliveredBody, queueEmail
};
