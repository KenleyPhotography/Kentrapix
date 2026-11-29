import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import * as factors from '../src/lib/totp.js';

test('account security enrollment, single-use factors, recovery, activation and reset are enforced', async t => {
  let PGlite;
  try { ({ PGlite } = await import('@electric-sql/pglite')); }
  catch { try { ({ PGlite } = await import('../../.tmp-security-qa/node_modules/@electric-sql/pglite/dist/index.js')); } catch { return t.skip('Install @electric-sql/pglite.'); } }
  const db = new PGlite(); let server;
  const read = name => fs.readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
  const strip = source => source.replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '');
  const numbered = sql => { let n=0; return sql.split(/('(?:[^']|'')*')/).map((part,i)=>i%2?part:part.replace(/\?/g,()=>'$'+(++n))).join(''); };
  const query = async (sql,args=[]) => (await db.query(numbered(sql),args)).rows;
  const transaction = fn => db.transaction(tx => fn({execute:async(sql,args=[])=>[(await tx.query(numbered(sql),args)).rows]}));
  const httpError = (status,message) => Object.assign(new Error(message),{status});
  let sessions=0, proofs=0;
  try {
    await db.exec(`CREATE TABLE users(id varchar(36) PRIMARY KEY,name text,email text,role text,active int DEFAULT 1,
      token_version int DEFAULT 0,must_change_password int DEFAULT 0,password_hash text,studio_password_hash text,last_login_at timestamp);
      CREATE TABLE password_resets(id uuid PRIMARY KEY,user_id varchar(36) REFERENCES users,token_hash varchar(64),kind text DEFAULT 'login',used_at timestamptz,expires_at timestamptz);
      CREATE TABLE photographer_messages(id uuid PRIMARY KEY);
      INSERT INTO users(id,name,email,role,password_hash) VALUES ('owner','Owner','owner@example.com','owner','hash:correct-password');`);
    await db.exec(fs.readFileSync(new URL('../sql/migrations/072_account_security.sql',import.meta.url),'utf8'));
    const ctx = vm.createContext({ ...factors,z,crypto,Router:express.Router,query,transaction,
      config:{jwtSecret:'test-jwt-key-longer-than-32-characters',mfaEncryptionKey:'test-mfa-key-longer-than-32-characters',appUrl:'https://test.example'},
      rateLimit:()=>((req,res,next)=>next()), requireRole:()=>((req,res,next)=>{if(!req.user)throw httpError(401,'Connectez-vous');next()}),
      verifyPassword:async(password,hash)=>hash==='hash:'+password,publicUser:user=>({id:user.id,mfaEnabled:!!(user.mfa_enabled||user.mfa_secret)}),
      issueSession:async(res,user,remember,req)=>{if(user.mfa_secret)assert.equal(req.mfaVerified,true);sessions++;res.cookie?.('test-session','issued')},
      issueRecentAuth:()=>{proofs++},audit:()=>{},httpError });
    vm.runInContext(strip(read('routes/account-security.js')),ctx);
    const router=vm.runInContext('accountSecurity',ctx);
    const app=express();app.use(express.json());app.use(async(req,res,next)=>{if(req.get('x-test-user')){const[user]=await query('SELECT * FROM users WHERE id = ?',[req.get('x-test-user')]);req.user=user}next()});app.use(router);
    app.use((error,req,res,next)=>res.status(error.status||400).json({error:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    const post=async(path,body,user='owner')=>{const response=await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...(user?{'x-test-user':user}:{})},body:JSON.stringify(body)});return{status:response.status,data:await response.json()}};
    assert.equal((await fetch(origin+'/security')).status,401);
    assert.equal((await post('/mfa/setup',{password:'wrong'})).status,400);
    const setup=await post('/mfa/setup',{password:'correct-password'});assert.equal(setup.status,200);
    const secret=setup.data.secret;assert.match(secret,/^[A-Z2-7]+$/);
    const stored=(await query('SELECT mfa_pending_secret FROM users'))[0].mfa_pending_secret;assert.notEqual(stored,secret);
    const enable=await post('/mfa/enable',{code:factors.totp(secret)});assert.equal(enable.status,200);assert.equal(enable.data.recoveryCodes.length,10);
    let owner=(await query("SELECT * FROM users WHERE id='owner'"))[0];assert.ok(owner.mfa_secret);
    const loginSource=read('routes/auth.js');const start=loginSource.indexOf("router.post('/login'");
    let login;
    Object.assign(ctx,{router:{post(path,guard,fn){login=fn}},loginLimiter:()=>{},loginSchema:z.object({email:z.string(),password:z.string(),remember:z.boolean().optional()}),DUMMY_HASH:'dummy'});
    vm.runInContext(loginSource.slice(start,loginSource.indexOf('\n});',start)+4),ctx);
    const previousSessions=sessions;let challenge;
    await login({body:{email:'owner@example.com',password:'correct-password'}},{json:result=>{challenge=result}});
    assert.equal(challenge.mfaRequired,true);assert.equal(sessions,previousSessions);
    // The enrollment code cannot be replayed to log in.
    assert.equal((await post('/mfa/verify',{challenge:challenge.challenge,code:factors.totp(secret)},null)).status,400);
    const verify=await post('/mfa/verify',{challenge:challenge.challenge,code:enable.data.recoveryCodes[0]},null);assert.equal(verify.status,200);
    assert.equal((await post('/mfa/verify',{challenge:challenge.challenge,code:enable.data.recoveryCodes[1]},null)).status,400);
    challenge=await ctx.createMfaChallenge(owner);
    for(let i=0;i<8;i++)assert.equal((await post('/mfa/verify',{challenge:challenge.challenge,code:'not-a-valid-code'},null)).status,400);
    assert.equal((await post('/mfa/verify',{challenge:challenge.challenge,code:enable.data.recoveryCodes[1]},null)).status,400);
    const renewed=await post('/mfa/recovery',{password:'correct-password',code:enable.data.recoveryCodes[1]});assert.equal(renewed.status,200);
    assert.equal((await post('/reauth',{password:'correct-password',code:enable.data.recoveryCodes[2]})).status,400);
    assert.equal((await post('/reauth',{password:'correct-password',code:renewed.data.recoveryCodes[0]})).status,200);assert.equal(proofs,1);
    const disabled=await post('/mfa/disable',{password:'correct-password',code:renewed.data.recoveryCodes[1]});assert.equal(disabled.status,200);
    assert.equal((await query("SELECT mfa_secret FROM users WHERE id='owner'"))[0].mfa_secret,null);

    const mail=[];Object.assign(ctx,{sendMail:async payload=>{mail.push(payload);return{status:'sent'}}});
    vm.runInContext(strip(read('lib/activation.js')),ctx);
    const user={id:'owner',name:'Owner',email:'owner@example.com'};
    await ctx.sendAccountActivation(user);await ctx.sendAccountActivation(user);
    const first=mail[0].text.match(/#activation=([A-Za-z0-9_-]+)/)[1],second=mail[1].text.match(/#activation=([A-Za-z0-9_-]+)/)[1];assert.notEqual(first,second);
    assert.equal((await query('SELECT COUNT(*)::int AS count FROM password_resets WHERE used_at IS NULL'))[0].count,1);
    assert.equal((await query('SELECT token_hash FROM password_resets WHERE used_at IS NULL'))[0].token_hash,crypto.createHash('sha256').update(second).digest('hex'));
    let reset;
    Object.assign(ctx,{router:{post(path,guard,fn){reset=fn}},resetLimiter:()=>{},passwordRule:z.string().min(8),hashPassword:async value=>'hash:'+value,revokeSessions:async()=>{},sha256:value=>crypto.createHash('sha256').update(value).digest('hex')});
    const resetStart=loginSource.indexOf("router.post('/reset'");vm.runInContext(loginSource.slice(resetStart,loginSource.indexOf('\n});',resetStart)+4),ctx);
    await assert.rejects(()=>reset({body:{token:first,password:'new-password'}},{json(){}}));
    await reset({body:{token:second,password:'new-password'}},{json(){}});
    await assert.rejects(()=>reset({body:{token:second,password:'new-password'}},{json(){}}));
    assert.equal((await query("SELECT password_hash FROM users WHERE id='owner'"))[0].password_hash,'hash:new-password');
  } finally {if(server)server.close();await db.close()}
});
