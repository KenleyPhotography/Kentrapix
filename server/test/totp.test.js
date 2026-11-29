import test from 'node:test';
import assert from 'node:assert/strict';
import { base32, totp, verifyTotp, sealSecret, openSecret, newRecoveryCodes, recoveryHash } from '../src/lib/totp.js';

test('TOTP follows RFC 6238 SHA-1 vectors and rejects reuse', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  for (const [time, expected] of [[59,'94287082'],[1111111109,'07081804'],[1111111111,'14050471'],[1234567890,'89005924'],[2000000000,'69279037'],[20000000000,'65353130']]) {
    assert.equal(totp(secret,Math.floor(time/30),8),expected);
  }
  const now=1234567890*1000,step=Math.floor(now/30000),code=totp(secret,step);
  assert.equal(verifyTotp(secret,code,-1,now),step);
  assert.equal(verifyTotp(secret,code,step,now),null);
  assert.equal(verifyTotp(secret,'000000',-1,now),null);
  assert.equal(verifyTotp(secret,'1234567',-1,now),null);
});
test('MFA secrets are authenticated and recovery codes are independently random', () => {
  const key='test-key-material-32-characters-strong';
  const sealed=sealSecret('JBSWY3DPEHPK3PXP',key);
  assert.equal(openSecret(sealed,key),'JBSWY3DPEHPK3PXP');
  assert.notEqual(sealed,sealSecret('JBSWY3DPEHPK3PXP',key));
  assert.throws(()=>openSecret(sealed,key+'other'));
  const codes=newRecoveryCodes(); assert.equal(new Set(codes).size,10);
  assert.equal(recoveryHash(codes[0]),recoveryHash(codes[0].toLowerCase().replaceAll('-','')));
});
