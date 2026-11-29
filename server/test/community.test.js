import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { z } from 'zod';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const noImports = source => source.replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '');

test('chat validates messages, binds authors to session and restricts deletion', async () => {
  const routes = new Map();
  const calls = [];
  let allowDelete = false;
  const ctx = vm.createContext({ z, crypto, audit:()=>{}, Router: () => Object.fromEntries(['get', 'post', 'delete', 'patch'].map(method => [method, (path, ...handlers) => routes.set(method + path, handlers.at(-1))])), rateLimit: () => () => {},
    query: async (sql, args) => {
      calls.push({ sql, args });
      if (sql.startsWith('DELETE')) return allowDelete ? [{ id: args[0] }] : [];
      if (sql.startsWith('SELECT')) return [{ id: 'newest' }, { id: 'oldest' }];
      return [];
    }, httpError: (status, message) => Object.assign(new Error(message), { status }) });
  vm.runInContext(noImports(read('../src/routes/community.js')), ctx);
  let result, status;
  const response = { status(code) { status = code; return this; }, json(data) { result = data; }, set() { return this; }, end() {} };
  const post = routes.get('post/messages');
  for (const body of [' ', 'a'.repeat(2001)]) await assert.rejects(() => post({ body: { body }, user: { id: 'author' } }, response));
  await assert.rejects(() => post({ body: { body: 'Message', authorId: 'other' }, user: { id: 'author' } }, response));
  await post({ body: { body: ' Bonjour le salon ' }, user: { id: 'author' } }, response);
  assert.equal(status, 201);
  assert.equal(calls.at(-1).args[1], 'author');
  assert.equal(calls.at(-1).args[2], 'Bonjour le salon');
  const id = crypto.randomUUID();
  await assert.rejects(() => routes.get('delete/messages/:id')({ params: { id }, user: { id: 'other', role: 'admin' } }, response), error => error.status === 404);
  assert.match(calls.at(-1).sql, /author_id = \? OR \? = 'owner'/);
  allowDelete = true;
  await routes.get('delete/messages/:id')({ params: { id }, user: { id: 'owner', role: 'owner' } }, response);
  assert.equal(status, 204);
  await routes.get('get/messages')({}, response);
  assert.equal(result.messages[0].id, 'oldest');
});

test('public reservation directory excludes closed and unpaid photographers', async () => {
  const ctx = vm.createContext({ subscriptionAllows: () => 'TRUE', query: async sql => {
    if (sql.includes('SELECT portfolio_enabled')) return [{ booking_staff: ['paid', 'closed', 'unpaid'] }];
    if (sql.includes('portfolio_photo_limit')) return ['paid', 'closed', 'unpaid'].map(id => ({ id, role: 'admin' }));
    if (sql.includes('SELECT u.id')) return [{ id: 'paid' }, { id: 'closed' }];
    if (sql.includes('booking_settings')) return [{ staff_id: 'paid' }, { staff_id: 'unpaid' }];
    throw Error(sql);
  } });
  vm.runInContext(noImports(read('../src/lib/public-services.js')), ctx);
  const staff = await vm.runInContext('publicPhotographers()', ctx);
  assert.deepEqual(Array.from(staff, row => row.id), ['paid']);
});

test('post-booking contact uses only published details and includes the selected date', async () => {
  let profile = { public_phone: '35 02 24 18', public_email: 'studio@example.com' };
  const ctx = vm.createContext({ query: async () => [profile] });
  vm.runInContext(noImports(read('../src/lib/booking-contact.js')), ctx);
  const staff = { id: 'staff', name: 'Studio', phone: 'private-number', email: 'private@example.com' };
  const details = { date: '2026-12-04', time: '11:00', name: 'Client', sessionType: 'Portrait' };
  const contact = await ctx.bookingContact(staff, details);
  assert.match(contact.whatsapp, /^https:\/\/wa.me\/50935022418\?text=/);
  assert.match(decodeURIComponent(contact.whatsapp), /2026-12-04.*11:00/);
  assert.match(contact.email, /^mailto:studio@example.com/);
  profile = undefined;
  const empty = await ctx.bookingContact(staff, details);
  assert.equal(empty.whatsapp, '');
  assert.equal(empty.email, '');
});

test('availability toggle persists only the authenticated photographer setting', async () => {
  const source = read('../src/routes/booking.js');
  const start = source.indexOf("staffBooking.put('/availability'");
  const end = source.indexOf('\n});', start) + 4;
  let handler, write;
  const ctx = vm.createContext({ z, staffBooking: { put(path, fn) { handler = fn; } }, query: async (sql, args) => { write = { sql, args }; }, settingsOf: async () => ({ enabled: true }) });
  vm.runInContext(source.slice(start, end), ctx);
  await handler({ user: { id: 'me' }, body: { available: true } }, { json() {} });
  assert.deepEqual(Array.from(write.args), ['me', 1]);
  assert.match(write.sql, /ON CONFLICT/);
  await assert.rejects(() => handler({ user: { id: 'me' }, body: { available: true, staffId: 'other' } }, { json() {} }));
});
