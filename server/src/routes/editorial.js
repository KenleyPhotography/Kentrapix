import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { query } from '../db.js';
import { httpError } from '../lib/errors.js';

export const adminEditorial = Router();
export const publicEditorial = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 8 } });
const url = z.string().trim().max(500).refine(v => !v || /^https?:\/\//i.test(v) && URL.canParse(v), 'Adresse http ou https requise.');
const settingsSchema = z.object({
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
  showBlog: 1, showProfiles: 1, showPartners: 0, showBrandLogo: 1,
};
const columns = 'id, title, category, excerpt, published, published_at, updated_at, cover IS NOT NULL AS has_cover';
const readingTime = "GREATEST(1, CEIL(cardinality(regexp_split_to_array(trim(body), '\\s+')) / 200.0))::int AS reading_minutes";
const getSettings = async () => ({ ...defaults, ...(await query('SELECT settings FROM site_editorial WHERE id = 1'))[0]?.settings });
adminEditorial.get('/settings', async (_req, res) => res.json({ settings: await getSettings() }));
publicEditorial.get('/settings', async (_req, res) => res.json({ settings: await getSettings() }));
adminEditorial.put('/settings', async (req, res) => {
  const settings = settingsSchema.parse(req.body);
  await query('UPDATE site_editorial SET settings = ?::jsonb WHERE id = 1', [JSON.stringify(settings)]);
  res.json({ settings });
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
