/* Dimitris Pens — shop frontend (API-backed).
 *
 * No localStorage for shop data: products, categories, inventory, orders and
 * site settings all live server-side in Postgres. Admin mode requires a
 * server login (HttpOnly session cookie); the UI only shows admin controls,
 * every admin API call is authorized server-side. The cart (product ids +
 * quantities only, no personal data) is kept in localStorage so it survives
 * a reload; it's re-checked against live stock on load.
 */
"use strict";

/* ---------------- API client ---------------- */
async function api(method, path, body) {
  const r = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "/admin/login" && admin) {
    admin = false;
    renderAll();
    openLogin();
  }
  if (!r.ok) {
    const err = new Error((data && data.error) || ("request failed: " + r.status));
    err.status = r.status;
    err.data = data;
    throw err;
  }
  return data;
}
const apiGet = (p) => api("GET", p);
const apiPost = (p, b) => api("POST", p, b);
const apiPut = (p, b) => api("PUT", p, b);
const apiDel = (p) => api("DELETE", p);

/* ---------------- SVG pen artwork (inline, no external images) ---------------- */
function penSVG(style, accent, label) {
  accent = accent || "#6b2222";
  var ink = "#1b1814", brass = "#a67c3d";
  var tip = "";
  if (style === "fountain") {
    tip = '<path d="M24 148 L36 148 L30 178 Z" fill="' + brass + '"/>' +
          '<line x1="30" y1="152" x2="30" y2="170" stroke="' + ink + '" stroke-width="1.4"/>' +
          '<circle cx="30" cy="156" r="1.6" fill="' + ink + '"/>';
  } else if (style === "rollerball") {
    tip = '<rect x="25" y="148" width="10" height="18" rx="3" fill="' + ink + '"/>' +
          '<circle cx="30" cy="170" r="3.4" fill="' + brass + '"/>';
  } else { // pencil
    tip = '<path d="M24 148 L36 148 L30 172 Z" fill="#d9b98a"/>' +
          '<path d="M28 162 L32 162 L30 172 Z" fill="' + ink + '"/>';
  }
  return '<svg viewBox="0 0 60 190" role="img" aria-label="' + esc(label || "Pen illustration") + '">' +
    '<rect x="21" y="8" width="18" height="112" rx="9" fill="' + ink + '"/>' +
    '<rect x="21" y="8" width="18" height="34" rx="9" fill="' + accent + '"/>' +
    '<rect x="21" y="52" width="18" height="5" fill="' + brass + '"/>' +
    '<rect x="24" y="120" width="12" height="28" rx="5" fill="#33302a"/>' +
    tip + '</svg>';
}

var ICONS = {
  classic:  { label: "Fountain · oxblood", style: "fountain",  accent: "#6b2222" },
  forest:   { label: "Fountain · forest",  style: "fountain",  accent: "#2d4a32" },
  midnight: { label: "Fountain · midnight", style: "fountain",  accent: "#232c3f" },
  roller:   { label: "Rollerball · black",  style: "rollerball", accent: "#1b1814" },
  brassrb:  { label: "Rollerball · brass",  style: "rollerball", accent: "#a67c3d" },
  pencil:   { label: "Pencil · cedar",      style: "pencil",     accent: "#8a5a2b" }
};

const SAFE_IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
function artFor(p) {
  if (p.image_data_url && SAFE_IMAGE.test(p.image_data_url))
    return '<img src="' + esc(p.image_data_url) + '" alt="' + esc(p.name) + '">';
  var ic = ICONS[p.image_key] || ICONS.classic;
  return penSVG(ic.style, ic.accent, p.name);
}

/* ---------------- state (in-memory) ---------------- */
let products = [];
let categories = [];
let cart = []; // [{id, qty}] — saved to localStorage on every render (see saveCart)
let admin = false; // set from GET /api/admin/session; server enforces it
let settings = {};  // public site settings (GET /api/settings)
let settingsMeta = { fields: [], fonts: {} };
let activeCat = null; // null = all categories

function announce(msg) {
  const el = document.getElementById("srStatus");
  el.textContent = "";
  setTimeout(() => { el.textContent = msg; }, 50); // re-announce identical messages
}
function prod(id) { return products.find((p) => p.id === id); }
function money(cents) { return "$" + (cents / 100).toFixed(2); }
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function txt(key) { return settings[key] == null ? "" : String(settings[key]); }

async function refresh() {
  const [ps, cs] = await Promise.all([apiGet("/products"), apiGet("/categories")]);
  products = ps;
  categories = cs;
  // drop cart lines for products that no longer exist
  cart = cart.filter((c) => prod(c.id));
}

/* ---------------- shop grid ---------------- */
function renderCats() {
  const nav = document.getElementById("categoryNav");
  const cats = [{ id: "", name: txt("all_label") || "All" }].concat(categories);
  nav.innerHTML = cats.map((c) =>
    '<button data-cat="' + esc(c.id) + '" aria-pressed="' + ((c.id || null) === activeCat) + '"' +
      ((c.id || null) === activeCat ? ' class="active"' : "") + ">" + esc(c.name) + "</button>"
  ).join("");
  nav.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", () => { activeCat = b.dataset.cat || null; renderCats(); renderGrid(); });
  });
}

function renderGrid() {
  const grid = document.getElementById("productGrid");
  const list = products.filter((p) => !activeCat || p.category_id === activeCat);
  document.getElementById("adminBar").hidden = !admin;
  if (!list.length) {
    grid.innerHTML = '<p class="cart-empty">' + esc(txt("empty_category_text")) + "</p>";
    return;
  }
  grid.innerHTML = "";
  list.forEach((p) => {
    const card = document.createElement("article");
    card.className = "card";
    card.dataset.id = p.id;
    const stockHtml = p.inventory <= 0
      ? '<span class="soldout">' + esc(txt("sold_out_label")) + "</span>"
      : '<span class="stock-note' + (p.inventory <= 2 ? " low" : "") + '">' +
        (p.inventory <= 2 ? "Only " + p.inventory + " left" : p.inventory + " in stock") + "</span>";
    // Sold out is already shown in the price row; no second label here.
    const actionHtml = p.inventory <= 0
      ? ""
      : '<button class="add-btn" data-add="' + esc(p.id) + '">' + esc(txt("add_to_cart_label")) + "</button>";
    card.innerHTML =
      '<div class="card-img">' + artFor(p) + "</div>" +
      '<div class="card-body">' +
        '<span class="card-cat">' + esc(p.category_name) + "</span>" +
        "<h3>" + esc(p.name) + "</h3>" +
        '<p class="card-desc">' + esc(p.description || "") + "</p>" +
        '<div class="card-row"><span class="price" data-price="' + esc(p.id) + '">' + money(p.price_cents) + "</span>" + stockHtml + "</div>" +
        (actionHtml ? '<div class="card-row">' + actionHtml + "</div>" : "") +
      "</div>" +
      (admin ? adminControls(p) : "");
    grid.appendChild(card);
  });
  grid.querySelectorAll("[data-add]").forEach((b) => {
    b.addEventListener("click", () => addToCart(b.dataset.add, 1));
  });
  if (admin) wireAdminControls(grid);
}

function adminControls(p) {
  const id = esc(p.id);
  return '<div class="card-admin" aria-label="Admin controls for this pen">' +
    '<span class="card-admin-label">Admin · edit this pen</span>' +
    '<button class="drag-handle" data-drag="' + id + '" title="Drag to change where this pen shows in the shop" aria-label="Drag ' + esc(p.name) + ' to a new place. On a keyboard, use Move up and Move down.">&#10303; Drag</button>' +
    '<button data-edit="' + id + '">Edit</button>' +
    '<button data-img="' + id + '">Picture</button>' +
    '<button data-up="' + id + '" title="Show this pen earlier in the shop">&#8593; Move up</button>' +
    '<button data-down="' + id + '" title="Show this pen later in the shop">&#8595; Move down</button>' +
    '<button class="danger" data-del="' + id + '">Delete</button>' +
    '<span class="price-edit">$<input data-pricein="' + id + '" aria-label="Price for ' + esc(p.name) + '" value="' + (p.price_cents / 100).toFixed(2) + '">' +
    '<button data-priceset="' + id + '">Set</button></span>' +
  "</div>";
}

function wireAdminControls(grid) {
  grid.querySelectorAll("[data-edit]").forEach((b) =>
    b.addEventListener("click", () => openEditor(prod(b.dataset.edit))));
  grid.querySelectorAll("[data-del]").forEach((b) =>
    b.addEventListener("click", async () => {
      const p = prod(b.dataset.del);
      if (!confirm('Delete "' + p.name + '"?')) return;
      await apiDel("/products/" + p.id);
      cart = cart.filter((c) => c.id !== p.id);
      await refresh(); renderCats(); renderGrid(); renderCart();
    }));
  grid.querySelectorAll("[data-up],[data-down]").forEach((b) =>
    b.addEventListener("click", () => {
      const dir = b.hasAttribute("data-up") ? -1 : 1;
      moveProduct(b.dataset.up || b.dataset.down, dir);
    }));
  grid.querySelectorAll(".card").forEach((c) => { c.classList.add("draggable"); wireDrag(grid, c); });
  grid.querySelectorAll("[data-img]").forEach((b) =>
    b.addEventListener("click", () => quickImageChange(b.dataset.img)));
  grid.querySelectorAll("[data-priceset]").forEach((b) =>
    b.addEventListener("click", async () => {
      const id = b.dataset.priceset;
      const inp = grid.querySelector('[data-pricein="' + id + '"]');
      const v = Math.round(parseFloat(inp.value) * 100);
      if (!Number.isFinite(v) || v < 0) { alert("Enter a valid price."); return; }
      await apiPut("/products/" + id, { price_cents: v });
      await refresh(); renderGrid(); renderCart();
    }));
}

function visibleIds() {
  return products.filter((p) => !activeCat || p.category_id === activeCat).map((p) => p.id);
}

// The visible pens take the slots they held in the full list, so pens in
// other categories keep their places.
function mergeOrder(allIds, visible, newVisible) {
  const shown = new Set(visible);
  let k = 0;
  return allIds.map((id) => (shown.has(id) ? newVisible[k++] : id));
}

async function saveVisibleOrder(newVisible) {
  const all = products.map((p) => p.id);
  const merged = mergeOrder(all, visibleIds(), newVisible);
  let ok = true;
  try {
    if (merged.join() !== all.join()) await apiPut("/products/reorder", { order: merged });
  } catch (e) {
    ok = false;
  }
  await refresh(); renderGrid();
  if (!ok) announce("The new order was not saved. Try again.");
  return ok;
}

async function moveProduct(id, dir) {
  const ids = visibleIds();
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
  if (!(await saveVisibleOrder(ids)) || !prod(id)) return;
  announce("Moved " + prod(id).name + " to place " + (j + 1) + " of " + ids.length + ".");
}

// Pointer events cover mouse, pen and touch with one code path.
const EDGE_PX = 80, EDGE_STEP_PX = 18, EDGE_TICK_MS = 30;
let dragging = false;
// A mouse can grab the whole card; touch only drags from the handle so the page still scrolls.
function wireDrag(grid, handle) {
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || dragging) return;
    const onHandle = e.target.closest("[data-drag]");
    if (!onHandle && (e.pointerType !== "mouse" || e.target.closest("button, input, a, select, textarea, label"))) return;
    e.preventDefault();
    dragging = true;
    const pid = e.pointerId;
    const card = handle.closest(".card");
    const before = Array.from(grid.querySelectorAll(".card")).map((c) => c.dataset.id).join();
    const from = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.classList.add("drag-ghost");
    ghost.setAttribute("aria-hidden", "true");
    ghost.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    ghost.style.width = from.width + "px";
    ghost.style.left = from.left + "px";
    ghost.style.top = from.top + "px";
    card.classList.add("dragging");
    let last = null, timer = null;
    const place = () => {
      const cards = Array.from(grid.children);
      // By position, not hit test: the sticky admin bar can sit over the cards.
      const over = cards.find((c) => {
        const r = c.getBoundingClientRect();
        return last.clientX >= r.left && last.clientX <= r.right && last.clientY >= r.top && last.clientY <= r.bottom;
      });
      if (!over || over === card) return;
      grid.insertBefore(card, cards.indexOf(over) > cards.indexOf(card) ? over.nextSibling : over);
    };
    // Keep scrolling while the pointer rests near an edge (phone cards are taller than the screen).
    const edgeScroll = () => {
      const dy = last.clientY < EDGE_PX ? -EDGE_STEP_PX : last.clientY > window.innerHeight - EDGE_PX ? EDGE_STEP_PX : 0;
      if (dy) { window.scrollBy(0, dy); place(); }
    };
    const move = (ev) => {
      if (ev.pointerId !== pid) return;
      // Firefox can lose the release when the card moves under the pointer; a buttonless move means it happened.
      if (ev.pointerType === "mouse" && ev.buttons === 0) return end(ev);
      last = ev;
      if (!ghost.isConnected) document.body.appendChild(ghost);
      ghost.style.transform = "translate(" + (ev.clientX - e.clientX) + "px, " + (ev.clientY - e.clientY) + "px)";
      place();
    };
    timer = setInterval(() => last && edgeScroll(), EDGE_TICK_MS);
    const end = async (ev) => {
      if (ev.pointerId !== pid) return;
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", end);
      document.removeEventListener("pointercancel", end);
      clearInterval(timer);
      card.classList.remove("dragging");
      ghost.remove();
      const after = Array.from(grid.querySelectorAll(".card")).map((c) => c.dataset.id);
      if (ev.type === "pointercancel" || after.join() === before) { dragging = false; renderGrid(); return; }
      const saved = await saveVisibleOrder(after);
      dragging = false;
      const p = prod(card.dataset.id);
      if (saved && p) announce("Moved " + p.name + " to place " + (after.indexOf(p.id) + 1) + " of " + after.length + ".");
    };
    // On the document: moving the card in the page drops pointer capture.
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
  });
}

function quickImageChange(id) {
  const p = prod(id);
  const choice = prompt(
    'Change picture for "' + p.name + '":\n- type "upload" to pick a photo file\n- or type an icon key: ' + Object.keys(ICONS).join(", "),
    p.image_key || "classic");
  if (choice === null) return;
  const c = choice.trim();
  const apply = async (patch) => {
    await apiPut("/products/" + id, patch);
    await refresh(); renderGrid();
  };
  if (c === "upload") {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    inp.onchange = () => {
      const f = inp.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => apply({ image_data_url: r.result });
      r.readAsDataURL(f);
    };
    inp.click();
  } else if (ICONS[c]) {
    apply({ image_key: c });
  } else {
    alert("Unknown icon key.");
  }
}
