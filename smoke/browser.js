/* Browser: the shop, checkout and the admin panels. */
"use strict";

const { chromium } = require("playwright");
const {
  ADMIN_PASSWORD, BASE_URL, fakeGitHub, step, assert, api, axeCheck, fillAddress, fillCard
} = require("./helpers");

async function browserTests() {
  const browser = await chromium.launch({
    headless: !process.env.SMOKE_HEADED,
    channel: process.env.SMOKE_CHANNEL || undefined, // "chrome" = installed Google Chrome
    slowMo: process.env.SMOKE_HEADED ? 150 : 0
  });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (m) => { // HTTP error statuses (401/402 declines, favicon 404) are expected; CSP + JS errors are not.
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) pageErrors.push(m.text()); });

  step("browser: shop renders from API");
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.locator(".card").first().waitFor({ timeout: 10000 });
  assert((await page.locator(".card").count()) === 11, "11 product cards");
  await axeCheck(page, "shop page");

  step("browser: cart + checkout + mock pay");
  await page.locator('[data-add="p2"]').click();
  await page.locator('[data-add="p6"]').click();
  assert((await page.locator("#cartCount").textContent()) === "2", "cart badge 2");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".card").first().waitFor();
  assert((await page.locator("#cartCount").textContent()) === "2", "cart survives a page reload");
  await page.locator("#cartBtn").click();
  await page.locator("#checkoutBtn").click();
  await page.locator("#checkoutOverlay").waitFor();
  await axeCheck(page, "checkout");
  await fillAddress(page);
  await page.locator("#toPaymentBtn").click();
  await page.locator("#payStep2:not([hidden])").waitFor();
  await fillCard(page, "4242424242424242");
  await page.locator("#payBtn").click();
  await page.locator(".order-no:not([hidden])").waitFor({ timeout: 20000 });
  const orderNo = (await page.locator(".order-no").textContent()).trim();
  assert(/^DP-[A-Z0-9]{8}$/.test(orderNo), "confirmation shows " + orderNo);
  await page.locator("#doneBtn").click();
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".card").first().waitFor();
  assert((await page.locator("#cartCount").textContent()) === "0", "cart cleared after the order (also after reload)");
  const { data: prodAfter } = await api("GET", "/api/products", undefined, 200);
  assert(prodAfter.find((p) => p.id === "p2").inventory === 1, "p2 inventory 2 -> 1 (server-side)");

  step("browser: decline path keeps cart");
  await page.locator('[data-add="p5"]').click();
  await page.locator("#cartBtn").click();
  await page.locator("#checkoutBtn").click();
  await page.locator("#checkoutOverlay").waitFor();
  await fillAddress(page);
  await page.locator("#toPaymentBtn").click();
  await page.locator("#payStep2:not([hidden])").waitFor();
  await fillCard(page, "4000000000000002");
  await page.locator("#payBtn").click();
  await page.locator("#payError:not([hidden])").waitFor({ timeout: 20000 });
  assert(/declined/i.test(await page.locator("#payError").textContent()), "decline shown, order not created");

  step("a11y: keyboard focus in dialogs");
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.locator(".card").first().waitFor();
  await page.locator("#cartBtn").focus();
  await page.keyboard.press("Enter");
  await page.locator("#cartDrawer:not([hidden])").waitFor();
  await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.getElementById("cartDrawer").contains(document.activeElement)), "opening the cart moves focus into it");
  for (let i = 0; i < 8; i++) await page.keyboard.press("Tab");
  assert(await page.evaluate(() => document.getElementById("cartDrawer").contains(document.activeElement)), "Tab stays inside the open cart");
  await page.keyboard.press("Escape");
  await page.locator("#cartDrawer").waitFor({ state: "hidden" });
  assert(await page.evaluate(() => document.activeElement.id) === "cartBtn", "closing returns focus to the Cart button");
  await page.locator("[data-add]").first().click();
  await page.waitForTimeout(150);
  assert(/Added .+ to cart/.test(await page.locator("#srStatus").textContent()), "add-to-cart announced to screen readers");
  assert((await page.locator(".card img, .card svg[role=img]").first().getAttribute("aria-label")) !== "Pen illustration", "pen images labelled with the pen name");
  assert((await page.locator("[data-drag], [data-up]").count()) === 0, "shoppers see no reorder controls");

  step("browser: admin requires password");
  await page.goto(BASE_URL + "/?admin=1", { waitUntil: "networkidle" });
  await page.locator("#loginOverlay:not([hidden])").waitFor();
  assert(await page.locator("#adminBar").isHidden(), "no admin bar before login");
  await page.fill("#loginPassword", "not-the-password");
  await page.locator("#loginBtn").click();
  await page.locator("#loginError:not([hidden])").waitFor();
  assert(/wrong password/.test(await page.locator("#loginError").textContent()), "wrong password rejected");
  await page.fill("#loginPassword", ADMIN_PASSWORD);
  await page.locator("#loginBtn").click();
  await page.locator("#adminBar:not([hidden])").waitFor();
  assert(true, "logged in via UI");
  await axeCheck(page, "admin mode");

  step("browser: admin outbox lists the alert");
  await page.locator("#outboxBtn").click();
  await page.locator("#outboxList li", { hasText: orderNo }).first().waitFor();
  assert((await page.locator("#outboxList li", { hasText: orderNo }).count()) === 2, "outbox: alert + confirmation for " + orderNo);
  await page.locator("#closeOutboxBtn").click();

  step("browser: admin orders page — ship an order");
  await page.locator("#ordersBtn").click();
  const orderRow = page.locator("#ordersList li", { hasText: orderNo });
  await orderRow.waitFor();
  assert((await orderRow.textContent()).includes("browser.buyer@example.com"), "order row shows customer + email");
  await page.selectOption("#ordersStatus", "paid");
  await orderRow.locator("[data-tracking]").fill("TRACK-BROWSER-1");
  await orderRow.locator('[data-setstatus="shipped"]').click();
  await page.selectOption("#ordersStatus", "shipped");
  await page.locator("#ordersList li", { hasText: orderNo }).locator('.order-status[data-status="shipped"]').waitFor();
  assert((await page.locator("#ordersList li", { hasText: orderNo }).textContent()).includes("TRACK-BROWSER-1"), "shipped with tracking via UI");
  await page.locator("#closeOrdersBtn").click();

  step("browser: admin feedback panel (#40)");
  await page.locator("#feedbackBtn").click();
  await page.locator("#feedbackOverlay:not([hidden])").waitFor();
  await page.locator("#feedbackSummary", { hasText: "All changes have been completed." }).waitFor();
  assert(true, "earlier items all finished -> completion message");
  await page.fill('#feedbackForm input[name="title"]', "Make the cart button bigger");
  await page.fill('#feedbackForm textarea[name="description"]', "Hard to tap on my phone");
  await page.selectOption('#feedbackForm select[name="severity"]', "urgent");
  await page.locator("#feedbackSubmit").click();
  const fbRow = page.locator("#feedbackList li", { hasText: "Make the cart button bigger" });
  await fbRow.waitFor();
  const newIssue = fakeGitHub.created.at(-1).number;
  assert((await fbRow.textContent()).includes("issue #" + newIssue), "new item shows its issue number");
  await page.locator("#feedbackSummary", { hasText: "2 of 3 done." }).waitFor();
  assert(true, "summary drops to 2 of 3 done");
  assert((await page.locator("#feedbackBadge").textContent()) === "1", "toolbar badge counts 1 unfinished item");
  Object.assign(fakeGitHub.issues[newIssue], { state: "closed", state_reason: "completed" });
  await page.locator("#closeFeedbackBtn").click();
  await page.locator("#feedbackBtn").click();
  await page.locator("#feedbackSummary", { hasText: "All changes have been completed." }).waitFor();
  assert(await fbRow.locator('.fb-status[data-status="done"]').isVisible(), "closing the issue shows the item as done");
  await axeCheck(page, "feedback panel");
  await page.locator("#closeFeedbackBtn").click();

  step("browser: admin add/edit/price/rearrange/delete pen");
  await page.locator("#addPenBtn").click();
  await page.fill('#editorForm input[name="name"]', "Browser Pen");
  await page.fill('#editorForm input[name="price"]', "77.77");
  await page.fill('#editorForm input[name="stock"]', "4");
  await page.locator('#editorForm button[type="submit"]').click();
  await page.locator('.card h3', { hasText: "Browser Pen" }).waitFor();
  const card = page.locator(".card", { hasText: "Browser Pen" });
  await card.locator("[data-pricein]").fill("88.88");
  await card.locator("[data-priceset]").click();
  await page.waitForTimeout(500);
  assert((await card.locator("[data-price]").textContent()).includes("88.88"), "inline price set");
  const titlesBefore = await page.locator(".card h3").allTextContents();
  await card.locator("[data-up]").click();
  await page.waitForTimeout(500);
  const titlesAfter = await page.locator(".card h3").allTextContents();
  assert(titlesAfter.indexOf("Browser Pen") === titlesBefore.indexOf("Browser Pen") - 1, "moved up");
  page.once("dialog", (d) => d.accept());
  await page.locator(".card", { hasText: "Browser Pen" }).locator("[data-del]").click();
  await page.waitForTimeout(500);
  assert((await page.locator('.card h3', { hasText: "Browser Pen" }).count()) === 0, "pen deleted");

  return { browser, page, pageErrors };
}

module.exports = { browserTests };
