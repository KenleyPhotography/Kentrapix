import { subscriptionAllows } from '../lib/public-tracking.js';
import { professionSchema, PHOTO_CATEGORIES, GRAPHIC_CATEGORIES, portfolioCategories } from '../lib/professions.js';
import { publicPartners } from './partners.js';
import { publicCarousel } from './carousel.js';
import { publicFeedback } from './portfolio-feedback.js';
import { publicEditorial } from './editorial.js';
import { mapSettings } from '../lib/booking.js';
import { publicServices, publicPhotographers } from '../lib/public-services.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { httpError } from '../lib/errors.js';
import { uuid } from '../lib/data.js';
import { audit } from '../lib/audit.js';
import { config } from '../config.js';
import { githubReady, deleteFile, readFile as readLegacyPhoto } from '../lib/github.js';
import { isRemote, putFile, readFile, removeKeys } from '../lib/storage.js';
import { isRawName, rawJpeg } from '../lib/raw.js';

export const CATEGORIES = [...PHOTO_CATEGORIES, ...GRAPHIC_CATEGORIES];
const MAX_FILES = 12;

// Photos en mémoire le temps de les réduire ; rien n'est écrit sur le disque du serveur.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: MAX_FILES, fields: 5 } });
const mapPhoto = (r) => ({ id: r.id, category: r.category, src: `/portfolio-media/${r.file}`, createdAt: r.created_at });

// ---------- Studio (propriétaire) ----------
export const staffPortfolio = Router();
const profileDefaults = { profession: 'photographer', bio: '', location: '', phone: '', email: '', instagram: '', website: '', portfolioUrl: '', facebook: '', otherLinks: [] };
const portraitUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 2, fields: 0 } })
  .fields([{ name: 'photo', maxCount: 1 }, { name: 'source', maxCount: 1 }]);
staffPortfolio.get('/profile/photo', async (req, res) => {
  const [profile] = await query('SELECT logo_key FROM photographer_profiles WHERE staff_id = ?', [req.user.id]);
  if (!profile?.logo_key?.startsWith('photographer-logos/')) throw httpError(404, 'Aucune photo publique.');
  res.set('Cache-Control', 'private, no-store').type('image/png').send(await readFile(profile.logo_key));
});
staffPortfolio.get('/profile/photo/source', async (req, res) => {
  const [profile] = await query('SELECT source_photo_key, source_photo_mime FROM photographer_profiles WHERE staff_id = ?', [req.user.id]);
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!profile?.source_photo_key?.startsWith('photographer-sources/') || !allowedTypes.has(profile.source_photo_mime)) {
    throw httpError(404, 'Aucune photo source disponible.');
  }
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
    .type(profile.source_photo_mime).send(await readFile(profile.source_photo_key));
});
staffPortfolio.get('/profile/card-photo', async (req, res) => {
  const [profile] = await query('SELECT card_photo_key FROM photographer_profiles WHERE staff_id = ?', [req.user.id]);
  if (!profile?.card_photo_key?.startsWith('photographer-cards/')) throw httpError(404, 'Aucune photo de carte.');
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
    .type('image/jpeg').send(await readFile(profile.card_photo_key));
});
staffPortfolio.put('/profile/photo', portraitUpload, async (req, res) => {
  const cropped = req.files?.photo?.[0], source = req.files?.source?.[0];
  if (!cropped || !source) throw httpError(400, 'Envoyez la photo recadrée et sa source originale.');
  let portrait, card, sourceMime, sourceExtension;
  try {
    const [sourceMeta, croppedMeta] = await Promise.all([
      sharp(source.buffer, { limitInputPixels: 40_000_000 }).metadata(),
      sharp(cropped.buffer, { limitInputPixels: 40_000_000 }).metadata(),
    ]);
    const mimeTypes = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
    const extensions = { jpeg: 'jpg', png: 'png', webp: 'webp' };
    if (!mimeTypes[sourceMeta.format] || !mimeTypes[croppedMeta.format]
      || !croppedMeta.width || !croppedMeta.height
      || Math.abs(croppedMeta.width / croppedMeta.height - 16 / 9) > 0.01) throw new Error('format');
    sourceMime = mimeTypes[sourceMeta.format];
    sourceExtension = extensions[sourceMeta.format];
    [portrait, card] = await Promise.all([
      sharp(source.buffer, { limitInputPixels: 40_000_000 }).rotate().resize(720, 1280, { fit: 'cover' }).png().toBuffer(),
      sharp(cropped.buffer, { limitInputPixels: 40_000_000 }).rotate().resize(1280, 720, { fit: 'cover' })
        .jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer(),
    ]);
  } catch { throw httpError(400, 'Image illisible. Utilisez un JPEG, PNG ou WebP de 5 Mo maximum.'); }
  const id = crypto.randomUUID();
  const keys = {
    portrait: `photographer-logos/${req.user.id}-${id}.png`,
    card: `photographer-cards/${req.user.id}-${id}.jpg`,
    source: `photographer-sources/${req.user.id}-${id}.${sourceExtension}`,
  };
  const [previous] = await query('SELECT card_photo_key, source_photo_key FROM photographer_profiles WHERE staff_id = ?', [req.user.id]);
  const uploaded = [];
  try {
    for (const [key, buffer, contentType] of [
      [keys.portrait, portrait, 'image/png'],
      [keys.card, card, 'image/jpeg'],
      [keys.source, source.buffer, sourceMime],
    ]) {
      await putFile(key, buffer, contentType);
      uploaded.push(key);
    }
    await query(`INSERT INTO photographer_profiles (staff_id, logo_key, card_photo_key, source_photo_key, source_photo_mime)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (staff_id) DO UPDATE SET logo_key = EXCLUDED.logo_key, card_photo_key = EXCLUDED.card_photo_key,
        source_photo_key = EXCLUDED.source_photo_key, source_photo_mime = EXCLUDED.source_photo_mime`,
    [req.user.id, keys.portrait, keys.card, keys.source, sourceMime]);
  } catch (error) {
    await removeKeys(uploaded);
    throw error;
  }
  await removeKeys([
    previous?.card_photo_key?.startsWith('photographer-cards/') ? previous.card_photo_key : null,
    previous?.source_photo_key?.startsWith('photographer-sources/') ? previous.source_photo_key : null,
  ]);
  audit(req, 'public_profile.photo', { entity: 'photographer_profile', entityId: req.user.id });
  const version = Date.now();
  res.json({
    photo: `/api/admin/portfolio/profile/photo?v=${version}`,
    cardPhoto: `/api/admin/portfolio/profile/card-photo?v=${version}`,
    source: `/api/admin/portfolio/profile/photo/source?v=${version}`,
  });
});
const publicLink = z.string().trim().max(250).refine(value => value === '' || /^https?:\/\//i.test(value) && URL.canParse(value), 'Utilisez une adresse http ou https.');
staffPortfolio.put('/profile', async (req, res) => {
  const profile = z.object({
    profession: professionSchema.optional(),
    published: z.boolean().optional(),
    facebook: publicLink.optional(),
    otherLinks: z.array(z.object({ label: z.string().trim().min(1).max(40), url: publicLink.refine(value => value !== '', 'Ajoutez une adresse.') }).strict()).max(3).optional(),
    bio: z.string().trim().max(700),
    location: z.string().trim().max(100),
    phone: z.string().trim().max(40).regex(/^[+0-9 .()-]*$/).optional(),
    email: z.union([z.literal(''), z.string().email().max(190)]).optional(),
    instagram: z.string().trim().regex(/^@?[A-Za-z0-9._]{0,30}$/).transform(value => value.replace(/^@/, '')).optional(),
    website: z.string().trim().max(250).refine(value => value === '' || /^https?:\/\//i.test(value) && URL.canParse(value), 'Utilisez une adresse http ou https.').optional(),
    portfolioUrl: z.string().trim().max(250).refine(value => value === '' || /^https?:\/\//i.test(value) && URL.canParse(value), 'Utilisez une adresse http ou https.').optional(),
  }).strict().parse(req.body);
  const [saved] = await query(`INSERT INTO photographer_profiles
    (staff_id, bio, location, public_phone, public_email, instagram, website, portfolio_url, facebook, other_links, profession)
    VALUES (?, ?, ?, COALESCE(?, ''), COALESCE(?, ''), COALESCE(?, ''), COALESCE(?, ''), COALESCE(?, ''), COALESCE(?, ''), COALESCE(?::jsonb, '[]'::jsonb), COALESCE(?, 'photographer'))
    ON CONFLICT (staff_id) DO UPDATE SET bio = EXCLUDED.bio, location = EXCLUDED.location,
      public_phone = COALESCE(?, photographer_profiles.public_phone),
      public_email = COALESCE(?, photographer_profiles.public_email),
      instagram = COALESCE(?, photographer_profiles.instagram),
      website = COALESCE(?, photographer_profiles.website),
      portfolio_url = COALESCE(?, photographer_profiles.portfolio_url),
      facebook = COALESCE(?, photographer_profiles.facebook),
      other_links = COALESCE(?::jsonb, photographer_profiles.other_links),
      profession = COALESCE(?, photographer_profiles.profession)
    RETURNING profession, bio, location, public_phone AS phone, public_email AS email, instagram, website, portfolio_url AS "portfolioUrl", facebook, other_links AS "otherLinks"`,
  [req.user.id, profile.bio, profile.location, profile.phone ?? null, profile.email ?? null,
    profile.instagram ?? null, profile.website ?? null, profile.portfolioUrl ?? null, profile.facebook ?? null, profile.otherLinks === undefined ? null : JSON.stringify(profile.otherLinks), profile.profession ?? null, profile.phone ?? null, profile.email ?? null,
    profile.instagram ?? null, profile.website ?? null, profile.portfolioUrl ?? null, profile.facebook ?? null, profile.otherLinks === undefined ? null : JSON.stringify(profile.otherLinks), profile.profession ?? null]);
  res.json({ profile: saved });
});

staffPortfolio.put('/packages', async (req, res) => {
  const { packages } = z.object({ packages: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    price: z.number().int().min(0).max(10000000),
    currency: z.enum(['HTG', 'USD']),
    description: z.string().trim().max(400),
  }).strict()).max(12) }).strict().parse(req.body);
  await query(`INSERT INTO photographer_profiles (staff_id, packages) VALUES (?, ?::jsonb)
    ON CONFLICT (staff_id) DO UPDATE SET packages = EXCLUDED.packages`, [req.user.id, JSON.stringify(packages)]);
  res.json({ packages });
});

staffPortfolio.get('/', async (req, res) => {
  const rows = await query('SELECT id, category, file, created_at FROM portfolio_photos WHERE staff_id = ? ORDER BY created_at DESC', [req.user.id]).catch(() => null);
  const [profile] = await query('SELECT profession, bio, location, public_phone AS phone, public_email AS email, instagram, website, portfolio_url AS "portfolioUrl", facebook, other_links AS "otherLinks", packages, logo_key, card_photo_key, source_photo_key FROM photographer_profiles WHERE staff_id = ?', [req.user.id]);
  const [staff] = await query('SELECT portfolio_photo_limit FROM users WHERE id = ?', [req.user.id]);
  const profilePhoto = profile?.logo_key ? '/api/admin/portfolio/profile/photo' : null;
  const cardPhoto = profile?.card_photo_key ? '/api/admin/portfolio/profile/card-photo' : null;
  const profilePhotoSource = profile?.source_photo_key ? '/api/admin/portfolio/profile/photo/source' : null;
  if (profile) {
    delete profile.logo_key;
    delete profile.card_photo_key;
    delete profile.source_photo_key;
  }
  res.json({
    photoLimit: staff.portfolio_photo_limit, profile: profile || profileDefaults, profilePhoto, cardPhoto, profilePhotoSource,
    packages: profile?.packages || [], ready: isRemote, tableReady: rows !== null, categories: portfolioCategories(profile?.profession), photos: (rows || []).map(mapPhoto),
  });
});

staffPortfolio.post('/', upload.array('photos', MAX_FILES), async (req, res) => {
  if (!isRemote) throw httpError(503, 'Le stockage du portfolio n’est pas configuré.');
  const { category } = z.object({ category: z.enum(CATEGORIES) }).parse(req.body);
  const files = req.files || [];
  if (!files.length) throw httpError(400, 'Choisissez au moins une photo.');
  const added = [];
  const uploaded = [];
  try {
    await transaction(async (conn) => {
      const [[staff]] = await conn.execute('SELECT portfolio_photo_limit FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      const [[usage]] = await conn.execute('SELECT COUNT(*)::int AS count FROM portfolio_photos WHERE staff_id = ?', [req.user.id]);
      const remaining = Math.max(0, staff.portfolio_photo_limit - usage.count);
      if (files.length > remaining) throw httpError(409, `Limite du portfolio atteinte. Places restantes : ${remaining}.`);
      for (const f of files) {
        const raw = isRawName(f.originalname);
        if (!raw && !/^image\//.test(f.mimetype)) throw httpError(400, `« ${f.originalname} » n’est pas une image.`);
        // RAW (NEF, CR2, ARW…) : on travaille sur le JPEG pleine taille que l’appareil a enregistré dedans.
        const source = raw ? (await rawJpeg(f.buffer))?.data : f.buffer;
        if (!source) throw httpError(400, `« ${f.originalname} » : aucune image lisible dans ce fichier RAW.`);
        // Réduction : 2048 px max, JPEG haute qualité (le dépôt et la bande passante restent raisonnables).
        const buf = await sharp(source).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 86, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer();
        const id = crypto.randomUUID();
        const file = `${id}.jpg`;
        const key = `portfolios/${req.user.id}/${file}`;
        uploaded.push(key);
        await putFile(key, buf, 'image/jpeg').catch((err) => { console.error('Portfolio R2 :', err.name); throw httpError(502, 'Envoi impossible pour le moment. Réessayez dans un instant.'); });
        await conn.execute('INSERT INTO portfolio_photos (id, staff_id, category, file, storage_key) VALUES (?, ?, ?, ?, ?)', [id, req.user.id, category, file, key]);
        added.push({ id, category, src: `/portfolio-media/${file}` });
      }
    });
  } catch (error) {
    await removeKeys(uploaded);
    throw error;
  }
  audit(req, 'portfolio.add', { entity: 'portfolio', details: { category, count: added.length } });
  res.status(201).json({ photos: added });
});

staffPortfolio.delete('/:id', async (req, res) => {
  const [row] = await query('SELECT * FROM portfolio_photos WHERE id = ? AND staff_id = ?', [uuid.parse(req.params.id), req.user.id]);
  if (!row) throw httpError(404, 'Photo introuvable.');
  if (!row.storage_key && githubReady()) await deleteFile(row.file, row.sha).catch((err) => { console.error('Portfolio :', err.message); throw httpError(502, 'Suppression impossible pour le moment. Réessayez dans un instant.'); });
  await query('DELETE FROM portfolio_photos WHERE id = ?', [row.id]);
  if (row.storage_key) await removeKeys([row.storage_key]);
  audit(req, 'portfolio.delete', { entity: 'portfolio', entityId: row.id });
  res.status(204).end();
});

// ---------- Public ----------
export const publicPortfolio = Router();
publicPortfolio.use('/partners', publicPartners);
publicPortfolio.use('/carousel', publicCarousel);
publicPortfolio.use('/portfolio-feedback', publicFeedback);
publicPortfolio.use('/editorial', publicEditorial);

export const publicStatisticsSql = `SELECT
  (SELECT COUNT(*)::int FROM users WHERE role = 'client') AS clients,
  (SELECT COUNT(*)::int
    FROM users u CROSS JOIN site_public_services settings
    WHERE settings.id = 1 AND settings.team_staff @> jsonb_build_array(u.id)
      AND u.active = 1 AND u.role IN ('owner', 'admin')
      AND (u.role = 'owner' OR ${subscriptionAllows('u.id')})) AS photographers,
  ((SELECT COUNT(*)::int FROM site_partners WHERE COALESCE(hidden, false) = false)
    + (SELECT COUNT(*)::int
      FROM users u JOIN photographer_profiles p ON p.staff_id = u.id
      WHERE u.active = 1 AND p.logo_key IS NOT NULL AND COALESCE(p.show_as_partner, true) = true)) AS partners,
  (SELECT COUNT(DISTINCT r.client_id)::int
    FROM reviews r
    WHERE r.is_public = 1 AND r.public_consent_at IS NOT NULL
      AND r.moderation_status = 'approved' AND r.rating >= 4
      AND r.comment IS NOT NULL AND BTRIM(r.comment) <> '') AS "satisfiedClients"`;

publicPortfolio.get('/statistics', async (_req, res) => {
  const [stats] = await query(publicStatisticsSql);
  const [editorial] = await query('SELECT settings FROM site_editorial WHERE id = 1');
  const overrides = editorial?.settings?.publicStats || {};
  for (const key of ['clients', 'photographers', 'partners', 'satisfiedClients']) {
    if (Number.isSafeInteger(overrides[key]) && overrides[key] >= 0) stats[key] = overrides[key];
  }
  res.set('Cache-Control', 'public, max-age=300').json({
    stats: {
      clients: Number(stats.clients),
      photographers: Number(stats.photographers),
      partners: Number(stats.partners),
      satisfiedClients: Number(stats.satisfiedClients),
    },
  });
});

// Photos ajoutées depuis le studio (le portfolio les affiche avec celles de kenleyelysee.com).
publicPortfolio.get('/portfolio', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!(await publicServices()).portfolio_enabled) return res.status(404).json({ error: 'Portfolio indisponible.' });
  const rows = await query(`SELECT photo.id, photo.category, photo.file, photo.created_at
    FROM portfolio_photos photo JOIN users u ON u.id = photo.staff_id
    CROSS JOIN site_public_services settings
    WHERE settings.id = 1 AND u.active = 1 AND (u.role = 'owner' OR ${subscriptionAllows('u.id')}) AND (u.role = 'owner' OR (u.role = 'admin' AND settings.team_staff @> jsonb_build_array(u.id)))
    ORDER BY photo.created_at DESC`);
  res.json({ photos: rows.map(mapPhoto) });
});

// Photos R2 et anciens fichiers GitHub : vérifier la visibilité avant chaque réponse.
const mediaLimiter = rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: 'draft-7', legacyHeaders: false });
const cache = new Map(); // petites photos gardées en mémoire (évite de rappeler GitHub)
const CACHE_MAX = 40;
export const portfolioMedia = [mediaLimiter, async (req, res) => {
  const file = req.params.file;
  if (!/^[0-9a-f-]{36}\.jpg$/.test(file)) return res.status(404).end();
  // Seulement les photos enregistrées : un visiteur ne peut pas faire appeler GitHub avec des noms inventés.
  const [known] = await query(`SELECT photo.storage_key FROM portfolio_photos photo
    JOIN users u ON u.id = photo.staff_id
    CROSS JOIN site_public_services settings
    WHERE settings.id = 1 AND photo.file = ? AND (u.id = ? OR (u.active = 1 AND (u.role = 'owner' OR ${subscriptionAllows('u.id')}) AND
      (u.role = 'owner' OR (u.role = 'admin' AND settings.team_staff @> jsonb_build_array(u.id)))))`, [file, req.user?.id || null]);
  if (!known) return res.status(404).end();
  let buf = cache.get(file);
  if (!buf) {
    if (known.storage_key && !isRemote) return res.status(404).end();
    if (!known.storage_key && !githubReady()) return res.status(404).end();
    try {
      buf = known.storage_key ? await readFile(known.storage_key) : await readLegacyPhoto(file);
    } catch (error) {
      if (error.$metadata?.httpStatusCode === 404 || error.name === 'NoSuchKey') return res.status(404).end();
      throw error;
    }
    if (!buf) return res.status(404).end();
    cache.set(file, buf);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }).send(buf);
}];

publicPortfolio.get('/photographers/:id/logo', mediaLimiter, async (req, res) => {
  const [row] = await query(`SELECT p.logo_key FROM users u JOIN photographer_profiles p ON p.staff_id = u.id CROSS JOIN site_public_services settings
    WHERE settings.id = 1 AND u.id = ? AND u.active = 1 AND u.role IN ('owner', 'admin')
      AND settings.team_staff @> jsonb_build_array(u.id) AND (u.role = 'owner' OR ${subscriptionAllows('u.id')})`, [uuid.parse(req.params.id)]);
  if (!row?.logo_key?.startsWith('photographer-logos/')) return res.status(404).end();
  let image;
  try { image = await readFile(row.logo_key); }
  catch (error) {
    if (error.code === 'ENOENT' || error.$metadata?.httpStatusCode === 404) return res.status(404).end();
    throw error;
  }
  res.set('Cache-Control', 'private, no-store').type('image/png').send(image);
});

publicPortfolio.get('/photographers/:id/card-photo', mediaLimiter, async (req, res) => {
  const [row] = await query(`SELECT p.card_photo_key FROM users u JOIN photographer_profiles p ON p.staff_id = u.id CROSS JOIN site_public_services settings
    WHERE settings.id = 1 AND u.id = ? AND u.active = 1 AND u.role IN ('owner', 'admin')
      AND settings.team_staff @> jsonb_build_array(u.id) AND (u.role = 'owner' OR ${subscriptionAllows('u.id')})`, [uuid.parse(req.params.id)]);
  if (!row?.card_photo_key?.startsWith('photographer-cards/')) return res.status(404).end();
  let image;
  try { image = await readFile(row.card_photo_key); }
  catch (error) {
    if (error.code === 'ENOENT' || error.$metadata?.httpStatusCode === 404) return res.status(404).end();
    throw error;
  }
  res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }).send(image);
});

publicPortfolio.get('/photographers', async (req, res) => {
  const id = req.query.id === undefined ? null : uuid.parse(req.query.id);
  const [{ portfolio_enabled }, bookable, profiles] = await Promise.all([
    publicServices(), publicPhotographers(),
    query(`SELECT u.id, COALESCE(NULLIF(BTRIM(u.sender_name), ''), u.name) AS name, u.name AS full_name, COALESCE(p.bio, '') AS bio, COALESCE(p.location, '') AS location,
      COALESCE(p.profession, 'photographer') AS profession, p.public_phone AS phone, p.public_email AS email, p.instagram, p.website, p.portfolio_url, p.facebook, p.other_links, p.packages, p.logo_key, p.card_photo_key,
      review_stats.rating AS review_rating, review_stats.review_count, row_to_json(booking) AS booking_settings
      FROM users u LEFT JOIN photographer_profiles p ON p.staff_id = u.id
      LEFT JOIN booking_settings booking ON booking.staff_id = u.id
      LEFT JOIN LATERAL (
        SELECT ROUND(AVG(visible_reviews.rating)::numeric, 1) AS rating, COUNT(*)::int AS review_count FROM (
        SELECT r.rating FROM reviews r
        WHERE r.staff_id = u.id AND r.is_public = 1 AND r.public_consent_at IS NOT NULL
          AND r.moderation_status = 'approved' AND r.rating >= 4
          AND r.comment IS NOT NULL AND BTRIM(r.comment) <> ''
        UNION ALL
        SELECT r.rating FROM portfolio_reviews r WHERE r.staff_id = u.id AND r.public_consent = true AND r.hidden = false
        ) AS visible_reviews
      ) review_stats ON TRUE
      CROSS JOIN site_public_services settings
      WHERE settings.id = 1 AND settings.team_staff @> jsonb_build_array(u.id)
      AND u.active = 1 AND u.role IN ('owner', 'admin')
      AND (u.role = 'owner' OR ${subscriptionAllows('u.id')}) AND (?::varchar IS NULL OR u.id = ?) ORDER BY name, u.id`, [id, id]),
  ]);
  if (id && !profiles.length) throw httpError(404, 'Profil introuvable.');
  const photos = portfolio_enabled && profiles.length ? await query(`SELECT * FROM (
    SELECT id, staff_id, category, file, created_at,
      row_number() OVER (PARTITION BY staff_id ORDER BY created_at DESC, id) AS position
    FROM portfolio_photos
    WHERE staff_id = ANY(?::varchar[])
  ) AS ranked WHERE (?::boolean OR position = 1) ORDER BY position`, [profiles.map(profile => profile.id), !!id]) : [];
  const photosByStaff = new Map();
  for (const photo of photos) {
    if (!photosByStaff.has(photo.staff_id)) photosByStaff.set(photo.staff_id, []);
    photosByStaff.get(photo.staff_id).push(mapPhoto(photo));
  }
  const eligible = new Set(bookable.map(person => person.id));
  const photographers = await Promise.all(profiles.map(async profile => {
    const bookable = eligible.has(profile.id);
    const settings = mapSettings(profile.booking_settings);
    const photos = photosByStaff.get(profile.id) || [];
    return {
      id: profile.id, name: profile.name, bio: profile.bio, location: profile.location, profession: profile.profession,
      fullName: profile.full_name !== profile.name ? profile.full_name : null,
      specialties: [...new Set(profile.profession === 'graphic_designer' ? photos.map(photo => photo.category) : profile.booking_settings ? settings.sessionTypes : photos.map(photo => photo.category))],
      logo: profile.logo_key ? `/api/public/photographers/${profile.id}/logo?v=${crypto.createHash('sha256').update(profile.logo_key).digest('hex').slice(0, 12)}` : null,
      cardPhoto: profile.card_photo_key ? `/api/public/photographers/${profile.id}/card-photo?v=${crypto.createHash('sha256').update(profile.card_photo_key).digest('hex').slice(0, 12)}` : null,
      rating: Number(profile.review_count) ? Number(profile.review_rating) : null,
      reviewCount: Number(profile.review_count || 0),
      ...(id ? { phone: profile.phone, email: profile.email, instagram: profile.instagram, website: profile.website, portfolioUrl: profile.portfolio_url, facebook: profile.facebook || '', otherLinks: profile.other_links || [], packages: profile.packages || [] } : {}),
      bookable, available: settings.enabled, photos,
    };
  }));
  res.set('Cache-Control', 'no-store').json({ photographers });
});
