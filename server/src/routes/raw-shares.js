import { Router } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { query } from '../db.js';
import { config } from '../config.js';
import { httpError } from '../lib/errors.js';
import { requireStudio } from '../middleware/auth.js';
import { putFile, readFile, readStream, removeKeys } from '../lib/storage.js';
import { isRawName, rawJpeg } from '../lib/raw.js';

export const staffRawShares = Router();
staffRawShares.use(requireStudio);

const uploadRaw = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, path.join(config.storageDir, 'tmp')),
    filename: (_req, _file, cb) => cb(null, crypto.randomUUID()),
  }),
  limits: { fileSize: 250 * 1024 * 1024, files: 1 },
});

// Liste des RAW reçus et envoyés
staffRawShares.get('/', async (req, res) => {
  const userId = req.user.id;
  const isOwner = req.user.role === 'owner';

  const [received, sent, photographers] = await Promise.all([
    query(`SELECT s.id, s.filename, s.file_size AS "fileSize", s.note, s.created_at AS "createdAt",
      s.preview_key IS NOT NULL AS "hasPreview", s.recipient_id AS "recipientId",
      COALESCE(NULLIF(u_from.sender_name, ''), u_from.name) AS "senderName",
      u_to.name AS "recipientName"
      FROM raw_photo_shares s
      JOIN users u_from ON u_from.id = s.sender_id
      LEFT JOIN users u_to ON u_to.id = s.recipient_id
      WHERE (s.recipient_id = ? OR s.recipient_id IS NULL OR ? = true)
      ORDER BY s.created_at DESC LIMIT 100`, [userId, isOwner]),

    query(`SELECT s.id, s.filename, s.file_size AS "fileSize", s.note, s.created_at AS "createdAt",
      s.preview_key IS NOT NULL AS "hasPreview", s.recipient_id AS "recipientId",
      u_to.name AS "recipientName"
      FROM raw_photo_shares s
      LEFT JOIN users u_to ON u_to.id = s.recipient_id
      WHERE s.sender_id = ?
      ORDER BY s.created_at DESC LIMIT 100`, [userId]),

    query(`SELECT id, COALESCE(NULLIF(sender_name, ''), name) AS name
      FROM users
      WHERE role IN ('owner', 'admin') AND active = 1 AND id <> ?
      ORDER BY name`, [userId]),
  ]);

  res.set('Cache-Control', 'private, no-store').json({ received, sent, photographers });
});

// Envoi d'un fichier RAW
staffRawShares.post('/', uploadRaw.single('file'), async (req, res) => {
  if (!req.file) throw httpError(400, 'Fichier RAW requis.');

  const filename = req.file.originalname;
  const raw = isRawName(filename);
  const size = req.file.size;
  const id = crypto.randomUUID();
  const recipientId = req.body.recipientId ? String(req.body.recipientId).trim() : null;
  const note = req.body.note ? String(req.body.note).trim().slice(0, 1000) : null;

  const storageKey = `raw-shares/${id}/${filename}`;
  let previewKey = null;

  try {
    // 1. Sauvegarde du fichier RAW original
    await putFile(storageKey, req.file.path, 'application/octet-stream');

    // 2. Extraction de l'aperçu JPEG intégré au RAW ou génération miniature
    try {
      if (raw) {
        const extracted = await rawJpeg(req.file.path);
        if (extracted?.data) {
          const thumb = await sharp(extracted.data)
            .rotate()
            .resize(900, 900, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 84 })
            .toBuffer();
          previewKey = `raw-previews/${id}.jpg`;
          await putFile(previewKey, thumb, 'image/jpeg');
        }
      } else if (/^image\//.test(req.file.mimetype)) {
        const thumb = await sharp(req.file.path)
          .rotate()
          .resize(900, 900, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 84 })
          .toBuffer();
        previewKey = `raw-previews/${id}.jpg`;
        await putFile(previewKey, thumb, 'image/jpeg');
      }
    } catch (err) {
      console.error('Erreur extraction aperçu RAW :', err);
    }

    // 3. Enregistrement en base de données
    await query(`INSERT INTO raw_photo_shares (id, sender_id, recipient_id, filename, file_size, storage_key, preview_key, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.user.id, recipientId || null, filename, size, storageKey, previewKey, note]);

    // 4. Notification automatique dans le salon des photographes
    const mb = (size / 1024 / 1024).toFixed(1);
    const authorName = req.user.sender_name || req.user.name;
    const bodyNotice = `📸 Nouveau fichier RAW partagé : ${filename} (${mb} Mo)${note ? ` · Note : ${note}` : ''}`;
    await query('INSERT INTO photographer_messages (id, author_id, body) VALUES (?, ?, ?)',
      [crypto.randomUUID(), req.user.id, bodyNotice]).catch(() => {});

    res.status(201).json({ id, ok: true });
  } finally {
    await fs.unlink(req.file.path).catch(() => {});
  }
});

// Téléchargement du fichier RAW original
staffRawShares.get('/:id/download', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [share] = await query(`SELECT storage_key, filename, file_size, sender_id, recipient_id
    FROM raw_photo_shares WHERE id = ?`, [id]);

  if (!share) throw httpError(404, 'Fichier RAW introuvable.');

  const canAccess = req.user.role === 'owner'
    || share.sender_id === req.user.id
    || share.recipient_id === req.user.id
    || !share.recipient_id;

  if (!canAccess) throw httpError(403, 'Accès non autorisé à ce fichier.');

  const safeName = share.filename.replace(/["\r\n]/g, '_');
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(share.filename)}`,
    'Content-Length': share.file_size,
    'Cache-Control': 'private, no-store',
  });

  const stream = await readStream(share.storage_key);
  stream.pipe(res);
});

// Aperçu image du fichier RAW
staffRawShares.get('/:id/preview', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [share] = await query('SELECT preview_key FROM raw_photo_shares WHERE id = ?', [id]);

  if (!share?.preview_key) return res.status(404).end();

  try {
    const buf = await readFile(share.preview_key);
    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=86400',
    }).send(buf);
  } catch {
    res.status(404).end();
  }
});

// Suppression d'un partage RAW
staffRawShares.delete('/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [share] = await query('SELECT storage_key, preview_key, sender_id FROM raw_photo_shares WHERE id = ?', [id]);

  if (!share) throw httpError(404, 'Fichier RAW introuvable.');
  if (share.sender_id !== req.user.id && req.user.role !== 'owner') {
    throw httpError(403, 'Suppression réservée à l’auteur ou au propriétaire.');
  }

  await removeKeys([share.storage_key, share.preview_key]);
  await query('DELETE FROM raw_photo_shares WHERE id = ?', [id]);

  res.json({ ok: true });
});
