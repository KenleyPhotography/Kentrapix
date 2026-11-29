import test from 'node:test';
import assert from 'node:assert/strict';
import { sameRequestOrigin } from '../src/lib/request-origin.js';

test('public origins require an authenticated proxy when the internal host differs', () => {
  const origin = 'https://kentrapix.kenleyelysee.com';
  const headers = {
    host: 'container:3000',
    'x-kentrapix-public-host': 'kentrapix.kenleyelysee.com',
    'x-kentrapix-proxy-secret': 'test-secret',
  };
  const req = { get: (name) => headers[name] };
  assert.equal(sameRequestOrigin(origin, req, 'test-secret'), true);
  assert.equal(sameRequestOrigin(origin, req, ''), false);
  assert.equal(sameRequestOrigin(origin, req, 'wrong-secret'), false);
  assert.equal(sameRequestOrigin('https://attacker.example', req, 'test-secret'), false);
  assert.equal(sameRequestOrigin('null', req, 'test-secret'), false);
  headers['x-kentrapix-proxy-secret'] = '';
  assert.equal(sameRequestOrigin(origin, req, 'test-secret'), false);
  headers.host = 'kentrapix.kenleyelysee.com';
  assert.equal(sameRequestOrigin(origin, req), true);
});
