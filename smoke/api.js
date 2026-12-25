/* API: catalog, settings, payments and placing an order. */
"use strict";

const { Client } = require("pg");
const {
  ADMIN_PASSWORD, BASE_URL, fakeResend, step, assert, api, adminSession, lastCookie, testDbUrl
} = require("./helpers");

/* ================= API tests ================= */
async function apiTests() {
  step("api: health + seed");
  let r = await api("GET", "/api/health", undefined, 200);
  assert(r.data.ok === true, "health ok");
  r = await api("GET", "/api/products", undefined, 200);
  assert(r.data.length === 11, `11 seeded products (got ${r.data.length})`);
  const p1 = r.data.find((p) => p.id === "p1");
  assert(p1.name === "Magnetic Vertex (Gold)" && p1.price_cents === 15500, "p1 seed correct");
  r = await api("GET", "/api/categories", undefined, 200);
  assert(r.data.length === 3, "3 seeded categories");

  step("security: admin endpoints require login");
  const anon = { anon: true };
  await api("POST", "/api/products", { name: "x", price_cents: 1 }, 401, anon);
  await api("PUT", "/api/products/p1", { price_cents: 1 }, 401, anon);
  await api("DELETE", "/api/products/p1", undefined, 401, anon);
  await api("PUT", "/api/products/reorder", { order: [] }, 401, anon);
  await api("POST", "/api/categories", { name: "x" }, 401, anon);
  await api("DELETE", "/api/categories/c1", undefined, 401, anon);
  await api("PUT", "/api/settings", { shop_name: "pwned" }, 401, anon);
  await api("GET", "/api/orders", undefined, 401, anon);
  await api("GET", "/api/orders/anything", undefined, 401, anon);
  await api("GET", "/api/alerts", undefined, 401, anon);
  await api("GET", "/api/admin/settings", undefined, 401, anon);
  assert(true, "all admin routes -> 401 without a session");
  await api("POST", "/api/admin/login", { password: "wrong" }, 401, anon);
  assert(true, "wrong password -> 401");
  r = await api("GET", "/api/admin/session", undefined, 200);
  assert(r.data.admin === false, "no session yet");
  r = await fetch(BASE_URL + "/api/health");
  assert(/default-src 'self'/.test(r.headers.get("content-security-policy") || ""), "CSP header set");
  r = await api("POST", "/api/admin/login", { password: ADMIN_PASSWORD }, 200);
  assert(adminSession().startsWith("dp_admin=") && /HttpOnly/i.test(lastCookie()) && /SameSite=Strict/i.test(lastCookie()),
    "logged in, HttpOnly SameSite=Strict session cookie set");
  r = await api("GET", "/api/admin/session", undefined, 200);
  assert(r.data.admin === true, "session recognized");
  await api("POST", "/api/categories", { name: "x" }, 403, { headers: { Origin: "https://evil.example" } });
  assert(true, "cross-origin admin write -> 403");

  step("security: image uploads are validated");
  await api("POST", "/api/products", { name: "x", price_cents: 1, image_data_url: '" onerror="alert(1)' }, 422);
  await api("POST", "/api/products", { name: "x", price_cents: 1, image_data_url: "data:image/svg+xml;base64,PHN2Zy8+" }, 422);
  await api("POST", "/api/products", { name: "x", price_cents: 1, image_key: "<script>" }, 422);
  assert(true, "attribute-injection, SVG and unknown icon rejected (422)");

  step("settings: public/private split, validation, update");
  r = await api("GET", "/api/settings", undefined, 200, anon);
  assert(r.data.values.shop_name === "Bluegrass Artisans LLC", "default shop name");
  assert(!("alert_recipient" in r.data.values), "private alert_recipient not public");
  await api("PUT", "/api/settings", { color_accent: "red; background:url(x)" }, 422);
  await api("PUT", "/api/settings", { nope: 1 }, 422);
  assert(true, "bad color + unknown key rejected");
  r = await api("PUT", "/api/settings", { tagline: "Smoke tagline", ship_standard_cents: 795 }, 200);
  assert(r.data.values.tagline === "Smoke tagline", "tagline updated");
  r = await api("GET", "/api/admin/settings", undefined, 200);
  assert(r.data.values.alert_recipient && r.data.values.ship_standard_cents === 795, "admin sees private + updated values");
  await api("PUT", "/api/settings", { tagline: null, ship_standard_cents: null }, 200);
  r = await api("GET", "/api/settings", undefined, 200, anon);
  assert(r.data.values.ship_standard_cents === 695, "null resets to default");

  step("api: mailing-list sign-up dedupes and welcomes once");
  await api("POST", "/api/subscribe", { email: "not-an-email" }, 422, anon);
  await api("POST", "/api/subscribe", { email: "List.Fan@Example.com" }, 200, anon);
  await api("POST", "/api/subscribe", { email: "list.fan@example.com" }, 200, anon);
  assert(fakeResend.emails.length === 1 && fakeResend.emails[0].body.to[0] === "list.fan@example.com",
    "one welcome email, to the normalized address");
  fakeResend.emails.length = 0; // the contact step counts its own email from zero

  step("api: contact form stores the message, validates input");
  let c = await api("POST", "/api/contact", { name: "Smoke Tester", email: "smoke@example.com", message: "Do you make left-handed nibs?" }, 201, anon);
  assert(c.data.ok === true, "contact accepted");
  await api("POST", "/api/contact", { name: "x", email: "not-an-email", message: "hi" }, 422, anon);
  await api("POST", "/api/contact", { name: "x", email: "a@b.co", message: "" }, 422, anon);
  await api("GET", "/api/admin/contact-messages", undefined, 401, anon);
  assert(fakeResend.emails.length === 1 && fakeResend.emails[0].body.to[0] === "orders@dimitris-pens.local",
    "contact copy emailed to the shop inbox");
  fakeResend.emails.length = 0; // later steps count order emails from zero

  step("api: product CRUD");
  r = await api("POST", "/api/products", {
    name: "API Test Pen", price_cents: 9999, category_id: "c1",
    description: "created by smoke test", inventory: 3, image_key: "roller"
  }, 201);
  const pid = r.data.id;
  assert(r.data.name === "API Test Pen", "product created: " + pid);
  r = await api("PUT", "/api/products/" + pid, { price_cents: 10999 }, 200);
  assert(r.data.price_cents === 10999, "price updated to 10999");
  r = await api("PUT", "/api/products/" + pid, { price_cents: -5 }, 422);
  assert(true, "negative price rejected (422)");

  step("api: product reorder");
  r = await api("GET", "/api/products", undefined, 200);
  const ids = r.data.map((p) => p.id);
  const rev = ids.slice().reverse();
  await api("PUT", "/api/products/reorder", { order: rev }, 200);
  r = await api("GET", "/api/products", undefined, 200);
  assert(r.data[0].id === rev[0], "reorder applied");
  await api("PUT", "/api/products/reorder", { order: [ids[0], ids[0]] }, 422);
  await api("PUT", "/api/products/reorder", { order: [1, 2] }, 422);
  assert(true, "duplicate or non-string ids rejected (422)");
  await api("PUT", "/api/products/reorder", { order: [ids[2], "no-such-pen", ids[0]] }, 200);
  r = await api("GET", "/api/products", undefined, 200);
  const partial = r.data.map((p) => p.id);
  assert(partial[0] === ids[2] && partial[1] === ids[0] && partial.length === ids.length &&
    new Set(r.data.map((p) => p.sort_order)).size === ids.length,
    "partial list: listed pens first, the rest kept after with unique positions");
  const shuffles = Array.from({ length: 12 }, (_, i) => ids.slice(i % ids.length).concat(ids.slice(0, i % ids.length)).reverse());
  const burst = await Promise.all(shuffles.map((order) => api("PUT", "/api/products/reorder", { order })));
  r = await api("GET", "/api/products", undefined, 200);
  assert(burst.every((b) => b.status === 200) && new Set(r.data.map((p) => p.sort_order)).size === ids.length,
    "12 saves at once all succeed: " + burst.map((b) => b.status).join(","));
  await api("PUT", "/api/products/reorder", { order: ids }, 200); // restore

  step("api: category CRUD + duplicate guard");
  r = await api("POST", "/api/categories", { name: "SmokeCat" }, 201);
  const cid = r.data.id;
  assert(true, "category created: " + cid);
  await api("POST", "/api/categories", { name: "SmokeCat" }, 409);
  assert(true, "duplicate category -> 409");
  await api("PUT", "/api/categories/" + cid, { name: "SmokeCat2" }, 200);
  r = await api("GET", "/api/categories", undefined, 200);
  assert(r.data.some((c) => c.name === "SmokeCat2"), "category renamed");
  await api("DELETE", "/api/categories/" + cid, undefined, 200);
  r = await api("GET", "/api/categories", undefined, 200);
  assert(!r.data.some((c) => c.name === "SmokeCat2"), "category deleted");

  step("api: mock payment success + decline");
  r = await api("POST", "/api/payments/mock",
    { amount_cents: 1000, card: { number: "4242424242424242" } }, 200);
  assert(r.data.ok && r.data.id.startsWith("pi_mock_"), "mock payment succeeded: " + r.data.id);
  r = await api("POST", "/api/payments/mock",
    { amount_cents: 1000, card: { number: "4000000000000002" } }, 402);
  assert(r.data.code === "card_declined", "0002 card declined");

  step("api: order creates, decrements inventory, server-side totals");
  // p1 x2 @15500 + p4 x1 @7900 = 38900 subtotal; WA tax 6.5% = 2529 (rounded);
  // subtotal >= $75 -> FREE standard shipping; total = 41429
  const orderItems = [{ product_id: "p1", qty: 2 }, { product_id: "p4", qty: 1 }];
  r = await api("POST", "/api/orders/quote", { items: orderItems, state: "WA", ship_method: "standard" }, 200);
  assert(r.data.total_cents === 41429, "quote total 41429");
  const buyer = { name: "Api Buyer", street: "1 Test Ln", city: "Olympia", state: "WA", zip: "98501" };
  const buyerEmail = "api.buyer@example.com";
  await api("POST", "/api/orders", { items: orderItems, address: buyer, email: "not-an-email", payment_id: "pi_mock_forged" }, 422);
  assert(true, "invalid customer email -> 422");
  await api("POST", "/api/orders", { items: orderItems, address: buyer, email: buyerEmail, payment_id: "pi_mock_forged" }, 402);
  assert(true, "forged payment id -> 402");
  r = await api("POST", "/api/payments/mock", { amount_cents: 100, card: { number: "4242424242424242" } }, 200);
  await api("POST", "/api/orders", { items: orderItems, address: buyer, email: buyerEmail, payment_id: r.data.id }, 409);
  assert(true, "underpaid order -> 409");
  r = await api("POST", "/api/payments/mock",
    { amount_cents: 41429, card: { number: "4242424242424242" } }, 200);
  const payId = r.data.id;
  r = await api("POST", "/api/orders", {
    items: orderItems, address: buyer, email: buyerEmail, ship_method: "standard", payment_id: payId
  }, 201);
  const order = r.data.order;
  assert(/^DP-[A-Z0-9]{8}$/.test(order.order_number), "order number: " + order.order_number);
  assert(order.subtotal_cents === 38900, "subtotal 38900");
  assert(order.tax_cents === 2529, "WA tax 2529 (server-computed)");
  assert(order.shipping_cents === 0, "free shipping over $75 (server-computed)");
  assert(order.total_cents === 41429, "total 41429");
  assert(order.payment_id === payId, "payment id recorded");
  r = await api("GET", "/api/products", undefined, 200);
  assert(r.data.find((p) => p.id === "p1").inventory === 2, "p1 inventory 4 -> 2");
  assert(r.data.find((p) => p.id === "p4").inventory === 8, "p4 inventory 9 -> 8");
  await api("POST", "/api/orders", { items: [{ product_id: "p6", qty: 1 }], address: buyer, email: buyerEmail, payment_id: payId }, 409);
  assert(true, "payment reuse -> 409");

  step("security: customer PII encrypted at rest");
  const db = new Client({ connectionString: testDbUrl() });
  await db.connect();
  const { rows: raw } = await db.query("SELECT * FROM orders WHERE id = $1", [order.id]);
  for (const c of ["customer_name", "street", "city", "zip"])
    assert(raw[0][c].startsWith("enc:v1:") && !raw[0][c].includes(buyer[c === "customer_name" ? "name" : c]), c + " stored encrypted");
  const { rows: rawAlert } = await db.query("SELECT body FROM shipping_alerts WHERE order_id = $1", [order.id]);
  assert(rawAlert.every((a) => a.body.startsWith("enc:v1:") && !a.body.includes("Api Buyer")), "email bodies stored encrypted");
  assert(raw[0].customer_email.startsWith("enc:v1:") && !raw[0].customer_email.includes("example.com"), "customer_email stored encrypted");
  const { rows: rawRcpt } = await db.query("SELECT recipient FROM shipping_alerts WHERE order_id = $1", [order.id]);
  assert(rawRcpt.every((a) => a.recipient.startsWith("enc:v1:")), "email recipients stored encrypted");
  const { rows: tokens } = await db.query("SELECT token_hash FROM admin_sessions");
  assert(tokens.every((t) => !adminSession().includes(t.token_hash)), "session token stored hashed only");
  await db.end();

  step("api: insufficient stock -> 409, no partial decrement");
  r = await api("POST", "/api/orders", {
    items: [{ product_id: "p3", qty: 5 }], // p3 has 1
    address: { name: "X", street: "Y", city: "Z", state: "OR", zip: "97000" }, email: "x@example.com",
    ship_method: "standard", payment_id: "pi_mock_x"
  }, 409);
  assert(/insufficient stock/.test(r.data.error), "409 with stock message");
  r = await api("GET", "/api/products", undefined, 200);
  assert(r.data.find((p) => p.id === "p3").inventory === 1, "p3 inventory untouched");

  return { order, buyer, buyerEmail, pid };
}

module.exports = { apiTests };
