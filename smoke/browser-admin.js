/* Browser: arranging pens, categories, settings and phones. */
"use strict";

const { Client } = require("pg");
const {
  ADMIN_PASSWORD, BASE_URL, step, assert, api, testDbUrl, axeCheck
} = require("./helpers");

async function adminTests({ browser, page, pageErrors }) {
  step("browser: admin drags pens to reorder them (#60)");
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1400, height: 2400 }); // every card on screen
  await page.evaluate(() => window.scrollTo(0, 0)); // a taller home page leaves the grid scrolled off
  const names = () => page.locator("#productGrid .card h3").allTextContents();
  const dragPen = async (from, to, status = 200) => {
    const h = await page.locator(".card", { has: page.locator("h3", { hasText: from }) }).locator("[data-drag]").boundingBox();
    const t = await page.locator(".card", { has: page.locator("h3", { hasText: to }) }).boundingBox();
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/products/reorder"));
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
    await page.mouse.up();
    assert((await saved).status() === status, "drag of " + from + " answered " + status);
    await page.waitForTimeout(300);
  };
  const start0 = await names();
  const body = await page.locator(".card", { has: page.locator("h3", { hasText: start0[2] }) }).locator(".card-img").boundingBox();
  const head = await page.locator(".card", { has: page.locator("h3", { hasText: start0[0] }) }).boundingBox();
  const savedBody = page.waitForResponse((r) => r.url().endsWith("/api/products/reorder"));
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2, { steps: 8 });
  const ghost = page.locator(".drag-ghost");
  const gb = await ghost.locator(".card-img").boundingBox();
  assert((await ghost.locator("h3").textContent()) === start0[2] &&
    Math.abs(gb.x + gb.width / 2 - head.x - head.width / 2) < 4 && Math.abs(gb.y + gb.height / 2 - head.y - head.height / 2) < 4,
    "a copy of the card follows the mouse");
  await page.mouse.up();
  assert((await ghost.count()) === 0, "the copy is gone after the drop");
  assert((await savedBody).status() === 200 && (await names())[0] === start0[2], "mouse drag by grabbing the pen card itself");
  await page.waitForTimeout(300);
  const start = await names();
  await dragPen(start[3], start[0]);
  const dragged = await names();
  assert(dragged[0] === start[3] && dragged.length === start.length, "dropped first on All: " + dragged.slice(0, 4).join(", "));
  assert((await page.locator("#srStatus").textContent()) === "Moved " + start[3] + " to place 1 of " + start.length + ".",
    "drag announced to screen readers");
  const lr = await names();
  const lh = await page.locator(".card", { has: page.locator("h3", { hasText: lr[1] }) }).locator("[data-drag]").boundingBox();
  const lt = await page.locator(".card", { has: page.locator("h3", { hasText: lr[0] }) }).boundingBox();
  const savedLost = page.waitForResponse((r) => r.url().endsWith("/api/products/reorder"));
  await page.mouse.move(lh.x + lh.width / 2, lh.y + lh.height / 2);
  await page.mouse.down();
  await page.mouse.move(lt.x + lt.width / 2, lt.y + lt.height / 2, { steps: 8 });
  // A move with no button held stands in for a release the browser never delivered.
  await page.evaluate(([x, y]) => document.dispatchEvent(new PointerEvent("pointermove",
    { pointerId: 1, pointerType: "mouse", buttons: 0, clientX: x, clientY: y, bubbles: true })), [lt.x + 5, lt.y + 5]);
  assert((await savedLost).status() === 200 && (await names())[0] === lr[1] && (await page.locator(".card.dragging").count()) === 0,
    "a missed mouse release still drops the pen on the next move");
  await page.mouse.up();
  await page.waitForTimeout(300);
  const beforeReload = await names();
  await page.reload({ waitUntil: "networkidle" });
  assert((await names()).join() === beforeReload.join(), "order kept after reload");
  const pencils = () => page.locator("#productGrid .card", { has: page.locator(".card-cat", { hasText: "Slim Line — Wood" }) }).locator("h3").allTextContents();
  const allBefore = await names();
  await page.locator('#categoryNav button[data-cat="c1"]').click();
  const fountain = await names();
  await dragPen(fountain[2], fountain[0]);
  const fountainAfter = await names();
  assert(fountainAfter[0] === fountain[2] && fountainAfter.length === fountain.length, "drag inside a category reorders it");
  await page.locator('#categoryNav button[data-cat=""]').click();
  const allAfter = await names();
  const others = (list) => list.map((n, i) => (fountain.includes(n) ? "*" : n + "@" + i)).join();
  assert(others(allAfter) === others(allBefore), "pens in other categories kept their places");
  await page.locator('#categoryNav button[data-cat="c3"]').click();
  const pencilBefore = await pencils();
  await page.locator(".card", { has: page.locator("h3", { hasText: pencilBefore[1] }) }).locator("[data-up]").click();
  await page.waitForTimeout(500);
  assert((await pencils())[0] === pencilBefore[1], "Move up inside a category passes the next pen in it");
  assert((await page.locator("#srStatus").textContent()) === "Moved " + pencilBefore[1] + " to place 1 of " + pencilBefore.length + ".",
    "move announced to screen readers");
  await page.locator('#categoryNav button[data-cat=""]').click();
  await page.route("**/api/products/reorder", (r) => r.fulfill({ status: 500, body: "{}" }));
  const beforeFail = await names();
  await dragPen(beforeFail[1], beforeFail[0], 500);
  await page.unroute("**/api/products/reorder");
  assert((await names()).join() === beforeFail.join(), "failed save puts the grid back");
  assert(/not saved/.test(await page.locator("#srStatus").textContent()), "failed save is announced");
  await page.setViewportSize(viewport);

  step("browser: phone - drag with a finger past the top of the screen (#60)");
  const touchCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const touchPage = await touchCtx.newPage();
  touchPage.on("pageerror", (e) => pageErrors.push(e.message));
  await touchPage.goto(BASE_URL + "/?admin=1", { waitUntil: "networkidle" });
  await touchPage.fill("#loginPassword", ADMIN_PASSWORD);
  await touchPage.locator("#loginBtn").click();
  await touchPage.locator("#adminBar:not([hidden])").waitFor();
  await touchPage.locator('#categoryNav button[data-cat="c1"]').click();
  const phoneNames = () => touchPage.locator("#productGrid .card h3").allTextContents();
  const pf = await phoneNames();
  const handle = touchPage.locator(".card", { has: touchPage.locator("h3", { hasText: pf[1] }) }).locator("[data-drag]");
  await handle.scrollIntoViewIfNeeded();
  const hb = await handle.boundingBox();
  const touch = await touchCtx.newCDPSession(touchPage);
  const at = (y) => ({ touchPoints: [{ x: hb.x + hb.width / 2, y, id: 1 }] });
  const savedPhone = touchPage.waitForResponse((r) => r.url().endsWith("/api/products/reorder"));
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", ...at(hb.y + hb.height / 2) });
  for (let i = 1; i <= 10; i++)
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", ...at(hb.y + hb.height / 2 - (hb.y + hb.height / 2 - 40) * i / 10) });
  await touchPage.waitForTimeout(2500); // finger rests at the top edge while the page scrolls
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert((await savedPhone).status() === 200, "touch drag saved");
  await touchPage.waitForTimeout(300);
  assert((await phoneNames())[0] === pf[1], "finger drag moved " + pf[1] + " to the top");
  await touchCtx.close();

  step("browser: admin category add/delete");
  await page.locator("#manageCatsBtn").click();
  await page.fill('#addCatForm input[name="newcat"]', "BrowserCat");
  await page.locator('#addCatForm button[type="submit"]').click();
  await page.waitForTimeout(500);
  assert((await page.getByRole("button", { name: "BrowserCat", exact: true }).count()) === 1, "category in nav");
  page.once("dialog", (d) => d.accept());
  await page.locator("#catList li", { hasText: "BrowserCat" }).first()
    .locator("button", { hasText: "delete" }).click();
  await page.waitForTimeout(500);
  assert((await page.getByRole("button", { name: "BrowserCat", exact: true }).count()) === 0, "category removed");
  await page.locator("#closeCatBtn").click();

  step("browser: site settings change page text + theme");
  await page.locator("#settingsBtn").click();
  await page.locator("#settingsOverlay:not([hidden])").waitFor();
  await page.fill('#settingsForm input[name="shop_name"]', "Smoke Pens Co.");
  await page.fill('#settingsForm input[name="announcement"]', "Holiday orders ship Dec 20");
  await page.fill('#settingsForm textarea[name="about_body"]', "First paragraph.\n\nSecond paragraph.");
  await page.locator('#settingsForm input[name="color_ink"]').fill("#eeeeee");
  await page.locator('#settingsForm .contrast-warn').first().waitFor();
  assert(/hard to read/.test(await page.locator("#settingsForm .contrast-warn").first().textContent()), "low-contrast text color warns");
  await page.locator('#settingsForm input[name="color_ink"]').fill("#1b1814");
  assert((await page.locator("#settingsForm .contrast-warn").count()) === 0, "warning clears when contrast is fixed");
  await axeCheck(page, "Text & look dialog");
  await page.locator('#settingsForm input[name="color_accent"]').fill("#1f4e79");
  await page.locator("#saveSettingsBtn").click();
  await page.locator("#settingsOverlay").waitFor({ state: "hidden" });
  assert((await page.locator("#shopName").textContent()) === "Smoke Pens Co.", "shop name updated");
  {
    const sdb = new Client({ connectionString: testDbUrl() });
    await sdb.connect();
    const { rows } = await sdb.query("SELECT key FROM site_settings ORDER BY key");
    await sdb.end();
    const keys = rows.map((x) => x.key).join(",");
    assert(keys === "about_body,announcement,color_accent,shop_name", "only changed settings saved (got " + keys + ")");
  }
  assert((await page.locator("#announcement").textContent()) === "Holiday orders ship Dec 20", "announcement shown");
  assert((await page.locator("#aboutBody p").count()) === 2, "about split into 2 paragraphs");
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
  assert(accent === "#1f4e79", "accent color applied");
  await page.reload({ waitUntil: "networkidle" });
  assert((await page.locator("#shopName").textContent()) === "Smoke Pens Co.", "persists across reload (server-side)");
  assert(await page.locator("#adminBar").isVisible(), "admin session survives reload");

  step("browser: logout");
  await page.locator("#exitAdminBtn").click();
  await page.locator("#adminBar").waitFor({ state: "hidden" });
  const { status } = await api("GET", "/api/alerts", undefined, undefined, { anon: true });
  assert(status === 401, "logged out; admin API closed");

  step("browser: admin toolbar on a phone");
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pp = await phone.newPage();
  pp.on("pageerror", (e) => pageErrors.push(e.message));
  await pp.goto(BASE_URL + "/?admin=1", { waitUntil: "networkidle" });
  await pp.fill("#loginPassword", ADMIN_PASSWORD);
  await pp.locator("#loginBtn").click();
  await pp.locator("#adminBar:not([hidden])").waitFor();
  assert((await pp.locator("#adminBar").textContent()).includes("You're editing your shop"), "toolbar says you're editing the shop");
  assert(await pp.locator("#adminMenuToggle").isVisible() && await pp.locator("#ordersBtn").isHidden(), "phone: tools folded into one button");
  await pp.locator("#adminMenuToggle").click();
  assert(await pp.locator("#ordersBtn").isVisible(), "phone: Admin tools opens the menu");
  await pp.locator("#ordersBtn").click();
  await pp.locator("#ordersOverlay:not([hidden])").waitFor();
  assert(await pp.locator("#ordersBtn").isHidden(), "phone: picking a tool closes the menu");
  await pp.evaluate(() => window.scrollTo(0, 2000));
  const barTop = await pp.locator("#adminBar").evaluate((el) => el.getBoundingClientRect().top);
  assert(barTop === 0, "toolbar stays pinned to the top while scrolling");
  await phone.close();

  step("browser: no JS errors or CSP violations");
  assert(pageErrors.length === 0, "clean console" + (pageErrors.length ? ": " + pageErrors.join(" | ") : ""));

  await browser.close();
}

module.exports = { adminTests };
