import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { query } from '../db.js';
import { httpError } from '../lib/errors.js';

const uuid = z.string().uuid();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 2 } });
export const carouselDetails = z.object({ caption: z.string().trim().max(200).default(''), position: z.coerce.number().int().min(0).max(9999).default(0) });
const photo = row => ({ ...row, src: `/api/public/carousel/${row.id}/image` });

export function createCarouselRouters(runQuery = query) {
const query = runQuery;
const adminCarousel = Router();
const publicCarousel = Router();
adminCarousel.get('/', async (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ photos: (await query('SELECT id, caption, position, hidden FROM site_carousel ORDER BY position, created_at, id')).map(photo) });
});
adminCarousel.post('/', upload.single('photo'), async (req, res) => {
  const { caption, position } = carouselDetails.parse(req.body);
  if (!req.file) throw httpError(400, 'Choisissez une photo.');
  let image;
  try {
    image = await sharp(req.file.buffer, { limitInputPixels: 40000000 }).rotate().resize(1920, 1440, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch { throw httpError(400, 'Image invalide. Utilisez PNG, JPEG ou WebP.'); }
  const id = crypto.randomUUID();
  await query('INSERT INTO site_carousel (id, caption, position, image) VALUES (?, ?, ?, ?)', [id, caption, position, image]);
  res.status(201).json({ id });
});
adminCarousel.patch('/:id', async (req, res) => {
  const data = z.object({ caption: z.string().trim().max(200).optional(), position: z.number().int().min(0).max(9999).optional(), hidden: z.boolean().optional() }).strict().parse(req.body);
  const rows = await query(`UPDATE site_carousel SET caption = COALESCE(?, caption), position = COALESCE(?, position), hidden = COALESCE(?, hidden) WHERE id = ? RETURNING id`, [data.caption ?? null, data.position ?? null, data.hidden ?? null, uuid.parse(req.params.id)]);
  if (!rows.length) throw httpError(404, 'Photo introuvable.');
  res.json({ ok: true });
});
adminCarousel.delete('/:id', async (req, res) => {
  await query('DELETE FROM site_carousel WHERE id = ?', [uuid.parse(req.params.id)]);
  res.json({ ok: true });
});
publicCarousel.get('/', async (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ photos: (await query('SELECT id, caption, position FROM site_carousel WHERE hidden = false ORDER BY position, created_at, id')).map(photo) });
});
publicCarousel.get('/:id/image', async (req, res) => {
  const [row] = await query('SELECT image FROM site_carousel WHERE id = ? AND hidden = false', [uuid.parse(req.params.id)]);
  if (!row) throw httpError(404, 'Photo introuvable.');
  res.set('Cache-Control', 'no-store').type('webp').send(row.image);
});
adminCarousel.get('/:id/image', async (req, res) => {
  const [row] = await query('SELECT image FROM site_carousel WHERE id = ?', [uuid.parse(req.params.id)]);
  if (!row) throw httpError(404, 'Photo introuvable.');
  res.set('Cache-Control', 'no-store').type('webp').send(row.image);
});
return { adminCarousel, publicCarousel };
}
export const { adminCarousel, publicCarousel } = createCarouselRouters();
