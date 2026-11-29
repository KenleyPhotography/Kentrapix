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

export const adminPartners = Router();
export const publicPartners = Router();

// Liste admin : partenaires directs + photographes ayant un logo
adminPartners.get('/', async (_req, res) => {
  const [partners, photographers] = await Promise.all([
    query('SELECT id, name, website, COALESCE(hidden, false) AS hidden FROM site_partners ORDER BY created_at, id'),
    query(`SELECT u.id, COALESCE(NULLIF(u.sender_name, ''), u.name) AS name,
      COALESCE(p.portfolio_url, p.website, '') AS website,
      p.logo_key,
      CASE WHEN COALESCE(p.show_as_partner, true) THEN false ELSE true END AS hidden
      FROM users u JOIN photographer_profiles p ON p.staff_id = u.id
      WHERE u.active = 1 AND p.logo_key IS NOT NULL
      ORDER BY name`)
  ]);

  const items = [
    ...partners.map(p => ({
      id: p.id,
      name: p.name,
      website: p.website,
      hidden: Boolean(p.hidden),
      type: 'partner',
      typeLabel: 'Partenaire',
      logoUrl: `/api/public/partners/${p.id}/logo`
    })),
    ...photographers.map(ph => ({
      id: ph.id,
      name: ph.name,
      website: ph.website,
      hidden: Boolean(ph.hidden),
      type: 'photographer',
      typeLabel: 'Photographe',
      logoUrl: `/api/public/photographers/${ph.id}/logo`
    }))
  ];

  res.json({ partners: items });
});

// Ajouter un partenaire
adminPartners.post('/', upload.single('logo'), async (req, res) => {
  const { name, website } = details.parse(req.body);
  if (!req.file) throw httpError(400, 'Choisissez un logo.');
  let logo;
  try {
    logo = await sharp(req.file.buffer, { limitInputPixels: 25000000 }).rotate()
      .resize(600, 300, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch { throw httpError(400, 'Image invalide. Utilisez PNG, JPEG ou WebP.'); }
  const id = crypto.randomUUID();
  await query('INSERT INTO site_partners (id, name, website, logo, hidden) VALUES (?, ?, ?, ?, false)', [id, name, website, logo]);
  res.status(201).json({ id });
});

// Masquer ou afficher comme partenaire (toggle)
adminPartners.patch('/:id/toggle-mask', async (req, res) => {
  const id = req.params.id;
  // Vérifier d'abord si c'est un partenaire
  const [partner] = await query('SELECT id, hidden FROM site_partners WHERE id = ?', [id]);
  if (partner) {
    const nextHidden = !partner.hidden;
    await query('UPDATE site_partners SET hidden = ? WHERE id = ?', [nextHidden, id]);
    return res.json({ ok: true, hidden: nextHidden });
  }

  // Sinon vérifier si c'est un profil photographe
  const [profile] = await query('SELECT staff_id, show_as_partner FROM photographer_profiles WHERE staff_id = ?', [id]);
  if (profile) {
    const nextShow = !(profile.show_as_partner ?? true);
    await query('UPDATE photographer_profiles SET show_as_partner = ? WHERE staff_id = ?', [nextShow, id]);
    return res.json({ ok: true, hidden: !nextShow });
  }

  throw httpError(404, 'Logo introuvable.');
});

// Supprimer un partenaire ou retirer le logo
adminPartners.delete('/:id', async (req, res) => {
  const id = req.params.id;
  const partnerDel = await query('DELETE FROM site_partners WHERE id = ? RETURNING id', [id]);
  if (partnerDel.length) return res.json({ ok: true });

  const photoDel = await query('UPDATE photographer_profiles SET logo_key = NULL, show_as_partner = false WHERE staff_id = ? RETURNING staff_id', [id]);
  if (photoDel.length) return res.json({ ok: true });

  res.json({ ok: true });
});

// Liste publique des partenaires visibles
publicPartners.get('/', async (_req, res) => {
  const [partners, photographers] = await Promise.all([
    query('SELECT id, name, website FROM site_partners WHERE COALESCE(hidden, false) = false ORDER BY created_at, id'),
    query(`SELECT u.id, COALESCE(NULLIF(u.sender_name, ''), u.name) AS name,
      COALESCE(p.portfolio_url, p.website, '') AS website,
      p.logo_key
      FROM users u JOIN photographer_profiles p ON p.staff_id = u.id
      CROSS JOIN site_public_services settings
      WHERE settings.id = 1 AND u.active = 1 AND p.logo_key IS NOT NULL
        AND COALESCE(p.show_as_partner, true) = true
        AND settings.team_staff @> jsonb_build_array(u.id)
      ORDER BY name`)
  ]);

  const items = [
    ...partners.map(p => ({
      id: p.id,
      name: p.name,
      website: p.website,
      logo: `/api/public/partners/${p.id}/logo`,
      href: p.website || ''
    })),
    ...photographers.map(ph => ({
      id: ph.id,
      name: ph.name,
      website: ph.website,
      logo: `/api/public/photographers/${ph.id}/logo?v=${crypto.createHash('sha256').update(ph.logo_key).digest('hex').slice(0, 10)}`,
      href: `/photographes?id=${encodeURIComponent(ph.id)}`
    }))
  ];

  res.json({ partners: items });
});

// Obtenir le logo d'un partenaire
publicPartners.get('/:id/logo', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [row] = await query('SELECT logo FROM site_partners WHERE id = ?', [id]);
  if (!row) throw httpError(404, 'Logo introuvable.');
  res.set('Cache-Control', 'public, max-age=3600').type('png').send(row.logo);
});
