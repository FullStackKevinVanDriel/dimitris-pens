/* The built-in footer line is the Kentucky address (#72). No server needed. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const line = "Bluegrass Artisans LLC · 825 S. Atcher St., Radcliff, KY 40160";
for (const p of ["server/settings.js", "server/public/index.html"]) {
  const text = read(p);
  assert(text.includes(line), p + " has the Kentucky footer line");
  assert(!/Olympia|Inkwell/.test(text), p + " no longer names Olympia");
}
console.log("ok — footer defaults show the Kentucky address");
