INSERT INTO site_carousel (id, caption, image, position, created_at)
SELECT id, alt_text, image, position, created_at FROM site_carousel_photos
ON CONFLICT (id) DO NOTHING;
