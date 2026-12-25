/* Products and categories. */
"use strict";

const express = require("express");
const { pool, uid } = require("./db");
const auth = require("./auth");
const { wrap, httpError } = require("./http");
const { checkImage, productRow, PRODUCT_SELECT } = require("./messages");

const router = express.Router();
const requireAdmin = auth.requireAdmin;

/* ---------------- products ---------------- */
router.get(
  "/api/products",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      PRODUCT_SELECT + " ORDER BY p.sort_order, p.name",
    );
    res.json(rows.map(productRow));
  }),
);

router.post(
  "/api/products",
  requireAdmin,
  wrap(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || "")
      .trim()
      .slice(0, 120);
    const price_cents = Math.round(Number(b.price_cents));
    const inventory = Math.max(0, parseInt(b.inventory, 10) || 0);
    if (!name) throw httpError(422, "name required");
    if (!Number.isFinite(price_cents) || price_cents < 0)
      throw httpError(422, "price_cents must be >= 0");
    checkImage(b);
    if (b.category_id) {
      const { rows } = await pool.query(
        "SELECT id FROM categories WHERE id = $1",
        [b.category_id],
      );
      if (!rows.length) throw httpError(422, "unknown category_id");
    }
    const { rows: m } = await pool.query(
      "SELECT COALESCE(MAX(sort_order), -1) AS m FROM products",
    );
    const id = uid("p");
    await pool.query(
      `INSERT INTO products
     (id, name, description, price_cents, category_id, image_data_url, image_key, inventory, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        name,
        String(b.description || "").slice(0, 500),
        price_cents,
        b.category_id || null,
        b.image_data_url || null,
        b.image_key || null,
        inventory,
        Number(m[0].m) + 1,
      ],
    );
    const { rows: got } = await pool.query(
      PRODUCT_SELECT + " WHERE p.id = $1",
      [id],
    );
    res.status(201).json(productRow(got[0]));
  }),
);

router.put(
  "/api/products/reorder",
  requireAdmin,
  wrap(async (req, res) => {
    const order = (req.body || {}).order;
    if (!Array.isArray(order) || !order.every((id) => typeof id === "string"))
      throw httpError(422, "order must be an array of ids");
    if (new Set(order).size !== order.length)
      throw httpError(422, "order lists a pen more than once");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Lock every pen in id order first, so two saves at once queue instead of deadlocking.
      await client.query("SELECT 1 FROM products ORDER BY id FOR UPDATE");
      // Pens missing from the list (a stale page) keep their order after it.
      const { rows } = await client.query(
        "SELECT id FROM products ORDER BY sort_order, name",
      );
      const listed = new Set(order);
      const known = new Set(rows.map((r) => r.id));
      const full = order
        .filter((id) => known.has(id))
        .concat(rows.map((r) => r.id).filter((id) => !listed.has(id)));
      for (let i = 0; i < full.length; i++) {
        await client.query(
          "UPDATE products SET sort_order = $1 WHERE id = $2",
          [i, full[i]],
        );
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  }),
);

router.put(
  "/api/products/:id",
  requireAdmin,
  wrap(async (req, res) => {
    const { rows: cur } = await pool.query(
      "SELECT * FROM products WHERE id = $1",
      [req.params.id],
    );
    if (!cur.length) throw httpError(404, "not found");
    const c0 = cur[0],
      b = req.body || {};
    checkImage(b);
    const patch = {
      name:
        b.name !== undefined ? String(b.name).trim().slice(0, 120) : c0.name,
      description:
        b.description !== undefined
          ? String(b.description).slice(0, 500)
          : c0.description,
      price_cents:
        b.price_cents !== undefined
          ? Math.round(Number(b.price_cents))
          : c0.price_cents,
      category_id:
        b.category_id !== undefined ? b.category_id || null : c0.category_id,
      image_data_url:
        b.image_data_url !== undefined
          ? b.image_data_url || null
          : c0.image_data_url,
      image_key: b.image_key !== undefined ? b.image_key || null : c0.image_key,
      inventory:
        b.inventory !== undefined
          ? Math.max(0, parseInt(b.inventory, 10) || 0)
          : c0.inventory,
    };
    if (!patch.name) throw httpError(422, "name required");
    if (!Number.isFinite(patch.price_cents) || patch.price_cents < 0)
      throw httpError(422, "price_cents must be >= 0");
    if (patch.category_id) {
      const { rows } = await pool.query(
        "SELECT id FROM categories WHERE id = $1",
        [patch.category_id],
      );
      if (!rows.length) throw httpError(422, "unknown category_id");
    }
    if (b.image_key) patch.image_data_url = null; // icon clears photo
    if (b.image_data_url) patch.image_key = null; // photo clears icon
    await pool.query(
      `UPDATE products SET name=$1, description=$2, price_cents=$3, category_id=$4,
     image_data_url=$5, image_key=$6, inventory=$7 WHERE id=$8`,
      [
        patch.name,
        patch.description,
        patch.price_cents,
        patch.category_id,
        patch.image_data_url,
        patch.image_key,
        patch.inventory,
        c0.id,
      ],
    );
    const { rows: got } = await pool.query(
      PRODUCT_SELECT + " WHERE p.id = $1",
      [c0.id],
    );
    res.json(productRow(got[0]));
  }),
);

router.delete(
  "/api/products/:id",
  requireAdmin,
  wrap(async (req, res) => {
    const { rowCount } = await pool.query(
      "DELETE FROM products WHERE id = $1",
      [req.params.id],
    );
    if (!rowCount) throw httpError(404, "not found");
    res.json({ ok: true });
  }),
);

/* ---------------- categories ---------------- */
router.get(
  "/api/categories",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM categories ORDER BY sort_order, name",
    );
    const { rows: counts } = await pool.query(
      "SELECT category_id, COUNT(*)::int AS n FROM products GROUP BY category_id",
    );
    const byCat = Object.fromEntries(counts.map((c) => [c.category_id, c.n]));
    res.json(
      rows.map((c) => ({
        id: c.id,
        name: c.name,
        sort_order: c.sort_order,
        product_count: byCat[c.id] || 0,
      })),
    );
  }),
);

router.post(
  "/api/categories",
  requireAdmin,
  wrap(async (req, res) => {
    const name = String((req.body || {}).name || "")
      .trim()
      .slice(0, 60);
    if (!name) throw httpError(422, "name required");
    const { rows: m } = await pool.query(
      "SELECT COALESCE(MAX(sort_order), -1) AS m FROM categories",
    );
    const id = uid("c");
    try {
      await pool.query(
        "INSERT INTO categories (id, name, sort_order) VALUES ($1, $2, $3)",
        [id, name, Number(m[0].m) + 1],
      );
    } catch (e) {
      if (e.code === "23505") throw httpError(409, "category already exists");
      throw e;
    }
    res
      .status(201)
      .json({ id, name, sort_order: Number(m[0].m) + 1, product_count: 0 });
  }),
);

router.put(
  "/api/categories/:id",
  requireAdmin,
  wrap(async (req, res) => {
    const name = String((req.body || {}).name || "")
      .trim()
      .slice(0, 60);
    if (!name) throw httpError(422, "name required");
    try {
      const { rowCount } = await pool.query(
        "UPDATE categories SET name = $1 WHERE id = $2",
        [name, req.params.id],
      );
      if (!rowCount) throw httpError(404, "not found");
    } catch (e) {
      if (e.code === "23505") throw httpError(409, "category already exists");
      throw e;
    }
    res.json({ ok: true, id: req.params.id, name });
  }),
);

router.delete(
  "/api/categories/:id",
  requireAdmin,
  wrap(async (req, res) => {
    const { rowCount } = await pool.query(
      "DELETE FROM categories WHERE id = $1",
      [req.params.id],
    );
    if (!rowCount) throw httpError(404, "not found");
    res.json({ ok: true }); // products' category_id -> NULL via ON DELETE SET NULL
  }),
);

module.exports = router;
