import crypto from 'node:crypto';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes) {
  let value = 0, bits = 0, result = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { result += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) result += alphabet[(value << (5 - bits)) & 31];
  return result;
}
function decode(secret) {
  let value = 0, bits = 0; const out = [];
  for (const char of secret.toUpperCase().replace(/[ =]/g, '')) {
    const n = alphabet.indexOf(char); if (n < 0) throw Error('Invalid TOTP key');
    value = (value << 5) | n; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export const newTotpSecret = () => base32(crypto.randomBytes(20));
export function totp(secret, step = Math.floor(Date.now() / 30_000), digits = 6) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', decode(secret)).update(counter).digest();
  const offset = mac.at(-1) & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}
export function verifyTotp(secret, code, lastStep = -1, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 30_000);
  for (const step of [current, current - 1, current + 1]) {
    if (step > Number(lastStep) && crypto.timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}
const key = material => crypto.hkdfSync('sha256', material, 'KentraPix', 'mfa-secret-v1', 32);
export function sealSecret(secret, material) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key(material), iv);
  return [iv, cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()].filter(buffer => buffer.length).map(buffer => buffer.toString('base64url')).join('.');
}
export function openSecret(value, material) {
  const [iv, data, tag] = value.split('.').map(part => Buffer.from(part, 'base64url'));
  const cipher = crypto.createDecipheriv('aes-256-gcm', key(material), iv); cipher.setAuthTag(tag);
  return cipher.update(data, undefined, 'utf8') + cipher.final('utf8');
}
export const recoveryHash = code => crypto.createHash('sha256').update(String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => crypto.randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-'));
