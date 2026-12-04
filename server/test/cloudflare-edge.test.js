import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

// Replace only the runtime base class; execute the actual production router.
const source = (await fs.readFile(new URL('../../deploy/cloudflare/container-worker.js', import.meta.url), 'utf8'))
  .replace("import { DurableObject } from 'cloudflare:workers';", 'class DurableObject {}');
const { default: worker, KentraPixBackend } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

test('public container administration is denied without touching the backend', async () => {
  for (const path of ['/__inspect', '/__destroy', '/__start', '/__logs', '/__destroy/nested']) {
    for (const method of ['GET', 'POST', 'DELETE']) {
      const response = await worker.fetch(new Request(`https://example.com${path}`, { method }), {});
      assert.equal(response.status, 404, `${method} ${path}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(await response.text(), 'Not found');
    }
  }
});

test('a running backend restarts on changed secrets and reuses unchanged configuration', async () => {
  let labels = {}, starts = 0, destroys = 0, appliedEnv;
  const container = {
    running: true, images: { base: 'test-image' },
    inspect: async () => ({ image: 'test-image', labels }),
    destroy: async () => { destroys++; container.running = false; },
    start: async options => { starts++; appliedEnv = options.env; labels = options.labels; container.running = true; },
    setInactivityTimeout: async () => {},
    monitor: () => new Promise(() => {}),
    getTcpPort: () => ({ fetch: async () => new Response('healthy') }),
  };
  const backend = Object.create(KentraPixBackend.prototype);
  backend.ctx = { container };
  backend.env = { DATABASE_URL: 'postgresql://example', JWT_SECRET: 'test-signing-key', CLOUDFLARE_PROXY_SECRET: 'proxy-key',
    S3_ENDPOINT: 'https://storage.example', S3_BUCKET: 'bucket', S3_KEY_ID: 'key', S3_SECRET: 'storage-secret' };
  await backend.startOnce();
  assert.equal(starts, 1); assert.equal(destroys, 1);
  assert.match(labels.kentrapix_config, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(labels).includes('storage-secret'), false);
  await backend.startOnce();
  assert.equal(starts, 1); assert.equal(destroys, 1);
  backend.env.VAPID_PRIVATE_KEY = 'updated-private-key';
  await backend.startOnce();
  assert.equal(starts, 2); assert.equal(destroys, 2);
  assert.equal(appliedEnv.VAPID_PRIVATE_KEY, 'updated-private-key');
  // The runtime can omit the image from inspect(); the deployed image must still invalidate the configuration.
  container.inspect = async () => ({ labels });
  container.images.base = 'new-image';
  await backend.startOnce();
  assert.equal(starts, 3); assert.equal(destroys, 3);
  await backend.startOnce();
  assert.equal(starts, 3); assert.equal(destroys, 3);
});

test('edge routes the directory, legal page and API to their intended services', async () => {
  const assets = { fetch: async request => new Response(`asset:${new URL(request.url).pathname}`) };
  const backend = { getByName: name => {
    assert.equal(name, 'primary');
    return { fetch: async () => new Response('backend') };
  } };
  const env = { ASSETS: assets, KENTRAPIX_BACKEND: backend };
  for (const [path, expected] of [['/', 'asset:/photographes'], ['/conditions', 'asset:/conditions'], ['/api/health', 'backend']]) {
    assert.equal(await (await worker.fetch(new Request(`https://example.com${path}`), env)).text(), expected);
  }
});
