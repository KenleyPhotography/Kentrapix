import { subscriptionAllows } from '../lib/public-tracking.js';
import { recipientWhere, recipientParams, matchesContractRecipient, linkDocumentRecipient } from '../lib/client-records.js';
import { requireRole } from '../middleware/auth.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { httpError } from '../lib/errors.js';
import { uuid } from '../lib/data.js';
import { audit } from '../lib/audit.js';
import { pushLater } from '../lib/push.js';
import { sendMail } from '../lib/mailer.js';
import { sendPrivate } from '../lib/storage.js';
import { contractEmail } from '../lib/emails.js';
import { accountScope, clientScope } from '../lib/scope.js';
import { studioToday } from '../lib/booking.js';
import { CONTRACT_SELECT, mapContract, contractUrl, newContractToken, bodyHash, unsignedBookings, parseChoices } from '../lib/contracts.js';




export const staffContracts = Router();

const PNG = 'data:image/png;base64,';
const pngData = z.string().max(150_000, 'Signature trop lourde.').startsWith(PNG, 'Signature invalide.').refine((v) => {
  const png = Buffer.from(v.slice(PNG.length), 'base64');
  return png.length >= 300 && png.subarray(0, 4).toString('hex') === '89504e47';
}, 'Dessinez votre signature dans le cadre.');
const mySignature = async (userId) => (await query('SELECT contract_signature FROM users WHERE id = ?', [userId]))[0]?.contract_signature || null;


staffContracts.get('/signature', async (req, res) => {
  res.json({ signature: await mySignature(req.user.id) });
});
staffContracts.put('/signature', async (req, res) => {
  const { signature } = z.object({ signature: pngData }).parse(req.body);
  await query('UPDATE users SET contract_signature = ? WHERE id = ?', [signature, req.user.id]);
  res.json({ signature });
});

async function loadContract(req, id, kind = 'photo') {
  const [row] = await query(`${CONTRACT_SELECT} WHERE c.id = ? AND c.staff_id = ? AND c.kind = ?`, [uuid.parse(id), req.user.id, kind]);
  if (!row) throw httpError(404, 'Contrat introuvable.');
  return row;
}


staffContracts.get('/', async (req, res) => {
  const [rows, missing, templates] = await Promise.all([
    query(`${CONTRACT_SELECT} WHERE c.staff_id = ? AND c.kind = 'photo' ORDER BY c.created_at DESC`, [req.user.id]),
    unsignedBookings(req.user.id, studioToday()),
    query("SELECT id, name, body FROM contract_templates WHERE staff_id = ? AND kind = 'photo' ORDER BY name", [req.user.id]),
  ]);
  res.json({
    mySignature: await mySignature(req.user.id),
    templates,
    contracts: rows.map(mapContract),
    unsigned: missing.map((b) => ({
      bookingId: b.id, day: String(b.day).slice(0, 10), start: b.start_time, sessionType: b.session_type, clientId: b.client_id, clientName: b.client_name,
      hasPending: rows.some((c) => c.client_id === b.client_id && c.status === 'pending'),
    })),
  });
});


const subjectRule = z.string().trim().max(120, 'Objet trop long (120 caractères max).');

const createSchema = z.object({
  appointments: z.array(z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v),
    start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    durationMin: z.number().int().min(1).max(1440)
  })).max(30).optional().default([]),
  clientId: uuid.optional(),

  guest: z.object({
    name: z.string().trim().min(2, 'Entrez le nom de la personne.').max(80),
    phone: z.string().trim().max(40).optional().default(''),
    email: z.union([z.literal(''), z.string().trim().toLowerCase().email('E-mail invalide.').max(190)]).optional().default(''),
  }).optional(),
  bookingId: z.union([uuid, z.literal('')]).optional().transform((v) => v || null),
  subject: subjectRule.optional().default(''),
  title: z.string().trim().min(1, 'Le titre du contrat est obligatoire.').max(200),
  body: z.string().trim().min(30, 'Le contrat est trop court.').max(20000, 'Le contrat est trop long (20 000 caractères max).'),
});

staffContracts.post('/', async (req, res) => {
  const data = createSchema.parse(req.body);
  if (!data.clientId && !data.guest) throw httpError(400, 'Choisissez un client ou entrez le nom de la personne.');
  if (!data.clientId) {
    data.clientId = await linkDocumentRecipient(req.user.id, data.guest.email, query);
    if (!data.clientId) throw httpError(400, 'Créez d’abord le compte client avec cette adresse e-mail, puis sélectionnez-le pour lui envoyer un contrat à signer.');
  }
  if (data.clientId) {
    const [as, ap] = accountScope(req);
    const [cs, cp] = clientScope(req);
    const [client] = await query(`SELECT u.id FROM users u WHERE u.id = ? AND ${cs} AND ${as}`, [data.clientId, ...cp, ...ap]);
    if (!client) throw httpError(404, 'Client introuvable.');
  }
  if (data.bookingId && data.clientId) {
    const [b] = await query('SELECT id FROM bookings WHERE id = ? AND staff_id = ? AND client_id = ?', [data.bookingId, req.user.id, data.clientId]);
    if (!b) throw httpError(404, 'Rendez-vous introuvable pour ce client.');
  }

  const signature = await mySignature(req.user.id);
  const id = crypto.randomUUID();
  const slots = data.appointments;
  if (new Set(slots.map(x => x.day + x.start)).size !== slots.length) throw httpError(400, 'Date en double.');
  const sortedSlots = slots.map(x => ({ time: Date.parse(x.day + 'T' + x.start + ':00Z'), duration: x.durationMin * 60000 })).sort((a,b) => a.time-b.time);
  if (sortedSlots.some((slot,index) => index > 0 && slot.time < sortedSlots[index-1].time + sortedSlots[index-1].duration)) throw httpError(409, 'Les rendez-vous se chevauchent.');
  await transaction(async conn => {
    await conn.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    for (const slot of slots) {
      const [conflicts] = await conn.execute(`SELECT id FROM bookings WHERE staff_id = ? AND day = ? AND status IN ('pending','confirmed','proposed') AND start_time < (?::time + ? * interval '1 minute') AND (start_time + duration_min * interval '1 minute') > ?::time`, [req.user.id, slot.day, slot.start, slot.durationMin, slot.start]);
      if (conflicts.length) throw httpError(409, 'Un rendez-vous occupe deja ce creneau.');
    }
    await conn.execute(
    `INSERT INTO contracts (id, staff_id, client_id, guest_name, guest_phone, guest_email, booking_id, subject, title, body, public_token, staff_signature, staff_signed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${signature ? 'CURRENT_TIMESTAMP' : 'NULL'})`,
    [id, req.user.id, data.clientId || null, data.clientId ? null : data.guest.name, data.clientId ? null : data.guest.phone || null, data.clientId ? null : data.guest.email || null,
      data.clientId ? data.bookingId : null, data.subject || null, data.title, data.body + (data.appointments.length ? '\n\nRendez-vous reserves :\n' + data.appointments.map(x => x.day + ' a ' + x.start + ' (' + x.durationMin + ' min)').join('\n') : ''), newContractToken(), signature],
  );
    for (const slot of slots) {
      await conn.execute(`INSERT INTO bookings (id, staff_id, client_id, guest_name, guest_phone, guest_email, day, start_time, duration_min, session_type, note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')`,
        [crypto.randomUUID(), req.user.id, data.clientId || null, data.clientId ? null : data.guest.name, data.clientId ? null : data.guest.phone || null, data.clientId ? null : data.guest.email || null, slot.day, slot.start, slot.durationMin, data.subject || data.title, 'Contrat : ' + id]);
    }
  });
  audit(req, 'contract.create', { entity: 'contract', entityId: id, details: { client: data.clientId || 'hors système' } });
  res.status(201).json({ contract: mapContract(await loadContract(req, id)) });
});


const sheetSchema = z.object({
  company: z.string().trim().max(120),
  siteType: z.string().trim().max(60),
  domain: z.string().trim().max(120),
  pages: z.string().trim().max(30),
  languages: z.string().trim().max(60),
  features: z.array(z.string().trim().max(90)).max(40),
  price: z.string().trim().max(40),
  deposit: z.string().trim().max(40),
  hosting: z.string().trim().max(40),
  maintenance: z.string().trim().max(40),
  hostingPlan: z.string().trim().max(120),
  delay: z.string().trim().max(30),
  launch: z.string().trim().max(40),
  revisions: z.string().trim().max(20),
  warranty: z.string().trim().max(20),
  content: z.string().trim().max(200),
  training: z.string().trim().max(200),
  notes: z.string().trim().max(300),
}).partial();


const webClientSchema = z.object({
  name: z.string().trim().min(2, 'Entrez le nom du client.').max(80),
  phone: z.string().trim().max(40).optional().default(''),
  email: z.union([z.literal(''), z.string().trim().toLowerCase().email('E-mail invalide.').max(190)]).optional().default(''),
});



const templateSchema = z.object({
  name: z.string().trim().min(1, 'Donnez un nom au modèle.').max(80),
  body: z.string().trim().min(30, 'Le modèle est trop court.').max(20000),
});


function mountCommon(r, kind) {
  r.post('/templates', async (req, res) => {
    const data = templateSchema.parse(req.body);
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM contract_templates WHERE staff_id = ? AND kind = ?', [req.user.id, kind]);
    if (Number(n) >= 30) throw httpError(400, '30 modèles maximum : supprimez-en un d’abord.');
    const id = crypto.randomUUID();
    await query('INSERT INTO contract_templates (id, staff_id, kind, name, body) VALUES (?, ?, ?, ?, ?)', [id, req.user.id, kind, data.name, data.body]);
    res.status(201).json({ template: { id, name: data.name, body: data.body } });
  });
  r.put('/templates/:id', async (req, res) => {
    const data = templateSchema.parse(req.body);
    const done = await query('UPDATE contract_templates SET name = ?, body = ? WHERE id = ? AND staff_id = ? AND kind = ?', [data.name, data.body, uuid.parse(req.params.id), req.user.id, kind]);
    if (!done.affectedRows) throw httpError(404, 'Modèle introuvable.');
    res.json({ template: { id: req.params.id, name: data.name, body: data.body } });
  });
  r.delete('/templates/:id', async (req, res) => {
    const done = await query('DELETE FROM contract_templates WHERE id = ? AND staff_id = ? AND kind = ?', [uuid.parse(req.params.id), req.user.id, kind]);
    if (!done.affectedRows) throw httpError(404, 'Modèle introuvable.');
    res.status(204).end();
  });


  r.patch('/:id', async (req, res) => {
    const row = await loadContract(req, req.params.id, kind);
    if (row.status === 'signed') throw httpError(400, 'Ce contrat est déjà signé : il ne peut plus être modifié.');
    const data = z.object({
      subject: subjectRule.optional(),
      title: createSchema.shape.title.optional(),
      body: createSchema.shape.body.optional(),
      sheet: sheetSchema.optional(),
      client: webClientSchema.optional(),
      cancelled: z.boolean().optional(),
    }).parse(req.body);
    const web = kind === 'web';
    const clientId = web && data.client ? await linkDocumentRecipient(req.user.id, data.client.email, query) : row.client_id;
    if (web && data.client && !clientId) throw httpError(400, 'Choisissez l’adresse e-mail d’un compte client existant pour ce contrat.');
    await query(
      `UPDATE contracts SET subject = ?, title = ?, body = ?, status = ?${web ? ', web_sheet = ?, guest_name = ?, guest_phone = ?, guest_email = ?, client_id = ?' : ''} WHERE id = ?`,
      [data.subject === undefined ? row.subject : data.subject || null, data.title ?? row.title, data.body ?? row.body,
        data.cancelled === undefined ? row.status : data.cancelled ? 'cancelled' : 'pending',
        ...(web ? [
          data.sheet ? JSON.stringify(data.sheet) : row.web_sheet,
          data.client?.name ?? row.guest_name, data.client?.phone || (data.client ? null : row.guest_phone), data.client?.email || (data.client ? null : row.guest_email),
          clientId,
        ] : []), row.id],
    );
    audit(req, 'contract.update', { entity: 'contract', entityId: row.id, details: { kind } });
    res.json({ contract: mapContract(await loadContract(req, row.id, kind)) });
  });

  r.delete('/:id', async (req, res) => {
    const row = await loadContract(req, req.params.id, kind);
    if (row.status === 'signed') throw httpError(400, 'Un contrat signé ne peut pas être supprimé (preuve de l’accord).');
    await query('DELETE FROM contracts WHERE id = ?', [row.id]);
    audit(req, 'contract.delete', { entity: 'contract', entityId: row.id, details: { kind } });
    res.status(204).end();
  });

  r.post('/:id/send', async (req, res) => {
    const row = await loadContract(req, req.params.id, kind);
    if (row.status !== 'pending') throw httpError(400, 'Seul un contrat en attente de signature peut être envoyé.');
    if (!row.staff_signature) throw httpError(400, 'Signez d’abord le contrat : ouvrez l’aperçu et touchez la zone de signature.');
    if (!row.client_email) throw httpError(400, 'Cette personne n’a pas d’e-mail : envoyez-lui le lien par WhatsApp ou copiez-le.');
    const studio = req.user.sender_name || req.user.name;
    const url = contractUrl(row.public_token);
    if (row.client_id) pushLater(row.client_id, { title: 'Contrat à signer', body: `${studio} · ${row.title}`, url: url.replace(/^https?:\/\/[^/]+/, ''), tag: `contract-${row.id}` });
    const email = await sendMail({
      to: row.client_email, userId: row.client_id, sentBy: req.user.id, kind: 'contract', fromName: studio, replyTo: req.user.email,
      ...contractEmail({ name: row.client_name, studio, title: row.title, url, guest: !row.client_id, web: kind === 'web' }),
    });
    if (email.status === 'sent') await query('UPDATE contracts SET sent_at = CURRENT_TIMESTAMP WHERE id = ?', [row.id]);
    audit(req, 'contract.send', { entity: 'contract', entityId: row.id, details: { kind, status: email.status } });
    res.json({ email, contract: mapContract(await loadContract(req, row.id, kind)) });
  });
}
mountCommon(staffContracts, 'photo');






export const staffWebContracts = Router();

staffWebContracts.get('/', async (req, res) => {
  const [rows, templates] = await Promise.all([
    query(`${CONTRACT_SELECT} WHERE c.staff_id = ? AND c.kind = 'web' ORDER BY c.created_at DESC`, [req.user.id]),
    query("SELECT id, name, body FROM contract_templates WHERE staff_id = ? AND kind = 'web' ORDER BY name", [req.user.id]),
  ]);
  res.json({ mySignature: await mySignature(req.user.id), templates, contracts: rows.map(mapContract) });
});

const webCreateSchema = z.object({
  client: webClientSchema,
  subject: createSchema.shape.subject,
  title: createSchema.shape.title,
  body: createSchema.shape.body,
  sheet: sheetSchema.optional(),
});

staffWebContracts.post('/', async (req, res) => {
  const data = webCreateSchema.parse(req.body);
  const clientId = await linkDocumentRecipient(req.user.id, data.client.email, query);
  if (!clientId) throw httpError(400, 'Créez d’abord le compte client avec cette adresse e-mail pour lui envoyer un contrat à signer.');

  const signature = await mySignature(req.user.id);
  const id = crypto.randomUUID();
  await query(
    `INSERT INTO contracts (id, staff_id, client_id, kind, guest_name, guest_phone, guest_email, subject, title, body, web_sheet, public_token, staff_signature, staff_signed_at)
     VALUES (?, ?, ?, 'web', ?, ?, ?, ?, ?, ?, ?, ?, ?, ${signature ? 'CURRENT_TIMESTAMP' : 'NULL'})`,
    [id, req.user.id, clientId, data.client.name, data.client.phone || null, data.client.email || null, data.subject || null, data.title, data.body,
      data.sheet ? JSON.stringify(data.sheet) : null, newContractToken(), signature],
  );
  audit(req, 'contract.create', { entity: 'contract', entityId: id, details: { kind: 'web', client: data.client.name } });
  res.status(201).json({ contract: mapContract(await loadContract(req, id, 'web')) });
});
mountCommon(staffWebContracts, 'web');




export const contractApi = Router();
contractApi.use('/:token', async (req, res, next) => {
  const token = z.string().regex(/^[A-Za-z0-9_-]{12,64}$/).parse(req.params.token);
  const [row] = await query(`SELECT c.staff_id, ${subscriptionAllows('c.staff_id')} AS active FROM contracts c WHERE c.public_token = ?`, [token]);
  if (row && !row.active && req.user?.id !== row.staff_id) throw httpError(403, 'Ce service est en pause. Contactez votre photographe.');
  next();
});
const tokenOf = (req) => z.string().regex(/^[A-Za-z0-9_-]{12,32}$/, 'Lien invalide.').parse(req.params.token);



async function guard(req, row) {
  if (!req.user) throw httpError(401, 'Connectez-vous avec votre compte pour ouvrir ce contrat.');
  if (req.user.id === row.staff_id) return false;
  if (matchesContractRecipient(req.user, row)) {
    if (row.client_id) return true;
    const [linked] = await query('SELECT 1 FROM client_photographers WHERE client_id = ? AND staff_id = ?', [req.user.id, row.staff_id]);
    if (linked) return true;
  }
  throw httpError(403, 'Ce contrat est réservé à son destinataire. Connectez-vous avec le compte à qui il a été envoyé.');
}



contractApi.get('/:token', async (req, res) => {
  const token = tokenOf(req);
  const [row] = await query(`${CONTRACT_SELECT} WHERE c.public_token = ?`, [token]);
  if (!row || row.status === 'cancelled') throw httpError(404, 'Contrat introuvable ou annulé.');
  const recipient = await guard(req, row);
  const [studio] = await query('SELECT name, sender_name, email, phone, whatsapp, website, address, instagram, avatar_key, job_title FROM users WHERE id = ?', [row.staff_id]);
  const c = mapContract(row);
  res.set('Cache-Control', 'no-store').json({
    subject: row.subject || '', title: row.title, body: row.body, status: row.status, kind: row.kind || 'photo', clientName: row.client_name, guest: !row.client_id,
    canSign: recipient && !!row.staff_signature && row.status === 'pending', waitingStaff: recipient && !row.staff_signature,
    canStaffSign: req.user?.id === row.staff_id && row.status === 'pending', savedSignature: req.user?.id === row.staff_id && row.status === 'pending' ? await mySignature(req.user.id) : null,
    choices: parseChoices(row.client_choices),
    createdAt: c.createdAt, signedAt: c.signedAt, signedName: c.signedName,
    signature: row.status === 'signed' ? row.signature : null,
    staffSignature: row.staff_signature || null, staffSignedAt: mapContract({ ...row, signed_at: row.staff_signed_at }).signedAt,

    studio: {
      name: studio?.sender_name || studio?.name || 'KentraPix', person: studio?.name || '', email: studio?.email || '', phone: studio?.phone || '',
      whatsapp: studio?.whatsapp || studio?.phone || '', website: studio?.website || '', address: studio?.address || '', instagram: studio?.instagram || '',

      jobTitle: studio?.job_title || '',
      avatar: studio?.avatar_key ? `/api/contract/${token}/avatar` : null,
    },
  });
});


contractApi.post('/:token/staff-sign', async (req, res) => {
  const token = tokenOf(req);
  const { signature, remember } = z.object({ signature: pngData, remember: z.boolean().optional().default(false) }).parse(req.body);
  const [row] = await query('SELECT * FROM contracts WHERE public_token = ?', [token]);
  if (!row || row.status === 'cancelled') throw httpError(404, 'Contrat introuvable ou annulé.');
  await guard(req, row);
  if (req.user?.id !== row.staff_id) throw httpError(403, 'Seul le photographe auteur peut signer ici.');
  if (row.status !== 'pending') throw httpError(409, 'Ce contrat est déjà signé par le client : il ne peut plus être modifié.');
  await query('UPDATE contracts SET staff_signature = ?, staff_signed_at = CURRENT_TIMESTAMP WHERE id = ?', [signature, row.id]);
  if (remember) await query('UPDATE users SET contract_signature = ? WHERE id = ?', [signature, req.user.id]);
  res.json({ ok: true });
});

contractApi.get('/:token/avatar', async (req, res) => {
  const [row] = await query('SELECT u.avatar_key, c.client_id, c.staff_id FROM contracts c JOIN users u ON u.id = c.staff_id WHERE c.public_token = ?', [tokenOf(req)]);
  if (!row) throw httpError(404, 'Image introuvable.');
  await guard(req, row);
  if (!row.avatar_key) throw httpError(404, 'Image introuvable.');
  await sendPrivate(res, row.avatar_key);
});

const signSchema = z.object({
  name: z.string().trim().min(3, 'Écrivez votre nom complet.').max(120),
  agree: z.literal(true, { errorMap: () => ({ message: 'Cochez la case pour accepter le contrat.' }) }),
  signature: pngData,

  choices: z.object({
    refused: z.array(z.number().int().min(0).max(1000)).max(300).default([]),
    checks: z.array(z.boolean()).max(100).default([]),
    notes: z.string().trim().max(1000).optional().default(''),
  }).optional(),
});

contractApi.post('/:token/sign', requireRole(), async (req, res) => {
  const token = tokenOf(req);
  const data = signSchema.parse(req.body);
  const [row] = await query('SELECT * FROM contracts WHERE public_token = ?', [token]);
  if (!row || row.status === 'cancelled') throw httpError(404, 'Contrat introuvable ou annulé.');
  const recipient = await guard(req, row);
  if (!recipient) throw httpError(403, 'Seul le client destinataire peut signer ce contrat.');
  if (!row.staff_signature) throw httpError(409, 'Le photographe doit d’abord signer ce contrat.');
  if (row.status === 'signed') throw httpError(409, 'Ce contrat est déjà signé.');
  const signedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const choices = data.choices && (data.choices.refused.length || data.choices.checks.length || data.choices.notes) ? JSON.stringify(data.choices) : null;
  const done = await query(
    `UPDATE contracts SET status = 'signed', signed_name = ?, signature = ?, signed_at = ?, signed_ip = ?, signed_agent = ?, body_hash = ?, client_choices = ?, client_id = COALESCE(client_id, ?)
     WHERE id = ? AND status = 'pending'`,
    [data.name, data.signature, signedAt, req.ip ?? null, String(req.get('user-agent') || '').slice(0, 300), bodyHash(`${row.body}\n${choices || ''}`, data.name, signedAt), choices, req.user.id, row.id],
  );
  if (!done.affectedRows) throw httpError(409, 'Ce contrat est déjà signé.');
  pushLater(row.staff_id, { title: 'Contrat signé', body: `${data.name} · ${row.title}${data.choices?.refused.length ? ` · ${data.choices.refused.length} point(s) non accepté(s)` : ''}`, url: '/admin', tag: `contract-${row.id}` });
  res.json({ ok: true });
});




export const clientContracts = Router();
clientContracts.get('/', async (req, res) => {
  const rows = await query(
    `SELECT c.*, u.name AS client_name, u.email AS client_email, u.phone AS client_phone, u.whatsapp AS client_whatsapp, b.day AS booking_day, b.start_time AS booking_start, b.orig_day AS booking_orig_day,
            s.name AS staff_name, s.sender_name AS staff_sender,
            (SELECT COALESCE(json_agg(json_build_object('day', rb.day::text, 'start', rb.start_time::text) ORDER BY rb.day, rb.start_time), '[]'::json) FROM bookings rb WHERE rb.staff_id = c.staff_id AND rb.client_id = c.client_id AND (rb.id = c.booking_id OR rb.note = 'Contrat : ' || c.id::text)) AS appointments
     FROM contracts c LEFT JOIN users u ON u.id = c.client_id JOIN users s ON s.id = c.staff_id LEFT JOIN bookings b ON b.id = c.booking_id
     WHERE ${recipientWhere('c')} AND ${subscriptionAllows('c.staff_id')} AND c.status <> 'cancelled' ORDER BY c.created_at DESC`,
    recipientParams(req.user),

  );
  res.json({ contracts: rows.map((r) => ({ ...mapContract(r), appointments: r.appointments || [], studio: r.staff_sender || r.staff_name })) });
});
