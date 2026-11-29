import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { query } from '../db.js';
import { httpError } from '../lib/errors.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2 } });
const details = z.object({
  name: z.string().trim().min(1).max(100),
  website: z.string().trim().max(500).default('').refine(value => !value || /^https?:\/\//i.test(value) && URL.canParse(value), 'Adresse http ou https requise.'),
});
const list = () => query('SELECT id, name, website FROM site_partners ORDER BY created_at, id');
export const adminPartners = Router();
export const publicPartners = Router();
adminPartners.get('/', async (_req, res) => res.json({ partners: await list() }));
adminPartners.post('/', upload.single('logo'), async (req, res) => {
  const { name, website } = details.parse(req.body);
  if (!req.file) throw httpError(400, 'Choisissez un logo.');
  let logo;
  try {
    logo = await sharp(req.file.buffer, { limitInputPixels: 25000000 }).rotate()
      .resize(600, 300, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch { throw httpError(400, 'Image invalide. Utilisez PNG, JPEG ou WebP.'); }
  const id = crypto.randomUUID();
  await query('INSERT INTO site_partners (id, name, website, logo) VALUES (?, ?, ?, ?)', [id, name, website, logo]);
  res.status(201).json({ id });
});
adminPartners.delete('/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await query('DELETE FROM site_partners WHERE id = ?', [id]);
  res.json({ ok: true });
});
publicPartners.get('/', async (_req, res) => res.json({ partners: await list() }));
publicPartners.get('/:id/logo', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [row] = await query('SELECT logo FROM site_partners WHERE id = ?', [id]);
  if (!row) throw httpError(404, 'Logo introuvable.');
  res.set('Cache-Control', 'public, max-age=3600').type('png').send(row.logo);
});
