import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import express from 'express';
import sharp from 'sharp';
import { PGlite } from '@electric-sql/pglite';
import { createCarouselRouters } from '../src/routes/carousel.js';
import { errorHandler } from '../src/lib/errors.js';

test('carousel uploads, orders, edits, hides and deletes photos without exposing hidden images', async () => {
  const db = new PGlite();
  let server;
  try {
    await db.exec(await fs.readFile(new URL('../sql/migrations/081_site_carousel.sql', import.meta.url), 'utf8'));
    const run = async (sql, params = []) => { let i = 0; return (await db.query(sql.replace(/\?/g, () => `$${++i}`), params)).rows; };
    const { adminCarousel, publicCarousel } = createCarouselRouters(run);
    const app = express(); app.use(express.json());
    app.use('/admin', (req, res, next) => req.headers.authorization === 'test-owner' ? next() : res.sendStatus(403), adminCarousel);
    app.use('/public', publicCarousel); app.use(errorHandler);
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (path, options = {}) => fetch(base + path, { ...options, headers: { authorization: 'test-owner', ...options.headers } });
    assert.equal((await fetch(base + '/admin')).status, 403);
    assert.deepEqual((await (await call('/public')).json()).photos, []);
    const buffer = await sharp({ create: { width: 12, height: 8, channels: 3, background: '#1265d8' } }).png().toBuffer();
    const add = async (caption, position, bytes = buffer) => {
      const form = new FormData(); form.append('caption', caption); form.append('position', String(position)); form.append('photo', new Blob([bytes], { type: 'image/png' }), 'photo.png');
      return call('/admin', { method: 'POST', body: form });
    };
    assert.equal((await add('Invalid', 0, Buffer.from('invalid'))).status, 400);
    const first = await (await add('Première', 2)).json();
    const second = await (await add('Deuxième', 1)).json();
    let photos = (await (await call('/public')).json()).photos;
    assert.deepEqual(photos.map(p => p.id), [second.id, first.id]);
    const image = await call(`/public/${first.id}/image`);
    assert.match(image.headers.get('content-type'), /image\/webp/);
    assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).width, 12);
    const patch = body => call(`/admin/${first.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await patch({ position: -1 })).status, 400);
    assert.equal((await patch({ caption: 'Nouveau texte', position: 0, hidden: true })).status, 200);
    photos = (await (await call('/public')).json()).photos;
    assert.deepEqual(photos.map(p => p.id), [second.id]);
    assert.equal((await call(`/public/${first.id}/image`)).status, 404);
    assert.equal((await call(`/admin/${first.id}/image`)).status, 200);
    await patch({ hidden: false });
    photos = (await (await call('/public')).json()).photos;
    assert.equal(photos[0].caption, 'Nouveau texte');
    assert.equal(photos[0].position, 0);
    await call(`/admin/${first.id}`, { method: 'DELETE' });
    assert.equal((await call(`/public/${first.id}/image`)).status, 404);
    assert.equal((await (await call('/admin')).json()).photos.length, 1);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.close();
  }
});
