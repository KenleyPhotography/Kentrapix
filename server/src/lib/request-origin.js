import { timingSafeEqual } from 'node:crypto';

// Only the Worker holding the shared secret can supply the public hostname.
export function sameRequestOrigin(origin, req, proxySecret = '') {
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    if (parsed.host === req.get('host')) return true;
    const supplied = req.get('x-kentrapix-proxy-secret') || '';
    const expected = Buffer.from(proxySecret);
    const actual = Buffer.from(supplied);
    return expected.length > 0 && actual.length === expected.length
      && timingSafeEqual(actual, expected)
      && parsed.host === req.get('x-kentrapix-public-host');
  } catch {
    return false;
  }
}
