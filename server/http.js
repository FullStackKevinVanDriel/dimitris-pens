/* Small helpers every route file uses. */
"use strict";

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
const httpError = (status, msg) => Object.assign(new Error(msg), { status });

module.exports = { wrap, httpError };
