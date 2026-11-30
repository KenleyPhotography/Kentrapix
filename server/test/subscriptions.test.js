import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { subscriptionAllows } from '../src/lib/public-tracking.js';

test('subscription access denies unpaid, expired and suspended staff; grants explicit exemptions', t => {
  const python = spawnSync('python', ['--version']);
  if (python.error) return t.skip('Python SQLite is unavailable');
  const script = `import sys,json,sqlite3
sql=json.load(sys.stdin)
db=sqlite3.connect(':memory:')
db.executescript('CREATE TABLE users(id TEXT, role TEXT, subscription_exempt BOOLEAN, subscription_suspended BOOLEAN); CREATE TABLE photographer_subscriptions(id TEXT, staff_id TEXT, plan TEXT, activated_at TEXT, expires_at TEXT);')
db.executemany('INSERT INTO users VALUES(?,?,?,?)', [('unpaid','admin',0,0),('expired','admin',0,0),('paid','admin',0,0),('portfolio','admin',0,0),('free','admin',1,0),('suspended','admin',1,1),('owner','owner',0,0)])
db.executemany('INSERT INTO photographer_subscriptions VALUES(?,?,?,?,?)', [('1','expired','studio','2000-01-01','2001-01-01'),('2','paid','studio','2000-01-01','2999-01-01'),('3','portfolio','portfolio','2000-01-01','2999-01-01'),('4','suspended','studio','2000-01-01','2999-01-01'),('5','unpaid','studio',None,None)])
print(json.dumps(db.execute('SELECT u.id, '+sql[0]+', '+sql[1]+' FROM users u ORDER BY u.id').fetchall()))`;
  const result = spawnSync('python', ['-c', script], { input: JSON.stringify([subscriptionAllows('u.id'), subscriptionAllows('u.id', true)]), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [
    ['expired', 0, 0], ['free', 1, 1], ['owner', 1, 1], ['paid', 1, 1], ['portfolio', 1, 0], ['suspended', 0, 0], ['unpaid', 0, 0],
  ]);
});

test('dashboard middleware keeps renewal overview accessible but denies unpaid writes and Studio operations', async () => {
  const source = fs.readFileSync(new URL('../src/routes/admin.js', import.meta.url), 'utf8');
  const start = source.indexOf('router.use(async (req, _res, next) => {');
  const code = source.slice(start, source.indexOf('\n});', start) + 4);
  let middleware;
  let access;
  const ctx = vm.createContext({ router: { use(fn) { middleware = fn; } }, query: async () => [access], subscriptionAllows: () => 'TRUE', httpError: (status, message) => Object.assign(new Error(message), { status }) });
  vm.runInContext(code, ctx);
  const check = async (path, method, expected, grant) => {
    access = grant;
    let passed = false;
    const call = () => middleware({ user: { id: 'staff', role: 'admin' }, path, method }, {}, () => { passed = true; });
    if (expected) { await call(); assert.ok(passed); }
    else await assert.rejects(call(), error => error.status === 403);
  };
  const unpaid = { portfolio: false, studio: false };
  await check('/bootstrap', 'GET', true, unpaid);
  await check('/portfolio', 'GET', true, unpaid);
  await check('/portfolio/profile', 'PUT', false, unpaid);
  await check('/booking', 'GET', false, unpaid);
  await check('/portfolio/profile', 'PUT', true, { portfolio: true, studio: false });
  await check('/booking', 'GET', false, { portfolio: true, studio: false });
  await check('/community/messages', 'GET', true, { portfolio: true, studio: false });
  await check('/community/messages', 'POST', false, unpaid);
  await check('/booking', 'GET', true, { portfolio: true, studio: true });
});

test('reminders persist failed jobs, respect retry leases and deduplicate successful delivery', async () => {
  const source = fs.readFileSync(new URL('../src/lib/subscription-reminders.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '');
  const jobs = new Map(); let sends = 0, success = false;
  const conn = { execute: async (sql, args) => {
    const key = args[0] + ':' + args[1];
    if (sql.startsWith('INSERT')) { if (!jobs.has(key)) jobs.set(key, { payload: JSON.parse(args[2]), attempts: 0, status: 'queued', due: true }); return [[]]; }
    const job = jobs.get(key);
    if (!job || job.status === 'sent' || job.status === 'sending' || !job.due) return [[]];
    job.status = 'sending'; job.attempts++; return [[{ ...job }]];
  } };
  const query = async (sql, args) => {
    if (sql.startsWith('SELECT')) return [{ id: 'sub', user_id: 'user', name: 'Client', email: 'example@example.com', days_left: 7, expires_at: '2026-12-05T12:00:00Z' }];
    const job = jobs.get(args[3] + ':' + args[4]); job.status = args[0]; job.due = false; return [];
  };
  const ctx = vm.createContext({ query, transaction: fn => fn(conn), console, sendMail: async payload => { sends++; assert.equal(payload.idempotencyKey, 'subscription/sub/week'); return { status: success ? 'sent' : 'failed', error: success ? null : 'temporary' }; }, config: { appUrl: 'https://example.com' } });
  vm.runInContext(source, ctx);
  for (const [days, expected] of [[8, null], [7, 'week'], [1, 'day'], [0, 'expired'], [-8, 'expired']]) assert.equal(vm.runInContext(`subscriptionReminderPhase(${days})`, ctx), expected);
  await ctx.sendSubscriptionReminders(); assert.equal(jobs.get('sub:week').status, 'failed');
  await ctx.sendSubscriptionReminders(); assert.equal(sends, 1);
  success = true; jobs.get('sub:week').due = true;
  await ctx.sendSubscriptionReminders(); await ctx.sendSubscriptionReminders();
  assert.equal(sends, 2); assert.equal(jobs.get('sub:week').status, 'sent');
});

test('public payment form shows only owner-configured methods and recalculates annual prices', async () => {
  const source = fs.readFileSync(new URL('../../js/subscriptions.js', import.meta.url), 'utf8');
  async function setup(config) {
    const buttons = ['moncash', 'natcash'].map(key => ({ dataset: { paymentMethod: key }, hidden: true, attrs: {}, addEventListener(type, fn) { this.click = fn; }, setAttribute(key, value) { this.attrs[key] = value; } }));
    const status = {};
    const submit = { disabled: true };
    const number = {};
    const amount = {};
    const method = { value: '', options: [], add(option) { this.options.push(option); if (!this.value) this.value = option.value; } };
    const form = { elements: { plan: { value: 'portfolio' }, period: { value: 'month' }, method }, addEventListener() {}, querySelector: selector => selector === '[role=status]' ? status : submit };
    const ids = { subscription: form, 'subscription-number': number, 'subscription-amount': amount, 'subscription-copy': {} };
    const context = vm.createContext({ document: { getElementById: id => ids[id], querySelectorAll: selector => selector === '[data-payment-method]' ? buttons : [] }, fetch: async () => ({ ok: true, json: async () => config }), Option: function(text, value) { this.text = text; this.value = value; } });
    vm.runInContext(source, context);
    await new Promise(resolve => setTimeout(resolve, 20));
    return { buttons, submit, number, amount, context };
  }
  const prices = { portfolio: { month: 500, year: 5000 }, studio: { month: 1000, year: 12000 } };
  const available = await setup({ moncash: '', natcash: '12345678', prices });
  assert.ok(available.buttons[0].hidden);
  assert.equal(available.buttons[1].hidden, false);
  assert.equal(available.number.value, '12345678');
  assert.equal(available.submit.disabled, false);
  vm.runInContext("period.value = 'year'; sync();", available.context);
  assert.equal(available.amount.textContent, '5000 GDS');
  const moncash = await setup({ moncash: '87654321', natcash: '', prices });
  assert.equal(moncash.buttons[0].hidden, false);
  assert.equal(moncash.buttons[1].hidden, true);
  assert.equal(moncash.number.value, '87654321');
  const both = await setup({ moncash: '87654321', natcash: '12345678', prices });
  assert.ok(both.buttons.every(button => !button.hidden));
  assert.equal(both.number.value, '87654321');
  both.buttons[1].click();
  assert.equal(both.number.value, '12345678');
  assert.equal(both.buttons[1].attrs['aria-pressed'], 'true');
  const unavailable = await setup({ moncash: '', natcash: '', prices });
  assert.ok(unavailable.buttons.every(button => button.hidden));
  assert.equal(unavailable.submit.disabled, true);
});


test('client gate leaves aggregate views open and blocks only a paused resource', async () => {
  const source = fs.readFileSync(new URL('../src/middleware/subscription.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '');
  let blocked = true, checks = 0, passed = 0;
  const ctx = vm.createContext({ query: async sql => { checks++; assert.match(sql, /target.staff_id <> \?/); return blocked ? [{ id: 'expired' }] : []; }, subscriptionAllows: () => 'FALSE', httpError: (status, message) => Object.assign(new Error(message), { status }) });
  vm.runInContext(source, ctx);
  const run = path => ctx.clientSubscriptionGate({ user: { id: 'client', role: 'client' }, path }, {}, () => passed++);
  await run('/bootstrap'); assert.equal(checks, 0);
  await assert.rejects(() => run('/preview/10000000-0000-4000-8000-000000000001'), error => error.status === 403);
  blocked = false;
  await run('/preview/10000000-0000-4000-8000-000000000002');
  assert.equal(checks, 2); assert.equal(passed, 2);
});

test('confirmed first payment creates one account and sends one private activation link', async () => {
  const source = fs.readFileSync(new URL('../src/routes/admin.js', import.meta.url), 'utf8');
  const start = source.indexOf("router.put('/subscriptions/:id/activate'");
  const code = source.slice(start, source.indexOf('\n});', start) + 4);
  let handler, activated = false, inserts = 0, invitations = 0;
  const conn = { execute: async (sql, args) => {
    if (sql.startsWith('SELECT *')) return [[activated ? { id: 'sub', activated_at: 'now' } : { id: 'sub', email: 'photo@example.com', plan: 'studio' }]];
    if (sql.startsWith('SELECT id, role')) return [[]];
    if (sql.startsWith('INSERT INTO users')) { inserts++; assert.ok(args[4].startsWith('hash:')); assert.ok(args[4].length > 40); assert.notEqual(args[4], 'hash:12345678'); }
    if (sql.startsWith('UPDATE photographer_subscriptions')) { activated = true; return [[{ id: 'sub', plan: 'studio', expires_at: 'later' }]]; }
    return [[]];
  } };
  const ctx = vm.createContext({ router: { put(path, guard, fn) { handler = fn; } }, requirePlatformOwner: () => {}, uuid: { parse: value => value }, transaction: fn => fn(conn), crypto: { randomUUID: () => 'staff', randomBytes: () => Buffer.alloc(32, 17) }, STAFF_ROLES: ['owner', 'admin'], hashPassword: async value => 'hash:' + value, freshCode: async () => 'CODE', sendAccountActivation: async user => { invitations++; assert.equal(user.email, 'photo@example.com'); return { status: 'sent' }; }, audit: () => {}, httpError: (status, message) => Object.assign(new Error(message), { status }) });
  vm.runInContext(code, ctx);
  const req = { params: { id: 'sub' }, user: { id: 'owner' } };
  await handler(req, { json() {} }); await handler(req, { json() {} });
  assert.equal(inserts, 1); assert.equal(invitations, 1);
});
