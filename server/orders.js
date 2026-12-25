/* Quotes, payments, orders and the sales summary. */
"use strict";

const express = require("express");
const { pool, uid } = require("./db");
const auth = require("./auth");
const { wrap, httpError } = require("./http");
const pii = require("./crypto");
const settings = require("./settings");
const email = require("./email");
const {
  taxRate, shipCents, decryptOrder, EMAIL_RE, alertBody, confirmationBody, shippedBody, deliveredBody, queueEmail
} = require("./messages");

const router = express.Router();
const requireAdmin = auth.requireAdmin;

/* ---------------- quote (server totals for display + payment amount) ---------------- */
async function priceItems(db, items, lock) {
  if (!Array.isArray(items) || !items.length) throw httpError(422, "no items");
  if (items.length > 50) throw httpError(422, "too many items");
  let subtotal = 0;
  const lines = [];
  for (const it of items) {
    const qty = parseInt(it.qty, 10);
    if (!qty || qty < 1 || qty > 100) throw httpError(422, "bad qty");
    const { rows } = await db.query(
      "SELECT * FROM products WHERE id = $1" + (lock ? " FOR UPDATE" : ""),
      [String(it.product_id)],
    );
    if (!rows.length) throw httpError(422, "unknown product");
    const p = rows[0];
    if (p.inventory < qty)
      throw httpError(409, "insufficient stock for " + p.name);
    subtotal += p.price_cents * qty;
    lines.push({
      product_id: p.id,
      product_name: p.name,
      qty,
      unit_price_cents: p.price_cents,
    });
  }
  return { subtotal, lines };
}

function totals(s, subtotal, state, method) {
  const rate = taxRate(s, state);
  const tax = Math.round(subtotal * rate);
  const shipping = shipCents(s, method, subtotal);
  return {
    subtotal_cents: subtotal,
    tax_rate: rate,
    tax_cents: tax,
    shipping_cents: shipping,
    total_cents: subtotal + tax + shipping,
  };
}

router.post(
  "/api/orders/quote",
  wrap(async (req, res) => {
    const b = req.body || {};
    const s = await settings.getAll();
    const method = b.ship_method === "express" ? "express" : "standard";
    const { subtotal } = await priceItems(pool, b.items, false);
    res.json({
      ok: true,
      ship_method: method,
      ...totals(s, subtotal, b.state, method),
    });
  }),
);

/* ---------------- mock payments (server-side seam) ---------------- */
function mockDelay() {
  return 1000 + Math.random() * 1000;
}

router.post(
  "/api/payments/mock",
  wrap(async (req, res) => {
    const b = req.body || {};
    const amount_cents = Math.round(Number(b.amount_cents));
    const card = b.card || {};
    if (
      !Number.isFinite(amount_cents) ||
      amount_cents <= 0 ||
      amount_cents > 10000000
    )
      return res
        .status(422)
        .json({
          ok: false,
          code: "invalid_amount",
          message: "Amount must be positive.",
        });
    const digits = String(card.number || "").replace(/\D/g, "");
    if (digits.length < 13)
      return res
        .status(422)
        .json({
          ok: false,
          code: "invalid_card",
          message: "Card number looks wrong.",
        });
    await new Promise((r) => setTimeout(r, mockDelay()));
    // Classic Stripe test pattern: cards ending 0002 are declined.
    // Card data is never stored or logged; only the outcome is recorded.
    if (/0002$/.test(digits))
      return res
        .status(402)
        .json({
          ok: false,
          code: "card_declined",
          message: "Your card was declined. Try a different card.",
        });
    const id = "pi_mock_" + pii.randomToken(12);
    const currency = /^[a-z]{3}$/.test(b.currency || "") ? b.currency : "usd";
    await pool.query(
      "INSERT INTO payments (id, amount_cents, currency, status) VALUES ($1, $2, $3, 'succeeded')",
      [id, amount_cents, currency],
    );
    res.json({ ok: true, id, status: "succeeded", amount_cents, currency });
  }),
);

/* ---------------- orders ---------------- */
async function createOrder(input) {
  const a = input.address || {};
  const addr = {};
  for (const f of ["name", "street", "city", "state", "zip"]) {
    addr[f] = String(a[f] || "")
      .trim()
      .slice(0, 200);
    if (!addr[f]) throw httpError(422, "address." + f + " required");
  }
  addr.state = addr.state.toUpperCase();
  if (!/^[A-Z]{2}$/.test(addr.state))
    throw httpError(422, "address.state must be a 2-letter code");
  const customerEmail = String(input.email || a.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(customerEmail) || customerEmail.length > 200)
    throw httpError(422, "a valid email is required");
  const method = input.ship_method === "express" ? "express" : "standard";
  const paymentId = String(input.payment_id || "");
  if (!paymentId) throw httpError(402, "payment required");
  const s = await settings.getAll();

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { subtotal, lines } = await priceItems(client, input.items, true);
    const t = totals(s, subtotal, addr.state, method);

    // The payment must exist, have succeeded, be unused, and match the total.
    const { rows: pay } = await client.query(
      "SELECT * FROM payments WHERE id = $1 FOR UPDATE",
      [paymentId],
    );
    if (!pay.length || pay[0].status !== "succeeded")
      throw httpError(402, "payment not found");
    if (pay[0].order_id) throw httpError(409, "payment already used");
    if (pay[0].amount_cents !== t.total_cents)
      throw httpError(409, "payment amount does not match order total");

    for (const l of lines) {
      await client.query(
        "UPDATE products SET inventory = inventory - $1 WHERE id = $2",
        [l.qty, l.product_id],
      );
    }
    const id = uid("o");
    const order_number =
      "DP-" +
      pii.randomToken(6).replace(/[-_]/g, "X").toUpperCase().slice(0, 8);
    const { rows: orows } = await client.query(
      `INSERT INTO orders
       (id, order_number, customer_name, street, city, state, zip,
        subtotal_cents, tax_cents, shipping_cents, total_cents,
        ship_method, payment_id, status, customer_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'paid',$14) RETURNING *`,
      [
        id,
        order_number,
        pii.encrypt(addr.name),
        pii.encrypt(addr.street),
        pii.encrypt(addr.city),
        addr.state,
        pii.encrypt(addr.zip),
        t.subtotal_cents,
        t.tax_cents,
        t.shipping_cents,
        t.total_cents,
        method,
        paymentId,
        pii.encrypt(customerEmail),
      ],
    );
    await client.query("UPDATE payments SET order_id = $1 WHERE id = $2", [
      id,
      paymentId,
    ]);
    for (const l of lines) {
      await client.query(
        "INSERT INTO order_items (id, order_id, product_id, product_name, qty, unit_price_cents) VALUES ($1,$2,$3,$4,$5,$6)",
        [
          uid("oi"),
          id,
          l.product_id,
          l.product_name,
          l.qty,
          l.unit_price_cents,
        ],
      );
    }
    // Queue the emails in the same transaction; sent after commit.
    const o = decryptOrder(orows[0]);
    const emailIds = [
      await queueEmail(client, {
        orderId: id, kind: "shipping_alert", recipient: s.alert_recipient,
        subject: `Shipping alert — order ${order_number}`, body: alertBody(o, lines, s)
      }),
      await queueEmail(client, {
        orderId: id, kind: "order_confirmation", recipient: customerEmail,
        subject: `${s.shop_name} — order ${order_number} confirmed`, body: confirmationBody(o, lines, s)
      })
    ];
    await client.query("COMMIT");

    return {
      id,
      order_number,
      status: "paid",
      subtotal_cents: t.subtotal_cents,
      tax_cents: t.tax_cents,
      shipping_cents: t.shipping_cents,
      total_cents: t.total_cents,
      ship_method: method,
      payment_id: paymentId,
      address: addr,
      email: customerEmail,
      items: lines,
      emailIds,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

router.post(
  "/api/orders",
  wrap(async (req, res) => {
    const { emailIds, ...order } = await createOrder(req.body || {});
    // Awaited so the serverless function doesn't freeze mid-send; never
    // throws, and a failure only marks the email for retry.
    for (const eid of emailIds) await email.deliverAlert(eid);
    res.status(201).json({ ok: true, order });
  }),
);

/* ---------------- sales summary (#95) ---------------- */
// Website orders only (channel = website); Etsy and fair sales live in
// the workbook's SKU log. Cancelled orders are excluded throughout.
router.get(
  "/api/admin/sales-summary",
  requireAdmin,
  wrap(async (req, res) => {
    const { rows: byModel } = await pool.query(
      `SELECT oi.product_name, SUM(oi.qty)::int AS units,
              SUM(oi.qty * oi.unit_price_cents)::int AS revenue_cents
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.status <> 'cancelled'
       GROUP BY oi.product_name ORDER BY revenue_cents DESC`);
    const { rows: byMonth } = await pool.query(
      `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
              COUNT(*)::int AS orders, SUM(total_cents)::int AS revenue_cents
       FROM orders WHERE status <> 'cancelled'
       GROUP BY 1 ORDER BY 1 DESC`);
    res.json({ by_model: byModel, by_month: byMonth });
  }),
);

/* ---------------- orders admin (#29) ---------------- */
const ORDER_STATUSES = ["paid", "shipped", "delivered", "cancelled"];
// Allowed fulfillment moves. Cancelling is only for unshipped orders and
// puts the items back in stock.
const TRANSITIONS = { paid: ["shipped", "cancelled"], shipped: ["delivered"], delivered: [], cancelled: [] };

async function attachItems(db, orders) {
  if (!orders.length) return orders;
  const { rows } = await db.query(
    "SELECT order_id, product_id, product_name, qty, unit_price_cents FROM order_items WHERE order_id = ANY($1)",
    [orders.map((o) => o.id)]);
  for (const o of orders) o.items = rows.filter((r) => r.order_id === o.id).map(({ order_id, ...it }) => it);
  return orders;
}

// GET /api/orders?status=paid&q=DP-AB  (newest first, max 200)
router.get(
  "/api/orders",
  requireAdmin,
  wrap(async (req, res) => {
    const status = String(req.query.status || "");
    if (status && !ORDER_STATUSES.includes(status)) throw httpError(422, "unknown status");
    const q = String(req.query.q || "").trim().toUpperCase().slice(0, 20);
    const { rows } = await pool.query(
      `SELECT * FROM orders
       WHERE ($1 = '' OR status = $1) AND ($2 = '' OR order_number LIKE '%' || $2 || '%')
       ORDER BY created_at DESC LIMIT 200`,
      [status, q]);
    res.json(await attachItems(pool, rows.map(decryptOrder)));
  }),
);

router.get(
  "/api/orders/:id",
  requireAdmin,
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM orders WHERE id = $1 OR order_number = $1", [req.params.id]);
    if (!rows.length) throw httpError(404, "not found");
    res.json((await attachItems(pool, [decryptOrder(rows[0])]))[0]);
  }),
);

// PUT /api/orders/:id/status {status, tracking_number?}
router.put(
  "/api/orders/:id/status",
  requireAdmin,
  wrap(async (req, res) => {
    const next = String((req.body || {}).status || "");
    const tracking = String((req.body || {}).tracking_number || "").trim().slice(0, 100) || null;
    if (!ORDER_STATUSES.includes(next)) throw httpError(422, "unknown status");
    const s = await settings.getAll();
    const client = await pool.connect();
    let customerEmailId = null, order;
    try {
      await client.query("BEGIN");
      const { rows } = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [req.params.id]);
      if (!rows.length) throw httpError(404, "not found");
      const cur = rows[0];
      if (!TRANSITIONS[cur.status].includes(next))
        throw httpError(409, `can't change a ${cur.status} order to ${next}`);
      if (next === "cancelled") {
        await client.query(
          `UPDATE products p SET inventory = p.inventory + oi.qty
           FROM order_items oi WHERE oi.order_id = $1 AND oi.product_id = p.id`, [cur.id]);
      }
      const { rows: up } = await client.query(
        `UPDATE orders SET status = $2,
           tracking_number = CASE WHEN $2 = 'shipped' THEN $3 ELSE tracking_number END,
           shipped_at   = CASE WHEN $2 = 'shipped'   THEN NOW() ELSE shipped_at END,
           delivered_at = CASE WHEN $2 = 'delivered' THEN NOW() ELSE delivered_at END,
           cancelled_at = CASE WHEN $2 = 'cancelled' THEN NOW() ELSE cancelled_at END
         WHERE id = $1 RETURNING *`, [cur.id, next, tracking]);
      order = decryptOrder(up[0]);
      if (next === "shipped" && order.customer_email) {
        customerEmailId = await queueEmail(client, {
          orderId: order.id, kind: "order_shipped", recipient: order.customer_email,
          subject: `${s.shop_name} — order ${order.order_number} has shipped`, body: shippedBody(order, s)
        });
      }
      if (next === "delivered" && order.customer_email) {
        customerEmailId = await queueEmail(client, {
          orderId: order.id, kind: "order_delivered", recipient: order.customer_email,
          subject: `${s.shop_name} — how is your new pen?`, body: deliveredBody(order, s)
        });
      }
      await client.query("COMMIT");
    } catch (e) { await client.query("ROLLBACK"); throw e; }
    finally { client.release(); }
    if (customerEmailId) await email.deliverAlert(customerEmailId);
    res.json({ ok: true, order: (await attachItems(pool, [order]))[0] });
  }),
);

module.exports = router;
