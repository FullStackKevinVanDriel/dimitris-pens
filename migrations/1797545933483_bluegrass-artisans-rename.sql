-- Brand rename (#73): Bluegrass Artisans LLC. Update stored site settings
-- that still hold the old defaults; rows Dimitri has edited himself are
-- left alone except the footer line, where only the name part changes.
UPDATE site_settings
   SET value = '"Bluegrass Artisans LLC"'
 WHERE key = 'shop_name' AND value = '"Dimitris Pens"';

UPDATE site_settings
   SET value = '"Bluegrass Artisans LLC — Fine Writing Instruments"'
 WHERE key = 'page_title' AND value = '"Dimitris Pens — Fine Writing Instruments"';

UPDATE site_settings
   SET value = to_jsonb(replace(value::text, 'Dimitris Pens', 'Bluegrass Artisans LLC'))
 WHERE key = 'footer_address' AND value::text LIKE '%Dimitris Pens%';
