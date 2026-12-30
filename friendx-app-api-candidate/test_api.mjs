import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp,CATALOG,NEWS,ISSUER,API_AUDIENCE} from './server.mjs';
const now=Date.now(), exp=Math.floor(now/1000)+300;
const sourceCalls=[],dataCalls=[],memberCalls=[];
let publicError=false,newsSignedIn=false,crossRows=false;
const validCatalog={schema:'friendx.catalog/1',version:'fixture-only',generated_at:'2026-01-01T00:00:00Z',name:'fixture only',services:[{
 id:'example',name:'Fixture service',status:'demo',description:{zh:'测试',en:'fixture'},homepage:'https://example.org/',internal_secret:'DO NOT RETURN'}]};
const newsEntry=(id)=>({id,date:'2026-01-01',source:'Fixture news source',url:'https://example.org/story',zh:['标题','摘要','洞察'],en:['title','summary','insight'],v:1,recommended:true,immersive:false,anchors:{private:'DO NOT RETURN'}});
const validNews={authenticated:false,editor:false,today:'2026-01-01',items:[newsEntry('example')],statements:[newsEntry('statement')],radar:[newsEntry('radar')],csrf:'DO NOT RETURN',readIds:['private'],lastRead:{news:'private'}};
const asJSON=x=>new Response(JSON.stringify(x),{status:200,headers:{'content-type':'application/json'}});
async function fakeFetch(url,opts){
 sourceCalls.push(url);assert.equal(opts.redirect,'error');assert.equal(opts.headers.authorization,undefined);assert.equal(opts.headers.cookie,undefined);
 if(publicError)throw Error('unavailable');
 if(url===CATALOG)return asJSON(validCatalog);
 if(url===NEWS)return asJSON({...validNews,authenticated:newsSignedIn});
 throw Error('unexpected outside request');
}
const tokenA='fixture-only-token-alpha',tokenB='fixture-only-token-beta',tokenRead='fixture-only-token-read',tokenWrong='fixture-only-token-audience';
const tokens={
 [tokenA]:{iss:ISSUER,aud:API_AUDIENCE,sub:'alice-fixture',exp,scopes:['day1:read','day1:chat','tasks:read','ideas:read','agents:read']},
 [tokenB]:{iss:ISSUER,aud:API_AUDIENCE,sub:'bob-fixture',exp,scopes:['tasks:read']},
 [tokenRead]:{iss:ISSUER,aud:API_AUDIENCE,sub:'alice-fixture',exp,scopes:['day1:read']},
 [tokenWrong]:{iss:ISSUER,aud:'wrong',sub:'alice-fixture',exp,scopes:['tasks:read']}
};
async function auth(token){return tokens[token]||null;}
async function membership({issuer,subject,workspace}){
 memberCalls.push({issuer,subject,workspace});
 if((subject==='alice-fixture'&&workspace==='workspace-a')||(subject==='bob-fixture'&&workspace==='workspace-b'))
  return {issuer,subject,workspace_id:workspace,active:true,role:'member',scopes:['day1:read','day1:chat','tasks:read','ideas:read','agents:read']};
 return null;
}
async function load(q){
 dataCalls.push(q);
 return [
  {workspace_id:crossRows?'workspace-b':q.workspace,id:'own',title:'Fixture owned',owner_sub:q.subject,visibility:'private',internal_token:'DO NOT RETURN'},
  {workspace_id:q.workspace,id:'other-private',title:'Other private fixture',owner_sub:'another-member',visibility:'private'},
  {workspace_id:q.workspace,id:'shared',title:'Shared fixture',visibility:'workspace',allowed_roles:['member']},
  {workspace_id:q.workspace,id:'admin-only',title:'Admin fixture',visibility:'workspace',allowed_roles:['admin']}
 ];
}
async function start(options={}){
 const server=createApp({fetcher:fakeFetch,clock:()=>now,...options});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const req=(path,opts={})=>fetch(base+path,{redirect:'manual',...opts});
 return {req,close:()=>new Promise(resolve=>server.close(resolve))};
}
const bearer=token=>({authorization:'Bearer '+token});
const path='/v1/workspaces/workspace-a/tasks',advisor='/v1/workspaces/workspace-a/day1/chat/stream';
const bound={authenticate:auth,getMembership:membership,loadPrivate:load};
test('public catalogue anonymous exact source and field allowlist',async()=>{const s=await start();try{
 const r=await s.req('/v1/catalog',{headers:{origin:'https://external.example'}});assert.equal(r.status,200);
 const b=await r.json();assert.equal(r.headers.get('access-control-allow-origin'),'*');assert.equal(b.source.url,CATALOG);assert.equal(b.data.count,1);
 assert(!JSON.stringify(b).includes('DO NOT RETURN'));assert.equal(b.data.services[0].name,'Fixture service');
 }finally{await s.close()}
});
test('public news excludes auth, CSRF, read history and hidden metadata',async()=>{const s=await start();try{
 const r=await s.req('/v1/news',{headers:{authorization:'Bearer unauthorized-client',cookie:'sid=attacker'}});assert.equal(r.status,200);
 const body=await r.json(),txt=JSON.stringify(body);assert.equal(body.source.url,NEWS);assert.deepEqual(body.data.counts,{news:1,statements:1,radar:1});
 assert(!txt.includes('DO NOT RETURN'));assert(!txt.includes('csrf'));assert(!txt.includes('readIds'));assert(!txt.includes('anchors'));
 }finally{await s.close()}
});
test('signed-in news response rejected rather than leaked',async()=>{newsSignedIn=true;const s=await start();try{assert.equal((await s.req('/v1/news')).status,502)}finally{newsSignedIn=false;await s.close()}});
test('upstream outage explicit, no fabricated fallback',async()=>{publicError=true;const s=await start();try{
 const r=await s.req('/v1/catalog');assert.equal(r.status,502);const b=await r.json();assert.equal(b.error.code,'public_source_unavailable');assert(!Object.hasOwn(b,'data'));
 }finally{publicError=false;await s.close()}});
test('public standard OpenAPI anonymous, documented private scope and disabled advisor',async()=>{const s=await start();try{
 const r=await s.req('/openapi.json');assert.equal(r.status,200);const d=await r.json();
 assert.equal(d.openapi,'3.1.0');assert.deepEqual(d.paths['/v1/catalog'].get.security,[]);
 assert.equal(d.paths['/v1/workspaces/{workspaceId}/tasks'].get['x-required-scope'],'tasks:read');
 assert.equal(d.paths['/v1/workspaces/{workspaceId}/day1/chat/stream'].post['x-required-scope'],'day1:chat');
 }finally{await s.close()}});
test('default private routes fail closed with no authentication or tenant adapters',async()=>{const s=await start();try{
 for(const kind of ['day1','ideas','tasks','agents']){
  const p='/v1/workspaces/workspace-a/'+kind;
  const r=await s.req(p);assert.equal(r.status,401);assert(!r.headers.get('access-control-allow-origin'));
  assert.equal((await s.req(p,{headers:bearer(tokenA)})).status,503);
 }
 assert.equal((await s.req(advisor,{method:'POST',body:'{}'})).status,401);
 assert.equal((await s.req(advisor,{method:'POST',headers:bearer(tokenA),body:'{}'})).status,503);
 }finally{await s.close()}});
test('verified bearer and workspace role access returns only permitted user/shared fields',async()=>{const s=await start(bound);try{
 const r=await s.req(path,{headers:{...bearer(tokenA),'x-user':'bob-fixture','x-workspace':'workspace-b',cookie:'sid=forged'}});
 assert.equal(r.status,200);const b=await r.json();assert.deepEqual(b.data.items.map(x=>x.id),['own','shared']);
 assert(!JSON.stringify(b).includes('DO NOT RETURN'));assert.equal(dataCalls.at(-1).subject,'alice-fixture');assert.equal(dataCalls.at(-1).workspace,'workspace-a');
 }finally{await s.close()}});
test('cross-workspace token denied before reading data, and forged headers cannot grant membership',async()=>{const s=await start(bound);try{
 const n=dataCalls.length;
 assert.equal((await s.req(path,{headers:{...bearer(tokenB),'x-user':'alice-fixture','x-workspace':'workspace-a'}})).status,403);
 assert.equal(dataCalls.length,n);
 }finally{await s.close()}});
test('wrong audience and invalid token rejected',async()=>{const s=await start(bound);try{
 assert.equal((await s.req(path,{headers:bearer(tokenWrong)})).status,401);
 assert.equal((await s.req(path,{headers:bearer('not-a-valid-fixture-token')})).status,401);
 }finally{await s.close()}});
test('scope isolation denies unrelated resource before data adapter',async()=>{const s=await start(bound);try{
 const n=dataCalls.length;assert.equal((await s.req(path,{headers:bearer(tokenRead)})).status,403);assert.equal(dataCalls.length,n);
 }finally{await s.close()}});
test('cross-workspace data adapter response causes complete rejection',async()=>{crossRows=true;const s=await start(bound);try{
 const r=await s.req(path,{headers:bearer(tokenA)});assert.equal(r.status,502);assert(!Object.hasOwn(await r.json(),'data'));
 }finally{crossRows=false;await s.close()}});
test('membership lookup alone does not activate product data',async()=>{const s=await start({authenticate:auth,getMembership:membership});try{
 assert.equal((await s.req(path,{headers:bearer(tokenA)})).status,503);
 }finally{await s.close()}});
test('advisor requires day1:chat scope, but returns disabled even with valid member; never invokes data or model',async()=>{const s=await start(bound);try{
 const n=dataCalls.length;
 const r=await s.req(advisor,{method:'POST',headers:{...bearer(tokenA),'content-type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:'fake prompt'}]})});
 assert.equal(r.status,503);assert.equal((await r.json()).error.code,'advisor_tenant_binding_not_configured');
 assert.equal((await s.req(advisor,{method:'POST',headers:bearer(tokenRead),body:'{}'})).status,403);
 assert.equal(dataCalls.length,n);
 }finally{await s.close()}});
test('public CORS wildcard, private preflight only approved origins',async()=>{const s=await start({...bound,privateOrigins:['https://approved.example']});try{
 const opt=origin=>({method:'OPTIONS',headers:{origin,'access-control-request-method':'GET'}});
 assert.equal((await s.req(path,opt('https://unapproved.example'))).status,403);
 const r=await s.req(path,opt('https://approved.example'));assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),'https://approved.example');
 assert.equal((await s.req('/v1/catalog',opt('https://external.example'))).headers.get('access-control-allow-origin'),'*');
 }finally{await s.close()}});
test('arbitrary URLs, query tokens and writes rejected',async()=>{const s=await start(bound);try{
 assert.equal((await s.req('/v1/catalog?url=https://evil.example')).status,400);
 assert.equal((await s.req('/v1/internal/secrets',{headers:bearer(tokenA)})).status,404);
 assert.equal((await s.req(path,{method:'POST',headers:bearer(tokenA),body:'{}'})).status,405);
 }finally{await s.close()}});
test('bounded rate limit',async()=>{const s=await start(bound);try{
 for(let i=0;i<40;i++)assert.equal((await s.req(path,{headers:bearer(tokenA)})).status,200);
 const r=await s.req(path,{headers:bearer(tokenA)});assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'60');
 }finally{await s.close()}});
