/* Cart and checkout. */
"use strict";

/* ---------------- cart (in-memory) ---------------- */
function cartQty() { return cart.reduce((n, c) => n + c.qty, 0); }
function cartSubtotalCents() {
  return cart.reduce((n, c) => { const p = prod(c.id); return p ? n + p.price_cents * c.qty : n; }, 0);
}

function addToCart(id, qty) {
  const p = prod(id);
  if (!p || p.inventory <= 0) return;
  const line = cart.find((c) => c.id === id);
  const inCart = line ? line.qty : 0;
  if (inCart + qty > p.inventory) {
    alert('Only ' + p.inventory + ' of "' + p.name + '" in stock.');
    qty = p.inventory - inCart;
  }
  if (qty <= 0) return;
  if (line) line.qty += qty; else cart.push({ id, qty });
  announce("Added " + p.name + " to cart. " + cartQty() + " item" + (cartQty() === 1 ? "" : "s") + " in cart.");
  renderCart(); renderGrid();
}

/* Cart persistence (#31). Wrapped in try/catch: storage can be blocked
 * (private mode, disabled cookies) and the shop must work without it. */
const CART_KEY = "dp_cart_v1";
function saveCart() {
  try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* storage unavailable */ }
}
function loadCart() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(CART_KEY) || "[]"); } catch (e) { saved = []; }
  if (!Array.isArray(saved)) saved = [];
  // Keep only products that still exist, capped at current stock.
  cart = saved.map((l) => {
    const p = prod(String(l && l.id));
    const qty = Math.min(parseInt(l && l.qty, 10) || 0, p ? p.inventory : 0);
    return p && qty > 0 ? { id: p.id, qty } : null;
  }).filter(Boolean);
}

function renderCart() {
  saveCart();
  document.getElementById("cartCount").textContent = cartQty();
  const box = document.getElementById("cartItems");
  const foot = document.getElementById("cartFoot");
  if (!cart.length) {
    box.innerHTML = '<p class="cart-empty">Your cart is empty.</p>';
    foot.innerHTML = "";
    return;
  }
  box.innerHTML = "";
  cart.forEach((c) => {
    const p = prod(c.id);
    if (!p) return;
    const div = document.createElement("div");
    div.className = "cart-line";
    div.innerHTML =
      '<div class="cart-thumb">' + artFor(p) + "</div>" +
      '<div class="cart-info"><h4>' + esc(p.name) + "</h4>" +
        '<span class="unit">' + money(p.price_cents) + " each</span>" +
        '<div class="qty-row">' +
          '<button data-dec="' + p.id + '" aria-label="Decrease">&minus;</button>' +
          '<span class="qty">' + c.qty + "</span>" +
          '<button data-inc="' + p.id + '" aria-label="Increase">+</button>' +
          '<button class="remove-link" data-rm="' + p.id + '">remove</button>' +
        "</div></div>" +
      '<div class="line-total">' + money(p.price_cents * c.qty) + "</div>";
    box.appendChild(div);
  });
  foot.innerHTML =
    '<div class="subtotal-row"><span>Subtotal</span><strong>' + money(cartSubtotalCents()) + "</strong></div>" +
    '<button class="primary-btn" id="checkoutBtn">Checkout</button>' +
    '<button class="ghost-btn" id="continueBtn">Continue shopping</button>';
  box.querySelectorAll("[data-inc]").forEach((b) =>
    b.addEventListener("click", () => addToCart(b.dataset.inc, 1)));
  box.querySelectorAll("[data-dec]").forEach((b) =>
    b.addEventListener("click", () => {
      const line = cart.find((c) => c.id === b.dataset.dec);
      if (line) { line.qty--; if (line.qty <= 0) cart = cart.filter((c) => c !== line); }
      renderCart(); renderGrid();
    }));
  box.querySelectorAll("[data-rm]").forEach((b) =>
    b.addEventListener("click", () => {
      cart = cart.filter((c) => c.id !== b.dataset.rm);
      renderCart(); renderGrid();
    }));
  document.getElementById("checkoutBtn").addEventListener("click", openCheckout);
  document.getElementById("continueBtn").addEventListener("click", closeCart);
}

function openCart() { renderCart(); document.getElementById("cartDrawer").hidden = false; document.getElementById("drawerOverlay").hidden = false; }
function closeCart() { document.getElementById("cartDrawer").hidden = true; document.getElementById("drawerOverlay").hidden = true; }

/* ---------------- checkout ---------------- */
const STATES = ["AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY","DC"];
// Totals always come from the server (POST /api/orders/quote), which prices
// from the admin-editable settings. The quoted total is what we charge; the
// server rejects an order whose payment doesn't match its own total.
let lastQuote = null;
function checkoutChoice() {
  return {
    state: document.getElementById("stateSelect").value,
    method: document.querySelector('input[name="ship"]:checked').value
  };
}
async function fetchQuote() {
  const c = checkoutChoice();
  const q = await apiPost("/orders/quote", {
    items: cart.map((l) => ({ product_id: l.id, qty: l.qty })),
    state: c.state, ship_method: c.method
  });
  lastQuote = { sub: q.subtotal_cents, tax: q.tax_cents, ship: q.shipping_cents, total: q.total_cents,
    rate: q.tax_rate, method: q.ship_method, state: c.state };
  return lastQuote;
}

function fillStates() {
  document.getElementById("stateSelect").innerHTML =
    '<option value="">—</option>' + STATES.map((s) =>
      '<option value="' + s + '"' + (s === "WA" ? " selected" : "") + ">" + s + "</option>").join("");
}

function renderShipLabels(sub) {
  const free = settings.free_ship_at_cents > 0 && sub >= settings.free_ship_at_cents;
  document.getElementById("stdShipName").textContent = txt("ship_standard_label");
  document.getElementById("expShipName").textContent = txt("ship_express_label");
  document.getElementById("stdShipLabel").textContent = free ? "FREE" : money(settings.ship_standard_cents || 0);
  document.getElementById("expShipLabel").textContent = money(settings.ship_express_cents || 0);
}
async function renderCheckoutTotals() {
  const box = document.getElementById("checkoutTotals");
  try {
    const t = await fetchQuote();
    renderShipLabels(t.sub);
    box.innerHTML = totalsHtml(t) + '<p class="tax-note">' + esc(txt("tax_note")) + "</p>";
  } catch (err) {
    box.innerHTML = '<p class="pay-error">' + esc(err.message) + "</p>";
  }
}
async function renderPayTotals() {
  const t = await fetchQuote();
  document.getElementById("payTotals").innerHTML = totalsHtml(t);
  document.getElementById("payBtn").textContent = "Pay " + money(t.total);
}
function totalsHtml(t) {
  return '<div class="trow"><span>Subtotal</span><span>' + money(t.sub) + "</span></div>" +
    '<div class="trow"><span>Sales tax (est. ' + (t.rate * 100).toFixed(2) + "%)</span><span>" + money(t.tax) + "</span></div>" +
    '<div class="trow"><span>Shipping (' + esc(t.method) + ")</span><span>" + (t.ship === 0 ? "FREE" : money(t.ship)) + "</span></div>" +
    '<div class="trow grand"><span>Total</span><span>' + money(t.total) + "</span></div>";
}

function openCheckout() {
  if (!cart.length) return;
  closeCart();
  document.getElementById("confirmation").hidden = true;
  document.getElementById("processing").hidden = true;
  document.getElementById("checkoutForm").hidden = false;
  document.getElementById("payStep1").hidden = false;
  document.getElementById("payStep2").hidden = true;
  document.getElementById("payError").hidden = true;
  document.getElementById("orderSummary").innerHTML =
    "<h3>Order summary</h3><table>" + cart.map((c) => {
      const p = prod(c.id);
      return "<tr><td>" + esc(p.name) + " × " + c.qty + "</td><td>" + money(p.price_cents * c.qty) + "</td></tr>";
    }).join("") + "</table>";
  renderCheckoutTotals();
  document.getElementById("checkoutOverlay").hidden = false;
}

async function gotoPaymentStep() {
  const inputs = document.getElementById("payStep1").querySelectorAll("input, select");
  for (const inp of inputs) if (!inp.checkValidity()) { inp.reportValidity(); return; }
  try {
    await renderPayTotals();
  } catch (err) {
    alert(err.message);
    return;
  }
  document.getElementById("payStep1").hidden = true;
  document.getElementById("payStep2").hidden = false;
  document.getElementById("payError").hidden = true;
}

function setFieldErrors(errors) {
  const map = { number: "errNum", exp: "errExp", cvc: "errCvc", name: "errName" };
  Object.keys(map).forEach((k) => { document.getElementById(map[k]).textContent = errors[k] || ""; });
}

async function submitPayment(ev) {
  ev.preventDefault();
  const card = {
    number: document.getElementById("ccNum").value,
    exp: document.getElementById("ccExp").value,
    cvc: document.getElementById("ccCvc").value,
    name: document.getElementById("ccName").value
  };
  const v = Payments.validateCard(card);
  setFieldErrors(v.errors);
  if (!v.valid) return;

  document.getElementById("checkoutForm").hidden = true;
  document.getElementById("processing").hidden = false;
  document.getElementById("payError").hidden = true;

  let t;
  try {
    t = await fetchQuote(); // re-quote right before charging
  } catch (err) {
    document.getElementById("processing").hidden = true;
    document.getElementById("checkoutForm").hidden = false;
    const pe = document.getElementById("payError");
    pe.textContent = err.message;
    pe.hidden = false;
    return;
  }
  let payment;
  try {
    // TODO(live): swap for Stripe PaymentIntent flow — see payments.js.
    payment = await Payments.processPayment({
      amount_cents: t.total, currency: "usd", cardDetails: card
    });
  } catch (err) {
    document.getElementById("processing").hidden = true;
    document.getElementById("checkoutForm").hidden = false;
    const pe = document.getElementById("payError");
    pe.textContent = (err && err.message) || "Payment failed. Please try again.";
    pe.hidden = false;
    return;
  }

  // Payment authorized — now create the order server-side. The server
  // recomputes tax/shipping, checks the payment matches, decrements
  // inventory atomically, and queues the shipping alert.
  const form = document.getElementById("checkoutForm");
  const email = form.email.value.trim();
  const address = {
    name: form.name.value.trim(), street: form.street.value.trim(),
    city: form.city.value.trim(), state: t.state, zip: form.zip.value.trim()
  };
  let order;
  try {
    const res = await apiPost("/orders", {
      items: cart.map((c) => ({ product_id: c.id, qty: c.qty })),
      address, email, ship_method: t.method, payment_id: payment.id
    });
    order = res.order;
  } catch (err) {
    document.getElementById("processing").hidden = true;
    document.getElementById("checkoutForm").hidden = false;
    const pe = document.getElementById("payError");
    pe.textContent = err.status === 409
      ? "Sorry — something in your cart just sold out. The shop has been refreshed."
      : "Order failed: " + err.message;
    pe.hidden = false;
    await refresh(); renderGrid(); renderCart();
    return;
  }

  cart = [];
  document.getElementById("processing").hidden = true;
  const conf = document.getElementById("confirmation");
  conf.hidden = false;
  conf.innerHTML =
    "<h3>" + esc(txt("confirm_heading")) + "</h3>" +
    '<p class="order-no">' + esc(order.order_number) + "</p>" +
    "<p>" + esc(txt("confirm_body")) + "</p>" +
    "<p><strong>" + money(order.total_cents) + "</strong> paid" +
    (Payments.isMock() ? " (test mode — no real charge)" : "") + " · " +
    esc(order.address.city) + ", " + esc(order.address.state) + "</p>" +
    '<button class="ghost-btn" id="doneBtn">Back to the shop</button>';
  document.getElementById("doneBtn").addEventListener("click", () => {
    document.getElementById("checkoutOverlay").hidden = true;
  });
  await refresh(); renderGrid(); renderCart();
}
