/* API: emails, order admin, sales, housekeeping and feedback. */
"use strict";

const { Client } = require("pg");
const {
  BASE_URL, fakeResend, fakeGitHub, step, assert, api, testDbUrl
} = require("./helpers");

async function orderTests({ order, buyer, buyerEmail, pid }) {
  let r;
  step("api: order lookup + shipping alert outbox");
  r = await api("GET", "/api/orders/" + order.order_number, undefined, 200);
  assert(r.data.items.length === 2, "order has 2 line items");
  assert(r.data.customer_name === "Api Buyer" && r.data.zip === "98501", "admin read decrypts PII");
  assert(r.data.customer_email === buyerEmail, "admin read decrypts customer email");
  r = await api("GET", "/api/alerts", undefined, 200);
  const shopAlert = r.data.find((a) => a.kind === "shipping_alert");
  const custMail = r.data.find((a) => a.kind === "order_confirmation");
  assert(r.data.length === 2 && shopAlert && custMail && r.data.every((a) => a.order_id === order.id),
    "2 emails queued for the order: shipping alert + customer confirmation");
  assert(/Shipping alert/.test(shopAlert.subject) && shopAlert.body.includes("Api Buyer") && shopAlert.body.includes(buyerEmail),
    "shipping alert decrypted for admin, includes customer email");
  assert(custMail.recipient === buyerEmail, "confirmation addressed to the customer (decrypted for admin)");

  step("email: shipping alert + confirmation sent through Resend");
  assert(fakeResend.emails.length === 2 && fakeResend.emails.every((m) => !m.failed), "2 emails sent for the order");
  const sentMail = fakeResend.emails.find((m) => m.headers["idempotency-key"] === "shipping-alert-" + shopAlert.id);
  const sentConf = fakeResend.emails.find((m) => m.headers["idempotency-key"] === "shipping-alert-" + custMail.id);
  assert(sentMail && sentConf, "each email sent with its own idempotency key");
  assert(sentMail.headers.authorization === "Bearer re_smoke_key", "API key sent as bearer token");
  assert(sentMail.body.subject.includes(order.order_number) && sentMail.body.to[0] === shopAlert.recipient,
    "alert: subject has order number, sent to the shop's alert recipient");
  assert(sentMail.body.text.includes("Api Buyer") && sentMail.body.text.includes("1 Test Ln"), "alert body has the ship-to address");
  assert(sentConf.body.to[0] === buyerEmail && sentConf.body.subject.includes("confirmed") &&
    sentConf.body.text.includes(order.order_number) && sentConf.body.text.includes("$414.29"),
    "confirmation sent to the customer with order number + total");
  assert(shopAlert.status === "sent" && shopAlert.provider_id && shopAlert.sent_at, "alert marked sent with provider id");

  step("email: provider outage doesn't block the order; retry from Outbox");
  fakeResend.failNext = true;
  const smallItems = [{ product_id: "p6", qty: 1 }];
  r = await api("POST", "/api/orders/quote", { items: smallItems, state: "WA" }, 200);
  const pay2 = (await api("POST", "/api/payments/mock", { amount_cents: r.data.total_cents, card: { number: "4242424242424242" } }, 200)).data.id;
  r = await api("POST", "/api/orders", { items: smallItems, address: buyer, email: buyerEmail, payment_id: pay2 }, 201);
  const order2 = r.data.order;
  assert(true, "order " + order2.order_number + " created during email outage");
  r = await api("GET", "/api/alerts", undefined, 200);
  const failedAlert = r.data.find((a) => a.order_id === order2.id && a.kind === "shipping_alert");
  assert(failedAlert.status === "failed" && /500/.test(failedAlert.last_error) && failedAlert.attempts === 1, "alert marked failed with error");
  await api("POST", "/api/alerts/" + failedAlert.id + "/send", {}, 401, { anon: true });
  r = await api("POST", "/api/alerts/" + failedAlert.id + "/send", {}, 200);
  assert(r.data.ok && r.data.status === "sent", "admin retry sends it");
  assert(fakeResend.emails.at(-1).headers["idempotency-key"] === "shipping-alert-" + failedAlert.id, "retry reuses the idempotency key");
  r = await api("GET", "/api/alerts", undefined, 200);
  assert(r.data.find((a) => a.id === failedAlert.id).attempts === 2, "attempts = 2");

  step("orders admin: list, filter, ship, deliver, cancel + restock");
  await api("GET", "/api/orders", undefined, 401, { anon: true });
  await api("PUT", "/api/orders/" + order.id + "/status", { status: "shipped" }, 401, { anon: true });
  r = await api("GET", "/api/orders?status=paid", undefined, 200);
  assert(r.data.length === 2 && r.data.every((o) => o.status === "paid"), "2 paid orders to ship");
  assert(r.data.find((o) => o.id === order.id).items.length === 2, "orders list includes line items");
  r = await api("GET", "/api/orders?q=" + order.order_number.slice(3, 7).toLowerCase(), undefined, 200);
  assert(r.data.some((o) => o.id === order.id), "search by partial order number");
  await api("GET", "/api/orders?status=bogus", undefined, 422);
  const mailsBefore = fakeResend.emails.length;
  r = await api("PUT", "/api/orders/" + order.id + "/status", { status: "shipped", tracking_number: "1Z999AA10123456784" }, 200);
  assert(r.data.order.status === "shipped" && r.data.order.tracking_number === "1Z999AA10123456784" && r.data.order.shipped_at,
    "marked shipped with tracking number");
  const shippedMail = fakeResend.emails[mailsBefore];
  assert(fakeResend.emails.length === mailsBefore + 1 && shippedMail.body.to[0] === buyerEmail &&
    shippedMail.body.text.includes("1Z999AA10123456784"), "shipped email sent to the customer with tracking");
  await api("PUT", "/api/orders/" + order.id + "/status", { status: "cancelled" }, 409);
  assert(true, "can't cancel a shipped order (409)");
  r = await api("PUT", "/api/orders/" + order.id + "/status", { status: "delivered" }, 200);
  assert(r.data.order.status === "delivered" && r.data.order.delivered_at, "marked delivered");
  const deliveredMail = fakeResend.emails[mailsBefore + 1];
  assert(fakeResend.emails.length === mailsBefore + 2 && deliveredMail.body.to[0] === buyerEmail &&
    /contact form/.test(deliveredMail.body.text), "delivered email asks the customer for feedback");
  const p6Before = (await api("GET", "/api/products", undefined, 200)).data.find((p) => p.id === "p6").inventory;
  r = await api("PUT", "/api/orders/" + order2.id + "/status", { status: "cancelled" }, 200);
  const p6After = (await api("GET", "/api/products", undefined, 200)).data.find((p) => p.id === "p6").inventory;
  assert(r.data.order.status === "cancelled" && p6After === p6Before + 1, "cancel puts items back in stock");

  step("admin: sales summary by model and month (#95)");
  await api("GET", "/api/admin/sales-summary", undefined, 401, { anon: true });
  r = await api("GET", "/api/admin/sales-summary", undefined, 200);
  const topModel = r.data.by_model.find((m) => m.units === 2);
  assert(topModel && topModel.revenue_cents > 0, "by-model totals present (cancelled order excluded)");
  assert(r.data.by_month.length === 1 && r.data.by_month[0].orders === 1 &&
    r.data.by_month[0].revenue_cents === order.total_cents, "by-month totals match the one live order");

  step("housekeeping: favicon + daily cleanup job");
  let fr = await fetch(BASE_URL + "/favicon.svg");
  assert(fr.status === 200 && /svg/.test(fr.headers.get("content-type")), "favicon.svg served");
  fr = await fetch(BASE_URL + "/favicon.ico", { redirect: "manual" });
  assert(fr.status === 301 && fr.headers.get("location") === "/favicon.svg", "/favicon.ico redirects to the SVG");
  const hk = new Client({ connectionString: testDbUrl() });
  await hk.connect();
  await hk.query("INSERT INTO admin_sessions (token_hash, expires_at) VALUES ('expired-test', NOW() - INTERVAL '1 hour')");
  await hk.query("INSERT INTO login_failures (ip_hash, created_at) VALUES ('old-test', NOW() - INTERVAL '2 days')");
  await api("GET", "/api/cron/cleanup", undefined, 401, { anon: true });
  await api("GET", "/api/cron/cleanup", undefined, 401, { anon: true, headers: { Authorization: "Bearer wrong" } });
  r = await api("GET", "/api/cron/cleanup", undefined, 200, { anon: true, headers: { Authorization: "Bearer cron-smoke-secret" } });
  assert(r.data.removed.sessions >= 1 && r.data.removed.login_failures >= 1, "cron removes expired sessions + old login failures");
  const { rows: left } = await hk.query(
    "SELECT (SELECT COUNT(*)::int FROM admin_sessions WHERE token_hash = 'expired-test') + (SELECT COUNT(*)::int FROM login_failures WHERE ip_hash = 'old-test') AS n");
  assert(left[0].n === 0, "rows actually deleted");
  r = await api("GET", "/api/admin/session", undefined, 200);
  assert(r.data.admin === true, "live admin session untouched");
  await hk.end();

  step("admin feedback: creates a GitHub issue, mirrors its status (#40)");
  await api("GET", "/api/admin/feedback", undefined, 401, { anon: true });
  await api("POST", "/api/admin/feedback", { title: "x" }, 401, { anon: true });
  await api("POST", "/api/admin/feedback", { title: "  " }, 422);
  r = await api("POST", "/api/admin/feedback",
    { title: "Pencil photo is blurry", description: "On the Pencils tab", category: "content", severity: "high" }, 201);
  const fb1 = r.data.item;
  const sent = fakeGitHub.created[0];
  assert(fb1.issue_number === 101 && /issues\/101$/.test(fb1.issue_url), "issue #101 created and linked");
  assert(sent.headers.authorization === "Bearer gh_smoke_token" && sent.url === "/repos/test/shop/issues", "sent to FEEDBACK_REPO with the token");
  assert(sent.data.title === "Pencil photo is blurry" && sent.data.body.includes(fb1.id) && sent.data.body.includes("On the Pencils tab"),
    "issue title and body carry the feedback, tied back by item id");
  assert(["admin-feedback", "severity:high", "content"].every((l) => sent.data.labels.includes(l)), "labels: admin-feedback, severity, category");
  r = await api("GET", "/api/admin/feedback", undefined, 200);
  assert(r.data.items[0].status === "open" && r.data.summary.total === 1 && r.data.summary.finished === 0 && !r.data.summary.all_complete,
    "new item is open, 0 of 1 done");
  const issue = fakeGitHub.issues[101];
  issue.labels.push({ name: "in progress" });
  assert((await api("GET", "/api/admin/feedback", undefined, 200)).data.items[0].status === "in_progress", "label 'in progress' -> in progress");
  issue.labels.push({ name: "blocked" });
  assert((await api("GET", "/api/admin/feedback", undefined, 200)).data.items[0].status === "blocked", "label 'blocked' -> blocked");
  issue.sub_issues_summary = { total: 3, completed: 1, percent_completed: 33 };
  r = await api("GET", "/api/admin/feedback", undefined, 200);
  assert(r.data.items[0].sub_total === 3 && r.data.items[0].sub_done === 1, "sub-issue progress 1 of 3");

  fakeGitHub.failNext = true;
  r = await api("POST", "/api/admin/feedback", { title: "Add a gift-wrap option", category: "idea" }, 201);
  const fb2 = r.data.item;
  assert(!fb2.issue_number && /502/.test(fb2.last_error), "GitHub outage: item saved, error recorded, no issue yet");
  r = await api("POST", "/api/admin/feedback/" + fb2.id + "/send", {}, 200);
  assert(r.data.ok && r.data.item.issue_number === 102, "send now retries and links issue #102");

  Object.assign(issue, { state: "closed", state_reason: "completed" });
  Object.assign(fakeGitHub.issues[102], { state: "closed", state_reason: "not_planned" });
  r = await api("GET", "/api/admin/feedback", undefined, 200);
  const byId = Object.fromEntries(r.data.items.map((x) => [x.id, x]));
  assert(byId[fb1.id].status === "done" && byId[fb2.id].status === "resolved", "closed completed -> done; closed not planned -> resolved");
  assert(r.data.summary.all_complete && r.data.summary.finished === 2, "all items finished -> all_complete");

  step("api: delete test product");
  await api("DELETE", "/api/products/" + pid, undefined, 200);
  r = await api("GET", "/api/products", undefined, 200);
  assert(r.data.length === 11, "back to 11 products");
}

module.exports = { orderTests };
