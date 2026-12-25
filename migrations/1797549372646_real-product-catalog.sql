-- Up Migration
-- Swap the sample catalog for the real range (workbook Numbers tab, #75)
-- on shops that already seeded the samples. Every step is guarded by the
-- sample names, so a catalog edited by hand is left alone. Stock loads
-- at zero; Dimitri sets real counts in Admin before launch.
DELETE FROM products WHERE (id, name) IN (
  ('p1', 'The Meridian'), ('p2', 'Harbor & Pine'), ('p3', 'The Night Desk'),
  ('p4', 'Commuter Roller'), ('p5', 'Brass Daily'), ('p6', 'Cedar No. 2'),
  ('p7', 'The Draftsman')
);

UPDATE categories SET name = 'Magnetic Vertex' WHERE id = 'c1' AND name = 'Fountain Pens';
UPDATE categories SET name = 'Slim Line — Acrylic' WHERE id = 'c2' AND name = 'Rollerballs';
UPDATE categories SET name = 'Slim Line — Wood' WHERE id = 'c3' AND name = 'Pencils';

INSERT INTO products (id, name, description, price_cents, category_id, image_key, inventory, sort_order)
SELECT * FROM (VALUES
  ('p1', 'Magnetic Vertex (Gold)', 'Hand-turned rollerball with a magnetic cap and a gold finish.', 15500, 'c1', 'roller', 0, 0),
  ('p2', 'Magnetic Vertex (Chrome)', 'Hand-turned rollerball with a magnetic cap and a chrome finish.', 14000, 'c1', 'roller', 0, 1),
  ('p3', 'Magnetic Vertex (Other)', 'Hand-turned rollerball with a magnetic cap.', 13500, 'c1', 'roller', 0, 2),
  ('p4', 'Slim Line (Acrylic) - Gold', 'Slim Line ballpoint in acrylic with a gold finish.', 7900, 'c2', 'classic', 0, 3),
  ('p5', 'Slim Line (Acrylic) - Rose Gold', 'Slim Line ballpoint in acrylic with a rose gold finish.', 7500, 'c2', 'classic', 0, 4),
  ('p6', 'Slim Line (Acrylic) - Chrome', 'Slim Line ballpoint in acrylic with a chrome finish.', 6900, 'c2', 'classic', 0, 5),
  ('p7', 'Slim Line (Acrylic) - Black', 'Slim Line ballpoint in acrylic with a black finish.', 6500, 'c2', 'classic', 0, 6),
  ('p8', 'Slim Line (Wood) - Gold', 'Slim Line ballpoint in wood with a gold finish.', 5700, 'c3', 'pencil', 0, 7),
  ('p9', 'Slim Line (Wood) - Rose Gold', 'Slim Line ballpoint in wood with a rose gold finish.', 5500, 'c3', 'pencil', 0, 8),
  ('p10', 'Slim Line (Wood) - Chrome', 'Slim Line ballpoint in wood with a chrome finish.', 5000, 'c3', 'pencil', 0, 9),
  ('p11', 'Slim Line (Wood) - Black', 'Slim Line ballpoint in wood with a black finish.', 5000, 'c3', 'pencil', 0, 10)
) AS v(id, name, description, price_cents, category_id, image_key, inventory, sort_order)
WHERE EXISTS (SELECT 1 FROM categories WHERE id = 'c1' AND name = 'Magnetic Vertex')
ON CONFLICT (id) DO NOTHING;

-- Down Migration
-- Intentionally empty: never delete catalog data on rollback.
