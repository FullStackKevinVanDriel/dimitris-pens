/* Admin panels: pens, categories, outbox, feedback, orders. */
"use strict";

/* ---------------- admin: product editor ---------------- */
function fillEditorSelects() {
  document.getElementById("editorCategory").innerHTML =
    '<option value="">Uncategorized</option>' + categories.map((c) =>
      '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>").join("");
  document.getElementById("editorIcon").innerHTML =
    Object.keys(ICONS).map((k) => '<option value="' + k + '">' + esc(ICONS[k].label) + "</option>").join("");
}

function openEditor(p) {
  fillEditorSelects();
  const f = document.getElementById("editorForm");
  f.reset();
  document.getElementById("editorTitle").textContent = p ? "Edit pen" : "Add pen";
  document.getElementById("imgPreview").innerHTML = p ? artFor(p) : "";
  if (p) {
    f.id.value = p.id;
    f.name.value = p.name;
    f.price.value = (p.price_cents / 100).toFixed(2);
    f.category.value = p.category_id || "";
    f.stock.value = p.inventory;
    f.desc.value = p.description || "";
    if (p.image_key) f.icon.value = p.image_key;
  } else {
    f.id.value = "";
  }
  document.getElementById("editorOverlay").hidden = false;
}

async function saveEditor(ev) {
  ev.preventDefault();
  const f = ev.target;
  const price_cents = Math.round(parseFloat(f.price.value) * 100);
  const inventory = Math.max(0, parseInt(f.stock.value, 10) || 0);
  if (!Number.isFinite(price_cents) || price_cents < 0) { alert("Enter a valid price."); return; }
  const data = {
    name: f.name.value.trim(),
    price_cents,
    category_id: f.category.value || null,
    inventory,
    description: f.desc.value.trim()
  };
  if (!data.name) { alert("Name is required."); return; }
  const file = document.getElementById("photoInput").files[0];
  const finish = async (withPhoto) => {
    try {
      if (withPhoto) {
        data.image_data_url = withPhoto;
      } else {
        data.image_key = f.icon.value;
        // keep existing photo unless explicitly replaced/cleared below
        if (f.id.value) {
          const cur = prod(f.id.value);
          if (cur && cur.image_data_url) data.image_data_url = cur.image_data_url;
        }
      }
      if (f.id.value) await apiPut("/products/" + f.id.value, data);
      else await apiPost("/products", data);
      document.getElementById("editorOverlay").hidden = true;
      await refresh(); renderCats(); renderGrid(); renderCart();
    } catch (err) { alert("Save failed: " + err.message); }
  };
  if (file) {
    const r = new FileReader();
    r.onload = () => finish(r.result);
    r.readAsDataURL(file);
  } else {
    finish(null);
  }
}

/* ---------------- admin: categories ---------------- */
function renderCatList() {
  const ul = document.getElementById("catList");
  ul.innerHTML = "";
  categories.forEach((c) => {
    const li = document.createElement("li");
    li.innerHTML = "<span>" + esc(c.name) + '<span class="count">' + c.product_count + " pen" + (c.product_count === 1 ? "" : "s") + "</span></span>" +
      '<span class="mini-btns"><button data-rename="' + esc(c.id) + '">rename</button><button data-delcat="' + esc(c.id) + '">delete</button></span>';
    ul.appendChild(li);
  });
  ul.querySelectorAll("[data-rename]").forEach((b) =>
    b.addEventListener("click", async () => {
      const c = categories.find((x) => x.id === b.dataset.rename);
      const v = (prompt("Rename category:", c.name) || "").trim();
      if (!v) return;
      try {
        await apiPut("/categories/" + c.id, { name: v });
        await refresh(); renderCatList(); renderCats(); renderGrid();
      } catch (err) { alert("Rename failed: " + err.message); }
    }));
  ul.querySelectorAll("[data-delcat]").forEach((b) =>
    b.addEventListener("click", async () => {
      const c = categories.find((x) => x.id === b.dataset.delcat);
      if (c.product_count > 0 &&
          !confirm('Delete "' + c.name + '"? Its ' + c.product_count + " pen(s) become Uncategorized.")) return;
      await apiDel("/categories/" + c.id);
      if (activeCat === c.id) activeCat = null;
      await refresh(); renderCatList(); renderCats(); renderGrid();
    }));
}

/* ---------------- admin: shipping outbox ---------------- */
const EMAIL_KINDS = { shipping_alert: "Shipping alert", order_confirmation: "Order confirmation", order_shipped: "Shipped notice", order_delivered: "Delivered follow-up" };

async function renderOutbox() {
  const ul = document.getElementById("outboxList");
  ul.innerHTML = "<li>Loading…</li>";
  try {
    const alerts = await apiGet("/alerts");
    if (!alerts.length) {
      ul.innerHTML = '<li><span class="tax-note">No shipping alerts yet.</span></li>';
      return;
    }
    ul.innerHTML = "";
    alerts.forEach((a) => {
      const li = document.createElement("li");
      const when = new Date(a.created_at).toLocaleString();
      li.innerHTML =
        "<span><strong>" + esc(a.order_number) + "</strong> · " + esc(EMAIL_KINDS[a.kind] || a.kind) + " → " + esc(a.recipient) +
        '<br><span class="tax-note">' + esc(a.subject) + " · " + esc(when) + " · " +
        '<span class="alert-status" data-status="' + esc(a.status) + '">' + esc(a.status) + "</span>" +
        (a.last_error ? " — " + esc(a.last_error) : "") + "</span>" +
        "<details><summary>body</summary><pre>" + esc(a.body) + "</pre></details></span>" +
        (a.status !== "sent" ? '<span class="mini-btns"><button data-sendalert="' + esc(a.id) + '">send now</button></span>' : "");
      ul.appendChild(li);
    });
    ul.querySelectorAll("[data-sendalert]").forEach((b) =>
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          const r = await apiPost("/alerts/" + b.dataset.sendalert + "/send", {});
          if (!r.ok) alert("Not sent: " + (r.error || r.status));
        } catch (err) { alert("Not sent: " + err.message); }
        renderOutbox();
      }));
  } catch (err) {
    ul.innerHTML = "<li>Failed to load outbox: " + esc(err.message) + "</li>";
  }
}

/* Admin toolbar: "orders to ship" badge + phone menu toggle. */
async function refreshOrdersBadge() {
  if (!admin) return;
  try {
    const n = (await apiGet("/orders?status=paid")).length;
    ["ordersBadge", "ordersBadgeMobile"].forEach((id) => {
      const el = document.getElementById(id);
      el.textContent = n;
      el.hidden = n === 0;
    });
  } catch (e) { /* badge is optional */ }
}
function setAdminMenu(open) {
  document.getElementById("adminBar").classList.toggle("open", open);
  document.getElementById("adminMenuToggle").setAttribute("aria-expanded", String(open));
}

/* ---------------- admin: feedback -> GitHub issues (#40) ---------------- */
const FB_STATUS = { open: "Open", in_progress: "In progress", blocked: "Blocked", resolved: "Resolved", done: "Done" };
const FB_CATEGORY = { bug: "Something's broken", change: "Change", idea: "New idea", content: "Text or photos" };

function setFeedbackBadge(summary) {
  const el = document.getElementById("feedbackBadge");
  const open = summary.total - summary.finished;
  el.textContent = open;
  el.hidden = open <= 0;
}

async function renderFeedback() {
  const ul = document.getElementById("feedbackList");
  const sum = document.getElementById("feedbackSummary");
  ul.innerHTML = "<li>Loading…</li>";
  try {
    const r = await apiGet("/admin/feedback");
    setFeedbackBadge(r.summary);
    sum.classList.toggle("complete", r.summary.all_complete);
    sum.textContent = !r.summary.total ? "No feedback yet."
      : r.summary.all_complete ? "All changes have been completed."
      : r.summary.finished + " of " + r.summary.total + " done.";
    if (!r.github.configured) sum.textContent += " (Not connected to GitHub yet, so items are saved but not sent.)";
    else if (r.github.sync_error) sum.textContent += " (Couldn't refresh from GitHub just now.)";
    if (!r.items.length) { ul.innerHTML = ""; return; }
    ul.innerHTML = "";
    r.items.forEach((f) => {
      const li = document.createElement("li");
      li.dataset.feedback = f.id;
      const progress = f.sub_total ? " · " + f.sub_done + " of " + f.sub_total + " tasks done" : "";
      li.innerHTML =
        '<div class="fb-head"><strong>' + esc(f.title) + "</strong>" +
          '<span class="fb-status" data-status="' + esc(f.status) + '">' + esc(FB_STATUS[f.status] || f.status) + "</span></div>" +
        '<div class="fb-meta">' + esc(FB_CATEGORY[f.category] || f.category) + " · " + esc(f.severity) + " · " +
          esc(new Date(f.created_at).toLocaleDateString()) + esc(progress) +
          (f.issue_url ? ' · <a href="' + esc(f.issue_url) + '" target="_blank" rel="noopener">issue #' + esc(f.issue_number) + "</a>"
                       : " · not sent yet" + (f.last_error ? " (" + esc(f.last_error) + ")" : "") +
                         ' <button data-fbsend="' + esc(f.id) + '">send now</button>') +
        "</div>" +
        (f.description ? '<p class="fb-meta">' + esc(f.description) + "</p>" : "");
      ul.appendChild(li);
    });
    ul.querySelectorAll("[data-fbsend]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try { await apiPost("/admin/feedback/" + b.dataset.fbsend + "/send", {}); }
      catch (err) { alert("Not sent: " + err.message); }
      renderFeedback();
    }));
  } catch (err) {
    ul.innerHTML = "<li>Failed to load feedback: " + esc(err.message) + "</li>";
  }
}

async function submitFeedback(ev) {
  ev.preventDefault();
  const f = ev.target;
  const errBox = document.getElementById("feedbackError");
  errBox.hidden = true;
  document.getElementById("feedbackSubmit").disabled = true;
  try {
    const r = await apiPost("/admin/feedback", {
      title: f.title.value.trim(), description: f.description.value.trim(),
      category: f.category.value, severity: f.severity.value
    });
    f.reset();
    announce(r.item.issue_number ? "Feedback sent as issue " + r.item.issue_number + "." : "Feedback saved.");
    await renderFeedback();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.hidden = false;
  } finally {
    document.getElementById("feedbackSubmit").disabled = false;
  }
}

async function refreshFeedbackBadge() {
  if (!admin) return;
  try { setFeedbackBadge((await apiGet("/admin/feedback")).summary); } catch (e) { /* optional */ }
}

/* ---------------- admin: orders (#29) ---------------- */
const NEXT_ACTIONS = {
  paid: [["shipped", "Mark shipped"], ["cancelled", "Cancel + restock"]],
  shipped: [["delivered", "Mark delivered"]],
  delivered: [], cancelled: []
};
let ordersSearchTimer = null;

async function renderSalesSummary() {
  const box = document.getElementById("salesSummary");
  try {
    const s = await apiGet("/admin/sales-summary");
    if (!s.by_model.length) { box.innerHTML = ""; return; }
    box.innerHTML = "<h3>Sales by model (website orders)</h3>" +
      s.by_model.map((m) => '<div class="trow"><span>' + esc(m.product_name) + " × " + m.units + "</span><span>" + money(m.revenue_cents) + "</span></div>").join("") +
      "<h3>By month</h3>" +
      s.by_month.map((m) => '<div class="trow"><span>' + esc(m.month) + " · " + m.orders + (m.orders === 1 ? " order" : " orders") + "</span><span>" + money(m.revenue_cents) + "</span></div>").join("");
  } catch (err) {
    box.innerHTML = "";
  }
}

async function renderOrders() {
  const ul = document.getElementById("ordersList");
  ul.innerHTML = "<li>Loading…</li>";
  const params = new URLSearchParams();
  const status = document.getElementById("ordersStatus").value;
  const q = document.getElementById("ordersSearch").value.trim();
  if (status) params.set("status", status);
  if (q) params.set("q", q);
  try {
    const orders = await apiGet("/orders" + (params.toString() ? "?" + params : ""));
    if (!orders.length) { ul.innerHTML = '<li><span class="tax-note">No orders.</span></li>'; return; }
    ul.innerHTML = "";
    orders.forEach((o) => {
      const li = document.createElement("li");
      li.dataset.order = o.order_number;
      const when = new Date(o.created_at).toLocaleString();
      const items = (o.items || []).map((it) => esc(it.qty + "× " + it.product_name)).join("<br>");
      const actions = NEXT_ACTIONS[o.status] || [];
      li.innerHTML =
        '<div class="order-head"><span><strong>' + esc(o.order_number) + "</strong> · " + esc(when) + " · " +
          money(o.total_cents) + "</span>" +
          '<span class="order-status" data-status="' + esc(o.status) + '">' + esc(o.status) + "</span></div>" +
        '<div class="order-detail">' +
          "<div>" + items + "</div>" +
          "<div>" + esc(o.customer_name) + "<br>" + esc(o.street) + "<br>" + esc(o.city) + ", " + esc(o.state) + " " + esc(o.zip) +
            "<br>" + esc(o.customer_email || "no email") + "<br>" + esc(o.ship_method) + " shipping" +
            (o.tracking_number ? "<br>Tracking: " + esc(o.tracking_number) : "") + "</div>" +
        "</div>" +
        (actions.length ? '<div class="order-actions">' +
          (o.status === "paid" ? '<input data-tracking placeholder="Tracking # (optional)" maxlength="100">' : "") +
          actions.map(([st, label]) => '<button data-setstatus="' + st + '">' + esc(label) + "</button>").join("") +
        "</div>" : "");
      li.querySelectorAll("[data-setstatus]").forEach((b) =>
        b.addEventListener("click", async () => {
          const st = b.dataset.setstatus;
          if (st === "cancelled" && !confirm("Cancel order " + o.order_number + " and put its items back in stock?")) return;
          const tr = li.querySelector("[data-tracking]");
          b.disabled = true;
          try {
            await apiPut("/orders/" + o.id + "/status", { status: st, tracking_number: tr ? tr.value.trim() : "" });
            if (st === "cancelled") { await refresh(); renderGrid(); }
          } catch (err) { alert("Update failed: " + err.message); }
          renderOrders(); refreshOrdersBadge();
        }));
      ul.appendChild(li);
    });
  } catch (err) {
    ul.innerHTML = "<li>Failed to load orders: " + esc(err.message) + "</li>";
  }
}
