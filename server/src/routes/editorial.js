import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { httpError } from '../lib/errors.js';

export const adminEditorial = Router();
export const publicEditorial = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 8 } });
const MAX_CAROUSEL_PHOTOS = 10;
const url = z.string().trim().max(500).refine(v => !v || /^https?:\/\//i.test(v) && URL.canParse(v), 'Adresse http ou https requise.');
const carouselPhotoSchema = z.object({ altText: z.string().trim().min(1).max(160) });
const carouselOrderSchema = z.object({ ids: z.array(z.string().uuid()).max(MAX_CAROUSEL_PHOTOS) });
const settingsSchema = z.object({
  publicStats: z.record(z.enum(['clients', 'photographers', 'partners', 'satisfiedClients']), z.number().int().min(0).max(1000000000).nullable()).optional(),
  aboutTitle: z.string().trim().min(1).max(120), aboutText: z.string().trim().min(1).max(3000),
  email: z.union([z.literal(''), z.string().email().max(190)]),
  whatsapp: z.string().trim().regex(/^\+?[0-9 ()-]{0,30}$/),
  facebook: url, instagram: url,
  tiktok: url.optional().default(''),
  otherUrl: url, otherLabel: z.string().trim().max(40),
  communityUrl: url, communityText: z.string().trim().min(1).max(350),
  showBlog: z.union([z.boolean(), z.number(), z.string()]).optional().default(1),
  showProfiles: z.union([z.boolean(), z.number(), z.string()]).optional().default(1),
  showPartners: z.union([z.boolean(), z.number(), z.string()]).optional().default(0),
  showBrandLogo: z.union([z.boolean(), z.number(), z.string()]).optional().default(1),
}).passthrough();
const postSchema = z.object({
  title: z.string().trim().min(1).max(160), category: z.string().trim().min(1).max(60),
  excerpt: z.string().trim().min(1).max(350), body: z.string().trim().min(1).max(50000),
  published: z.enum(['0', '1']).transform(Number),
  removeCover: z.enum(['0', '1']).optional(),
});
const defaults = {
  aboutTitle: 'Les souvenirs passent. Les images restent.',
  aboutText: 'KentraPix rapproche les photographes et celles et ceux qui veulent garder une trace de leurs plus beaux moments. Explorez les portfolios, trouvez votre photographe et retrouvez vos souvenirs dans votre galerie privée.',
  email: 'kentrapix@gmail.com', whatsapp: '50935022418',
  facebook: 'https://www.facebook.com/profile.php?id=61596986912457',
  instagram: 'https://www.instagram.com/kentrapix1?evlk=MWlidWpzMGhvMzNjaA==',
  tiktok: 'https://www.tiktok.com/@kentrapix1?_r=1&_t=ZS-9BmvXZdRJRp',
  otherUrl: '', otherLabel: '', communityUrl: 'https://chat.whatsapp.com/CbVOx78brFwCzzuZl2AyRS?s=cl&p=a&iam=2',
  communityText: 'Un espace pour celles et ceux qui aiment la photographie. Découvrez les coulisses, échangez et gardez le lien avec KentraPix.',
  showBlog: 1, showProfiles: 1, showPartners: 1, showBrandLogo: 1,
};
const columns = 'id, title, category, excerpt, published, published_at, updated_at, cover IS NOT NULL AS has_cover';
const readingTime = "GREATEST(1, CEIL(cardinality(regexp_split_to_array(trim(body), '\\s+')) / 200.0))::int AS reading_minutes";
const getSettings = async () => ({ ...defaults, ...(await query('SELECT settings FROM site_editorial WHERE id = 1'))[0]?.settings });
export const publicCarouselSql = `SELECT id, caption AS "altText", position FROM site_carousel WHERE hidden = false ORDER BY position, created_at, id`;
adminEditorial.get('/settings', async (_req, res) => res.json({ settings: await getSettings() }));
publicEditorial.get('/settings', async (_req, res) => res.json({ settings: await getSettings() }));
adminEditorial.put('/settings', async (req, res) => {
  const settings = settingsSchema.parse(req.body);
  await query('UPDATE site_editorial SET settings = ?::jsonb WHERE id = 1', [JSON.stringify(settings)]);
  res.json({ settings });
});
adminEditorial.get('/carousel', async (_req, res) => {
  const photos = await query('SELECT id, caption AS "altText", position FROM site_carousel ORDER BY position, created_at, id');
  res.json({ photos });
});
adminEditorial.get('/carousel/:id/image', async (req, res) => {
  const [photo] = await query('SELECT image FROM site_carousel WHERE id = ?', [z.string().uuid().parse(req.params.id)]);
  if (!photo?.image) throw httpError(404, 'Photo introuvable.');
  res.set('Cache-Control', 'private, no-store').type('webp').send(photo.image);
});
adminEditorial.post('/carousel', upload.single('image'), async (req, res) => {
  if (!req.file) throw httpError(400, 'Choisissez une image à ajouter.');
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(req.file.mimetype)) {
    throw httpError(400, 'Utilisez une image PNG, JPEG ou WebP.');
  }
  const { altText } = carouselPhotoSchema.parse(req.body);
  const [{ count }] = await query('SELECT COUNT(*)::int AS count FROM site_carousel');
  if (count >= MAX_CAROUSEL_PHOTOS) throw httpError(400, `Le carrousel est limité à ${MAX_CAROUSEL_PHOTOS} photos.`);
  let image;
  try {
    const source = sharp(req.file.buffer, { limitInputPixels: 25000000 });
    const metadata = await source.metadata();
    if (!['png', 'jpeg', 'webp'].includes(metadata.format)) throw new Error('Format d’image non pris en charge.');
    image = await source
      .rotate()
      .resize(1920, 1080, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer();
  } catch {
    throw httpError(400, 'Image invalide. Utilisez une image PNG, JPEG ou WebP.');
  }
  const id = crypto.randomUUID();
  const [photo] = await query(`INSERT INTO site_carousel (id, image, caption, position)
    VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM site_carousel))
    RETURNING id, caption AS "altText", position`, [id, image, altText]);
  res.status(201).json({ photo });
});
adminEditorial.put('/carousel/order', async (req, res) => {
  const { ids } = carouselOrderSchema.parse(req.body);
  if (new Set(ids).size !== ids.length) throw httpError(400, 'La liste des photos contient des doublons.');
  const current = await query('SELECT id FROM site_carousel ORDER BY position, created_at, id');
  if (ids.length !== current.length || ids.some(id => !current.some(photo => photo.id === id))) {
    throw httpError(400, 'La liste des photos ne correspond plus au carrousel.');
  }
  await transaction(async ({ execute }) => {
    for (const [position, id] of ids.entries()) {
      await execute('UPDATE site_carousel SET position = ? WHERE id = ?', [position, id]);
    }
  });
  res.json({ ok: true });
});
adminEditorial.put('/carousel/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { altText } = carouselPhotoSchema.parse(req.body);
  const [photo] = await query(`UPDATE site_carousel SET caption = ?
    WHERE id = ? RETURNING id, caption AS "altText", position`, [altText, id]);
  if (!photo) throw httpError(404, 'Photo introuvable.');
  res.json({ photo });
});
adminEditorial.delete('/carousel/:id', async (req, res) => {
  const rows = await query('DELETE FROM site_carousel WHERE id = ? RETURNING id', [z.string().uuid().parse(req.params.id)]);
  if (!rows.length) throw httpError(404, 'Photo introuvable.');
  res.status(204).end();
});
publicEditorial.get('/carousel', async (_req, res) => res.json({ photos: await query(publicCarouselSql) }));
publicEditorial.get('/carousel/:id/image', async (req, res) => {
  const [photo] = await query('SELECT image FROM site_carousel WHERE id = ? AND hidden = false', [z.string().uuid().parse(req.params.id)]);
  if (!photo?.image) throw httpError(404, 'Photo introuvable.');
  res.set('Cache-Control', 'no-store').type('webp').send(photo.image);
});
adminEditorial.get('/posts', async (_req, res) => res.json({ posts: await query(`SELECT ${columns} FROM blog_posts ORDER BY created_at DESC, id`) }));
adminEditorial.get('/posts/:id/cover', async (req, res) => {
  const [row] = await query('SELECT cover FROM blog_posts WHERE id = ?', [z.string().uuid().parse(req.params.id)]);
  if (!row?.cover) throw httpError(404, 'Image introuvable.');
  res.set('Cache-Control', 'private, no-store').type('webp').send(row.cover);
});
adminEditorial.get('/posts/:id', async (req, res) => {
  const [post] = await query(`SELECT ${columns}, body FROM blog_posts WHERE id = ?`, [z.string().uuid().parse(req.params.id)]);
  if (!post) throw httpError(404, 'Article introuvable.');
  res.json({ post });
});
async function savePost(req, res) {
  const post = postSchema.parse(req.body);
  const id = req.params.id ? z.string().uuid().parse(req.params.id) : crypto.randomUUID();
  let cover = null;
  if (req.file) {
    try { cover = await sharp(req.file.buffer, { limitInputPixels: 25000000 }).rotate().resize(1600, 1000, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer(); }
    catch { throw httpError(400, 'Image invalide. Utilisez PNG, JPEG ou WebP.'); }
  }
  const values = [post.title, post.category, post.excerpt, post.body, post.published, cover];
  if (req.params.id) {
    const rows = await query(`UPDATE blog_posts SET title = ?, category = ?, excerpt = ?, body = ?, published = ?,
      cover = CASE WHEN ?::bytea IS NOT NULL THEN ?::bytea WHEN ? = '1' THEN NULL ELSE cover END,
      published_at = CASE WHEN ? = 1 THEN COALESCE(published_at, now()) ELSE published_at END, updated_at = now()
      WHERE id = ? RETURNING id`, [...values, cover, post.removeCover || '0', post.published, id]);
    if (!rows.length) throw httpError(404, 'Article introuvable.');
  } else {
    await query(`INSERT INTO blog_posts (title, category, excerpt, body, published, cover, published_at, id)
      VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN now() ELSE NULL END, ?)`, [...values, post.published, id]);
  }
  res.status(req.params.id ? 200 : 201).json({ id });
}
adminEditorial.post('/posts', upload.single('cover'), savePost);
adminEditorial.put('/posts/:id', upload.single('cover'), savePost);
adminEditorial.patch('/posts/:id/publish', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const published = Number(req.body.published) === 1 ? 1 : 0;
  await query(`UPDATE blog_posts SET published = ?, published_at = CASE WHEN ? = 1 THEN COALESCE(published_at, now()) ELSE published_at END, updated_at = now() WHERE id = ?`, [published, published, id]);
  res.json({ ok: true, published });
});
adminEditorial.delete('/posts/:id', async (req, res) => {
  await query('DELETE FROM blog_posts WHERE id = ?', [z.string().uuid().parse(req.params.id)]);
  res.json({ ok: true });
});
publicEditorial.get('/posts', async (_req, res) => res.json({ posts: await query(`SELECT ${columns}, ${readingTime} FROM blog_posts WHERE published = 1 ORDER BY published_at DESC, id LIMIT 100`) }));
publicEditorial.get('/posts/:id/cover', async (req, res) => {
  const [row] = await query('SELECT cover FROM blog_posts WHERE id = ? AND published = 1', [z.string().uuid().parse(req.params.id)]);
  if (!row?.cover) throw httpError(404, 'Image introuvable.');
  res.set('Cache-Control', 'public, max-age=300').type('webp').send(row.cover);
});
publicEditorial.get('/posts/:id', async (req, res) => {
  const [post] = await query(`SELECT ${columns}, body FROM blog_posts WHERE id = ? AND published = 1`, [z.string().uuid().parse(req.params.id)]);
  if (!post) throw httpError(404, 'Article introuvable.');
  res.json({ post });
});

// Anonymous browser identifiers are hashed; no IP address is stored.
let engagementReady;
function ensureEngagement() {
  if (!engagementReady) engagementReady = query(`CREATE TABLE IF NOT EXISTS blog_engagement (
    post_id uuid NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
    visitor_hash text NOT NULL, liked boolean NOT NULL DEFAULT false,
    PRIMARY KEY (post_id, visitor_hash)
  )`).catch(error => { engagementReady = null; throw error; });
  return engagementReady;
}
adminEditorial.get('/engagement', async (_req, res) => {
  await ensureEngagement();
  const posts = await query(`SELECT p.id, p.title, COUNT(e.visitor_hash)::int AS views,
    COUNT(e.visitor_hash) FILTER (WHERE e.liked)::int AS likes
    FROM blog_posts p LEFT JOIN blog_engagement e ON e.post_id = p.id
    GROUP BY p.id ORDER BY p.created_at DESC`);
  res.set('Cache-Control', 'no-store').json({ posts });
});
publicEditorial.post('/posts/:id/engagement', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = z.object({ visitor: z.string().uuid(), liked: z.boolean().optional() }).parse(req.body);
  const [post] = await query('SELECT id FROM blog_posts WHERE id = ? AND published = 1', [id]);
  if (!post) throw httpError(404, 'Article introuvable.');
  await ensureEngagement();
  const hash = crypto.createHash('sha256').update(id + ':' + input.visitor).digest('hex');
  await query(`INSERT INTO blog_engagement (post_id, visitor_hash, liked) VALUES (?, ?, ?)
    ON CONFLICT (post_id, visitor_hash) DO UPDATE SET liked = CASE WHEN ? THEN EXCLUDED.liked ELSE blog_engagement.liked END`,
    [id, hash, input.liked === true, input.liked !== undefined]);
  res.set('Cache-Control', 'no-store').json({ ok: true });
});

let commentsReady;
function ensureComments() {
  if (!commentsReady) commentsReady = query(`CREATE TABLE IF NOT EXISTS blog_comments (
    id uuid PRIMARY KEY, post_id uuid NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
    name text NOT NULL, message text NOT NULL, rating integer NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5), created_at timestamptz NOT NULL DEFAULT now()
  )`).catch(error => { commentsReady = null; throw error; });
  return commentsReady.then(() => query('ALTER TABLE blog_comments ADD COLUMN IF NOT EXISTS rating integer NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5)'));
}
publicEditorial.get('/posts/:id/comments', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await ensureComments();
  const comments = await query(`SELECT c.id, c.name, c.message, c.rating, c.created_at FROM blog_comments c
    JOIN blog_posts p ON p.id = c.post_id WHERE p.id = ? AND p.published = 1
    ORDER BY c.created_at DESC, c.id LIMIT 100`, [id]);
  res.set('Cache-Control', 'no-store').json({ comments });
});
publicEditorial.post('/posts/:id/comments', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const data = z.object({ name: z.string().trim().min(1).max(80), message: z.string().trim().min(1).max(2000), rating: z.coerce.number().int().min(1).max(5) }).parse(req.body);
  await ensureComments();
  const commentId = crypto.randomUUID();
  const rows = await query(`INSERT INTO blog_comments (id, post_id, name, message, rating)
    SELECT ?, id, ?, ?, ? FROM blog_posts WHERE id = ? AND published = 1
    RETURNING id, name, message, rating, created_at`, [commentId, data.name, data.message, data.rating, id]);
  if (!rows.length) throw httpError(404, 'Article introuvable.');
  res.status(201).json({ comment: rows[0] });
});
adminEditorial.delete('/comments/:id', async (req, res) => {
  await ensureComments();
  await query('DELETE FROM blog_comments WHERE id = ?', [z.string().uuid().parse(req.params.id)]);
  res.json({ ok: true });
});

adminEditorial.get('/comments', async (_req, res) => {
  await ensureComments();
  const comments = await query(`SELECT c.id, c.message, c.created_at, p.title FROM blog_comments c JOIN blog_posts p ON p.id = c.post_id ORDER BY c.created_at DESC LIMIT 200`);
  res.set('Cache-Control', 'no-store').json({ comments });
});
