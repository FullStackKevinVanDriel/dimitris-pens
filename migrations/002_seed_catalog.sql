-- Up Migration
-- Starter catalog: the real range from the workbook's Numbers tab (#75).
-- Only inserts into an empty shop (no categories yet), so it never
-- touches a live catalog. Stock counts are starter values; the swap
-- migration for existing shops loads the same pens with zero stock for
-- Dimitri to set in Admin.
INSERT INTO categories (id, name, sort_order)
SELECT * FROM (VALUES
  ('c1', 'Magnetic Vertex', 0),
  ('c2', 'Slim Line — Acrylic', 1),
  ('c3', 'Slim Line — Wood', 2)
) AS v(id, name, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM categories);

INSERT INTO products (id, name, description, price_cents, category_id, image_key, inventory, sort_order)
SELECT * FROM (VALUES
  ('p1', 'Magnetic Vertex (Gold)', 'Hand-turned rollerball with a magnetic cap and a gold finish.', 15500, 'c1', 'roller', 4, 0),
  ('p2', 'Magnetic Vertex (Chrome)', 'Hand-turned rollerball with a magnetic cap and a chrome finish.', 14000, 'c1', 'roller', 2, 1),
  ('p3', 'Magnetic Vertex (Other)', 'Hand-turned rollerball with a magnetic cap.', 13500, 'c1', 'roller', 1, 2),
  ('p4', 'Slim Line (Acrylic) - Gold', 'Slim Line ballpoint in acrylic with a gold finish.', 7900, 'c2', 'classic', 9, 3),
  ('p5', 'Slim Line (Acrylic) - Rose Gold', 'Slim Line ballpoint in acrylic with a rose gold finish.', 7500, 'c2', 'classic', 6, 4),
  ('p6', 'Slim Line (Acrylic) - Chrome', 'Slim Line ballpoint in acrylic with a chrome finish.', 6900, 'c2', 'classic', 12, 5),
  ('p7', 'Slim Line (Acrylic) - Black', 'Slim Line ballpoint in acrylic with a black finish.', 6500, 'c2', 'classic', 3, 6),
  ('p8', 'Slim Line (Wood) - Gold', 'Slim Line ballpoint in wood with a gold finish.', 5700, 'c3', 'pencil', 3, 7),
  ('p9', 'Slim Line (Wood) - Rose Gold', 'Slim Line ballpoint in wood with a rose gold finish.', 5500, 'c3', 'pencil', 3, 8),
  ('p10', 'Slim Line (Wood) - Chrome', 'Slim Line ballpoint in wood with a chrome finish.', 5000, 'c3', 'pencil', 3, 9),
  ('p11', 'Slim Line (Wood) - Black', 'Slim Line ballpoint in wood with a black finish.', 5000, 'c3', 'pencil', 3, 10)
) AS v(id, name, description, price_cents, category_id, image_key, inventory, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM products)
  AND EXISTS (SELECT 1 FROM categories WHERE id = 'c1');

-- Down Migration
-- Intentionally empty: never delete catalog data on rollback.
