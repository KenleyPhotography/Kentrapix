import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import jwt from 'jsonwebtoken';

test('sensitive actions require MFA setup and a recent proof bound to this session', () => {
  const source=fs.readFileSync(new URL('../src/middleware/recent-auth.js',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('export ','');
  const config={jwtSecret:'test-secret-longer-than-32-characters',isProd:false};
  const ctx=vm.createContext({jwt,config,httpError:(status,message)=>Object.assign(new Error(message),{status})});
  vm.runInContext(source,ctx);
  const req={user:{id:'owner',role:'owner',token_version:2,mfa_enabled:false},sessionId:'session-one',cookies:{}};
  assert.throws(()=>ctx.requireRecentAuth(req,{},()=>{}),error=>error.securitySetupRequired);
  req.user.mfa_enabled=true;
  assert.throws(()=>ctx.requireRecentAuth(req,{},()=>{}),error=>error.reauthRequired);
  let token;
  ctx.issueRecentAuth(req,{cookie(name,value,options){token=value;assert.equal(options.httpOnly,true);assert.equal(options.sameSite,'strict')}});
  req.cookies.kp_reauth=token;let allowed=0;
  ctx.requireRecentAuth(req,{},()=>allowed++);assert.equal(allowed,1);
  req.sessionId='other-session';assert.throws(()=>ctx.requireRecentAuth(req,{},()=>{}));
  req.sessionId='session-one';req.user.token_version=3;assert.throws(()=>ctx.requireRecentAuth(req,{},()=>{}));
  req.user.token_version=2;req.cookies.kp_reauth=jwt.sign({sub:'owner',v:2,sid:'session-one',purpose:'reauth'},config.jwtSecret,{expiresIn:-1});
  assert.throws(()=>ctx.requireRecentAuth(req,{},()=>{}));
});

test('service worker purges legacy private caches and never falls back to private data offline', async () => {
  const handlers=new Map(),deleted=[],matches=[];
  const keys=['kentrapix-data-v1','kentrapix-media-v1','kentrapix-shell-v10','kentrapix-public-shell-v11'];
  const ctx=vm.createContext({URL,Response,Request,JSON,location:{origin:'https://test.example'},
    self:{addEventListener:(kind,fn)=>handlers.set(kind,fn),skipWaiting(){},clients:{claim:async()=>{}}},
    caches:{keys:async()=>keys,delete:async key=>{deleted.push(key)},match:async req=>{matches.push(req.url);return new Response('public asset')},open:async()=>({put:async()=>{throw Error('Private cache write')}})},
    fetch:async()=>{throw Error('offline')}});
  vm.runInContext(fs.readFileSync(new URL('../../sw.js',import.meta.url),'utf8'),ctx);
  let activation;handlers.get('activate')({waitUntil:promise=>activation=promise});await activation;
  assert.deepEqual(deleted,['kentrapix-data-v1','kentrapix-media-v1','kentrapix-shell-v10']);
  for(const path of ['/api/client/bootstrap','/api/admin/bootstrap','/media/preview/private']){
    let response;handlers.get('fetch')({request:new Request('https://test.example'+path),respondWith:promise=>response=promise});
    assert.equal((await response).status,503);assert.equal((await response).headers.get('X-KentraPix-Offline'),'1');
  }
  assert.equal(matches.length,0);
});

test('current-day reservation slots exclude elapsed hours in Haiti', () => {
  const source=fs.readFileSync(new URL('../src/lib/booking.js',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('export ','');
  const ctx=vm.createContext({process:{env:{}},query:async()=>[]});vm.runInContext(source,ctx);
  const now=Date.parse('2026-11-28T17:30:00Z');
  const settings={enabled:true,days:[6],start:'09:00',end:'17:00',durationMin:120,minNoticeDays:0,horizonDays:60};
  const slots=ctx.slotsForDay(settings,'2026-11-28',{today:'2026-11-28',now});
  assert.deepEqual(Array.from(slots),['13:00','15:00']);
});
