/* Buttons, forms, keyboard and start-up. Loaded last. */
"use strict";

/* ---------------- wire up ---------------- */
document.getElementById("cartBtn").addEventListener("click", openCart);
document.getElementById("closeCartBtn").addEventListener("click", closeCart);
document.getElementById("drawerOverlay").addEventListener("click", closeCart);
document.getElementById("closeCheckoutBtn").addEventListener("click", () => {
  document.getElementById("checkoutOverlay").hidden = true;
});
document.getElementById("checkoutForm").addEventListener("submit", submitPayment);
document.getElementById("signupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = document.getElementById("signupError");
  err.hidden = true;
  try {
    const r = await fetch("/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: document.getElementById("signupEmail").value })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.ok) throw new Error(data.error || "could not sign up");
    document.getElementById("signupDone").hidden = false;
    document.getElementById("signupEmail").value = "";
  } catch (ex) {
    err.textContent = "That email didn't go through: " + ex.message;
    err.hidden = false;
  }
});
document.getElementById("contactForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const err = document.getElementById("contactError");
  err.hidden = true;
  try {
    const r = await fetch("/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.ok) throw new Error(data.error || "could not send");
    form.reset();
    document.getElementById("contactDone").hidden = false;
  } catch (ex) {
    err.textContent = "Sorry, that didn't send: " + ex.message;
    err.hidden = false;
  }
});
document.getElementById("toPaymentBtn").addEventListener("click", gotoPaymentStep);
document.getElementById("backToAddrBtn").addEventListener("click", () => {
  document.getElementById("payStep2").hidden = true;
  document.getElementById("payStep1").hidden = false;
});
document.getElementById("ccNum").addEventListener("input", function () { this.value = Payments.formatCardNumber(this.value); });
document.getElementById("ccExp").addEventListener("input", function () { this.value = Payments.formatExpiry(this.value); });
document.getElementById("ccCvc").addEventListener("input", function () { this.value = Payments.formatCVC(this.value); });
// No public Admin link (#70): the login opens only through the
// hard-to-reach ?admin=1 path (handled at startup below).
document.getElementById("loginForm").addEventListener("submit", submitLogin);
document.getElementById("closeLoginBtn").addEventListener("click", () => {
  document.getElementById("loginOverlay").hidden = true;
});
document.getElementById("settingsBtn").addEventListener("click", () => {
  openSettings().catch((err) => alert("Couldn't load settings: " + err.message));
});
document.getElementById("closeSettingsBtn").addEventListener("click", () => {
  document.getElementById("settingsOverlay").hidden = true;
});
document.getElementById("settingsForm").addEventListener("submit", saveSettings);
document.getElementById("settingsForm").addEventListener("input", (e) => {
  if (e.target.type === "color") checkContrast();
});
document.getElementById("resetThemeBtn").addEventListener("click", () => {
  resetTheme().catch((err) => alert("Reset failed: " + err.message));
});
document.getElementById("stateSelect").addEventListener("change", renderCheckoutTotals);
document.querySelectorAll('input[name="ship"]').forEach((r) => r.addEventListener("change", renderCheckoutTotals));
document.getElementById("addPenBtn").addEventListener("click", () => openEditor(null));
document.getElementById("manageCatsBtn").addEventListener("click", () => {
  renderCatList();
  document.getElementById("catOverlay").hidden = false;
});
document.getElementById("adminMenuToggle").addEventListener("click", () => {
  setAdminMenu(!document.getElementById("adminBar").classList.contains("open"));
});
// On phones, picking a tool closes the menu.
document.getElementById("adminTools").addEventListener("click", (e) => {
  if (e.target.closest("button")) setAdminMenu(false);
});
document.getElementById("feedbackBtn").addEventListener("click", () => {
  renderFeedback();
  document.getElementById("feedbackOverlay").hidden = false;
});
document.getElementById("closeFeedbackBtn").addEventListener("click", () => {
  document.getElementById("feedbackOverlay").hidden = true;
});
document.getElementById("feedbackForm").addEventListener("submit", submitFeedback);
document.getElementById("ordersBtn").addEventListener("click", () => {
  renderOrders();
  renderSalesSummary();
  document.getElementById("ordersOverlay").hidden = false;
});
document.getElementById("closeOrdersBtn").addEventListener("click", () => {
  document.getElementById("ordersOverlay").hidden = true;
});
document.getElementById("ordersStatus").addEventListener("change", renderOrders);
document.getElementById("ordersSearch").addEventListener("input", () => {
  clearTimeout(ordersSearchTimer);
  ordersSearchTimer = setTimeout(renderOrders, 250);
});
document.getElementById("outboxBtn").addEventListener("click", () => {
  renderOutbox();
  document.getElementById("outboxOverlay").hidden = false;
});
document.getElementById("closeOutboxBtn").addEventListener("click", () => {
  document.getElementById("outboxOverlay").hidden = true;
});
document.getElementById("exitAdminBtn").addEventListener("click", logout);
document.getElementById("closeEditorBtn").addEventListener("click", () => {
  document.getElementById("editorOverlay").hidden = true;
});
document.getElementById("editorForm").addEventListener("submit", saveEditor);
document.getElementById("photoInput").addEventListener("change", function () {
  const f = this.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => { document.getElementById("imgPreview").innerHTML = '<img src="' + r.result + '" alt="preview">'; };
  r.readAsDataURL(f);
});
document.getElementById("editorIcon").addEventListener("change", function () {
  const ic = ICONS[this.value];
  if (ic) document.getElementById("imgPreview").innerHTML = penSVG(ic.style, ic.accent);
});
document.getElementById("closeCatBtn").addEventListener("click", () => {
  document.getElementById("catOverlay").hidden = true;
});
document.getElementById("addCatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = e.target.newcat.value.trim();
  if (!v) return;
  try {
    await apiPost("/categories", { name: v });
    e.target.reset();
    await refresh(); renderCatList(); renderCats();
  } catch (err) { alert("Add failed: " + err.message); }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeCart();
    ["checkoutOverlay", "editorOverlay", "catOverlay", "outboxOverlay", "loginOverlay", "settingsOverlay", "ordersOverlay", "feedbackOverlay"].forEach((id) => {
      document.getElementById(id).hidden = true;
    });
  }
});

/* ---------------- dialogs: focus management (#33) ----------------
 * Every popup (cart drawer + .modal-overlay) is opened/closed by toggling
 * its `hidden` attribute, so one observer handles focus for all of them:
 * on open, focus moves into the dialog; Tab cycles inside it; on close,
 * focus returns to whatever opened it. Escape already closes them. */
const DIALOG_IDS = ["cartDrawer", "checkoutOverlay", "editorOverlay", "catOverlay",
  "outboxOverlay", "loginOverlay", "settingsOverlay", "ordersOverlay", "feedbackOverlay"];
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const openerOf = new Map();

function visibleFocusables(root) {
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
}
function topDialog() {
  const open = DIALOG_IDS.map((id) => document.getElementById(id)).filter((el) => !el.hidden);
  return open[open.length - 1] || null;
}
new MutationObserver((records) => {
  records.forEach((r) => {
    const el = r.target;
    if (!el.hidden) {
      if (!openerOf.has(el)) openerOf.set(el, document.activeElement);
      // Wait a frame so the opener's own rendering (and autofocus) settles.
      requestAnimationFrame(() => {
        if (el.hidden || el.contains(document.activeElement)) return;
        const first = visibleFocusables(el).find((f) => !f.classList.contains("icon-btn")) || visibleFocusables(el)[0];
        if (first) first.focus();
      });
    } else {
      const opener = openerOf.get(el);
      openerOf.delete(el);
      if (opener && document.contains(opener) && opener.offsetParent !== null && !topDialog()) opener.focus();
    }
  });
}).observe(document.body, { attributes: true, attributeFilter: ["hidden"], subtree: true });

document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const dlg = topDialog();
  if (!dlg) return;
  const f = visibleFocusables(dlg);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (!dlg.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ---------------- init ---------------- */
(async function init() {
  fillStates();
  try {
    const [, sess] = await Promise.all([loadSettings(), apiGet("/admin/session"), refresh()]);
    admin = !!sess.admin;
    loadCart();
  } catch (err) {
    document.getElementById("productGrid").innerHTML =
      '<p class="cart-empty">The shop server is unreachable. Start it with <code>npm start</code>.</p>';
    return;
  }
  applySettings();
  renderAll();
  if (new URLSearchParams(location.search).get("admin") === "1") {
    history.replaceState(null, "", location.pathname);
    if (!admin) openLogin();
  }
})();
