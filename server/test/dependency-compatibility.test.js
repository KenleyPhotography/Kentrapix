import test from 'node:test';
import assert from 'node:assert/strict';
import { ZipArchive } from 'archiver';
import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import '../src/lib/errors.js';

test('validation rejects malformed requests with French messages after the Zod upgrade', () => {
  const schema = z.object({ name: z.string().min(2), email: z.string().email(), count: z.number() });
  for (const input of [{}, { name: 'A', email: 'bad', count: 1 }, { name: 'Alice', email: 'bad', count: 1 }, { name: 'Alice', email: 'a@example.com', count: '1' }]) {
    const result = schema.safeParse(input);
    assert.equal(result.success, false);
    assert.match(result.error.issues[0].message, /Champ obligatoire|Trop court|Valeur invalide/);
  }
  assert.deepEqual(schema.parse({ name: 'Alice', email: 'a@example.com', count: 1 }), { name: 'Alice', email: 'a@example.com', count: 1 });
  const notes = z.record(z.string().uuid(), z.string().max(300));
  assert.equal(notes.safeParse({ invalid: 'note' }).success, false);
  assert.equal(notes.safeParse({ '10000000-0000-4000-8000-000000000001': 'note' }).success, true);
});

test('archive glob filtering includes nested photos and excludes ignored folders', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kentrapix-zip-'));
  try {
    await fs.mkdir(path.join(directory, 'photos'));
    await fs.mkdir(path.join(directory, 'skip'));
    await fs.writeFile(path.join(directory, 'photos', 'keep.jpg'), 'photo bytes');
    await fs.writeFile(path.join(directory, 'photos', 'notes.txt'), 'exclude');
    await fs.writeFile(path.join(directory, 'skip', 'private.jpg'), 'exclude');
    const zip = new ZipArchive({ store: true });
    const chunks = [];
    const consume = (async () => { for await (const chunk of zip) chunks.push(chunk); })();
    zip.glob('**/*.jpg', { cwd: directory, ignore: ['skip/**'] });
    await zip.finalize();
    await consume;
    const bytes = Buffer.concat(chunks);
    const end = bytes.length - 22;
    assert.equal(bytes.readUInt16LE(end + 10), 1);
    const central = bytes.readUInt32LE(end + 16);
    const length = bytes.readUInt16LE(central + 28);
    assert.equal(bytes.subarray(central + 46, central + 46 + length).toString(), 'photos/keep.jpg');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('updated archive library creates readable ZIP entries with unchanged photo bytes', async () => {
  const files = new Map([['portrait.jpg', Buffer.from([0xff, 0xd8, 0, 1, 0xff, 0xd9])], ['selection.txt', Buffer.from('Photos choisies')]]);
  const zip = new ZipArchive({ store: true });
  const chunks = [];
  const consume = (async () => { for await (const chunk of zip) chunks.push(chunk); })();
  for (const [name, bytes] of files) zip.append(bytes, { name });
  await zip.finalize();
  await consume;
  const bytes = Buffer.concat(chunks);
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  assert.equal(bytes.readUInt16LE(end + 10), files.size);
  let central = bytes.readUInt32LE(end + 16);
  for (const [name, expected] of files) {
    assert.equal(bytes.readUInt32LE(central), 0x02014b50);
    assert.equal(bytes.readUInt16LE(central + 10), 0); // stored, no recompression
    const size = bytes.readUInt32LE(central + 24);
    const nameSize = bytes.readUInt16LE(central + 28);
    assert.equal(bytes.subarray(central + 46, central + 46 + nameSize).toString(), name);
    const local = bytes.readUInt32LE(central + 42);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    const data = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    assert.deepEqual(bytes.subarray(data, data + size), expected);
    central += 46 + nameSize + bytes.readUInt16LE(central + 30) + bytes.readUInt16LE(central + 32);
  }
});
