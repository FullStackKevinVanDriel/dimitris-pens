/* Site settings and admin sign-in. */
"use strict";

/* ---------------- site settings (content + theme) ---------------- */
const THEME_VARS = {
  color_paper: "--paper", color_paper_deep: "--paper-deep", color_ink: "--ink",
  color_ink_soft: "--ink-soft", color_rule: "--rule", color_accent: "--accent",
  color_accent_dark: "--accent-dark", color_brass: "--brass", color_sold: "--sold"
};

async function loadSettings() {
  const r = await apiGet("/settings");
  settings = r.values;
  settingsMeta = { fields: r.fields, fonts: r.fonts };
}

// All values are applied as text (textContent) or validated CSS values —
// never as HTML — so editable content can't inject markup.
function applySettings() {
  document.title = txt("page_title");
  document.getElementById("estLine").textContent = txt("est_line");
  document.getElementById("shopName").textContent = txt("shop_name");
  document.getElementById("tagline").textContent = txt("tagline");
  document.getElementById("aboutHeading").textContent = txt("about_heading");
  document.getElementById("footerAddress").textContent = txt("footer_address");
  document.getElementById("footerFineprint").textContent = txt("footer_fineprint");
  const ann = document.getElementById("announcement");
  ann.textContent = txt("announcement");
  ann.hidden = !txt("announcement");
  const about = document.getElementById("aboutBody");
  about.textContent = "";
  txt("about_body").split(/\n\s*\n/).filter((x) => x.trim()).forEach((para) => {
    const el = document.createElement("p");
    el.textContent = para.trim();
    about.appendChild(el);
  });
  const root = document.documentElement.style;
  Object.keys(THEME_VARS).forEach((k) => {
    if (/^#[0-9a-f]{6}$/i.test(settings[k] || "")) root.setProperty(THEME_VARS[k], settings[k]);
  });
  if (settingsMeta.fonts[settings.heading_font]) root.setProperty("--heading-font", settingsMeta.fonts[settings.heading_font]);
  if (settingsMeta.fonts[settings.body_font]) root.setProperty("--body-font", settingsMeta.fonts[settings.body_font]);
}

function ratesToText(obj) {
  return Object.keys(obj || {}).sort().map((k) => k + "=" + +(obj[k] * 100).toFixed(4)).join("\n");
}
function textToRates(t) {
  const out = {};
  t.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean).forEach((pair) => {
    const m = /^([A-Za-z]{2})\s*[=:]\s*([0-9.]+)\s*%?$/.exec(pair);
    if (!m) throw new Error('Tax rates: "' + pair + '" should look like WA=6.5');
    out[m[1].toUpperCase()] = parseFloat(m[2]) / 100;
  });
  return out;
}

function fieldInput(f, v) {
  const name = 'name="' + esc(f.key) + '"';
  switch (f.type) {
    case "textarea":
      return '<textarea ' + name + ' rows="5" maxlength="' + f.max + '">' + esc(v) + "</textarea>";
    case "color":
      return '<input type="color" ' + name + ' value="' + esc(v) + '">';
    case "font":
      return "<select " + name + ">" + f.options.map((o) =>
        '<option value="' + esc(o) + '"' + (o === v ? " selected" : "") + ">" + esc(o) + "</option>").join("") + "</select>";
    case "percent":
      return '<input ' + name + ' inputmode="decimal" value="' + esc(+(v * 100).toFixed(4)) + '">';
    case "money":
      return '<input ' + name + ' inputmode="decimal" value="' + esc((v / 100).toFixed(2)) + '">';
    case "rates":
      return '<textarea ' + name + ' rows="4">' + esc(ratesToText(v)) + "</textarea>";
    case "email":
      return '<input type="email" ' + name + ' value="' + esc(v) + '">';
    default:
      return '<input ' + name + ' maxlength="' + (f.max || 200) + '" value="' + esc(v) + '">';
  }
}

// Values as loaded into the form, so Save only sends what was changed.
// (Sending everything would pin every untouched field to today's default.)
let settingsLoaded = {};

async function openSettings() {
  const r = await apiGet("/admin/settings"); // includes private fields
  settingsLoaded = r.values;
  const groups = {};
  r.fields.forEach((f) => { (groups[f.group] = groups[f.group] || []).push(f); });
  document.getElementById("settingsFields").innerHTML = Object.keys(groups).map((g) =>
    '<fieldset class="settings-group"><legend>' + esc(g) + "</legend>" +
    groups[g].map((f) => '<label' + (f.type === "color" ? ' class="color-row"' : "") + ">" +
      esc(f.label) + " " + fieldInput(f, r.values[f.key]) + "</label>").join("") +
    "</fieldset>").join("");
  document.getElementById("settingsError").hidden = true;
  document.getElementById("settingsOverlay").hidden = false;
  checkContrast();
}

// Order-independent compare (tax rates come back as an object whose key
// order differs from the form's sorted text).
function sameValue(a, b) {
  const norm = (v) => (v && typeof v === "object" && !Array.isArray(v)
    ? JSON.stringify(Object.keys(v).sort().map((k) => [k, v[k]]))
    : JSON.stringify(v));
  return norm(a) === norm(b);
}

function readSettingsForm() {
  const form = document.getElementById("settingsForm");
  const out = {};
  settingsMeta.fields.forEach((f) => {
    const el = form.elements[f.key];
    if (!el) return;
    const v = el.value;
    if (f.type === "percent") out[f.key] = parseFloat(v) / 100;
    else if (f.type === "money") out[f.key] = Math.round(parseFloat(v) * 100);
    else if (f.type === "rates") out[f.key] = textToRates(v);
    else out[f.key] = v;
    if (sameValue(out[f.key], settingsLoaded[f.key])) delete out[f.key];
  });
  return out;
}

/* WCAG contrast (#33): warn (don't block) when theme colors make text hard
 * to read. Pairs: [text, background, minimum ratio, what it affects]. */
const CONTRAST_PAIRS = [
  ["color_ink", "color_paper", 4.5, "Body text on the background"],
  ["color_ink_soft", "color_paper", 4.5, "Soft text on the background"],
  ["color_paper", "color_accent", 4.5, "Button text on the accent color"],
  ["color_accent", "color_paper", 3, "Accent on the background"]
];
function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
function checkContrast() {
  const form = document.getElementById("settingsForm");
  form.querySelectorAll(".contrast-warn").forEach((el) => el.remove());
  CONTRAST_PAIRS.forEach(([fg, bg, min, what]) => {
    const a = form.elements[fg], b = form.elements[bg];
    if (!a || !b) return;
    const r = contrast(a.value, b.value);
    if (r < min) {
      const warn = document.createElement("span");
      warn.className = "contrast-warn";
      warn.setAttribute("role", "status");
      warn.textContent = what + " is hard to read (contrast " + r.toFixed(1) + ":1, aim for " + min + ":1).";
      a.closest("label").appendChild(warn);
    }
  });
}

async function saveSettings(ev) {
  ev.preventDefault();
  const errBox = document.getElementById("settingsError");
  errBox.hidden = true;
  try {
    await apiPut("/settings", readSettingsForm());
    await loadSettings();
    applySettings(); renderAll();
    document.getElementById("settingsOverlay").hidden = true;
  } catch (err) {
    errBox.textContent = err.message;
    errBox.hidden = false;
  }
}

async function resetTheme() {
  const patch = {};
  Object.keys(THEME_VARS).concat(["heading_font", "body_font"]).forEach((k) => { patch[k] = null; });
  await apiPut("/settings", patch);
  document.documentElement.removeAttribute("style");
  await loadSettings();
  applySettings(); renderAll();
  await openSettings();
}

/* ---------------- admin login / logout ---------------- */
function renderAll() { renderCats(); renderGrid(); renderCart(); refreshOrdersBadge(); refreshFeedbackBadge(); }

function openLogin() {
  document.getElementById("loginError").hidden = true;
  document.getElementById("loginForm").reset();
  document.getElementById("loginOverlay").hidden = false;
  document.getElementById("loginPassword").focus();
}

async function submitLogin(ev) {
  ev.preventDefault();
  const errBox = document.getElementById("loginError");
  try {
    await apiPost("/admin/login", { password: document.getElementById("loginPassword").value });
    admin = true;
    document.getElementById("loginOverlay").hidden = true;
    renderAll();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.hidden = false;
  }
}

async function logout() {
  try { await apiPost("/admin/logout", {}); } catch (e) { /* cookie cleared either way */ }
  admin = false;
  renderAll();
}
