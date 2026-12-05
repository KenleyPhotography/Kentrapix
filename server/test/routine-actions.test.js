import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
test('routine visibility and gallery settings avoid step-up authentication while account and financial operations retain it', () => {
  const source = fs.readFileSync(new URL('../src/routes/admin.js', import.meta.url), 'utf8');
  const expression = source.match(/const sensitive = (.+)\.test\(req\.path\);/)[1];
  const sensitive = new Function(`return ${expression}`)();
  for (const path of ['/reviews/abc', '/permissions', '/carousel', '/editorial/settings', '/public-services', '/portfolio-feedback/abc']) assert.equal(sensitive.test(path), false, path);
  for (const path of ['/backups/restore', '/team/abc/password', '/settings/email', '/booking-operations/payment', '/subscriptions/abc/activate']) assert.equal(sensitive.test(path), true, path);
});
