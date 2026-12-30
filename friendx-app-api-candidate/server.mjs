import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CATALOG='https://friendx.top/agent/catalog.json';
export const NEWS='https://news.friendx.top/feed';
export const ISSUER='https://id.friendx.top';
export const API_AUDIENCE='friendx-app-api';
const OPENAPI=JSON.parse(readFileSync(new URL('./openapi.json',import.meta.url),'utf8'));
const PRIVATE_KINDS=['day1','ideas','tasks','agents'];
const PRIVATE_FIELDS={
 day1:['id','title','body','status','created_at','updated_at'],
 ideas:['id','title','body','status','created_at','updated_at'],
 tasks:['id','title','body','status','due_at','created_at','updated_at'],
 agents:['id','name','description','status','updated_at']
};
const ID=/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const validID=v=>typeof v==='string'&&ID.test(v);
const string=(v,max=4000)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const safeSubject=v=>string(v,255)&&!/[\s\u0000-\u001f]/u.test(v);
const ensure=(x,code=502)=>{if(!x)throw {code}};
function httpsURL(value){
 if(!string(value,2048))return null;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null}catch{return null}
}
function validDate(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))}
function safeArticle(x,category){
 ensure(x&&validID(x.id)&&validDate(x.date)&&string(x.source,300)&&httpsURL(x.url)&&Number.isSafeInteger(x.v)&&x.v>0);
 for(const lang of ['zh','en'])ensure(Array.isArray(x[lang])&&x[lang].length===3&&x[lang].every(v=>string(v)));
 return {id:x.id,date:x.date,source:x.source,url:httpsURL(x.url),category,version:x.v,
  zh:{title:x.zh[0],summary:x.zh[1],insight:x.zh[2]},en:{title:x.en[0],summary:x.en[1],insight:x.en[2]},
  recommended:x.recommended===true,has_immersive_view:x.immersive===true};
}
export function normalizeNews(x){
 ensure(x&&x.authenticated===false&&x.editor===false&&validDate(x.today));
 const names=[['items','news'],['statements','statements'],['radar','radar']];
 const groups={};let ids=new Set();
 for(const [key,cat] of names){
  ensure(Array.isArray(x[key])&&x[key].length<=300);
  groups[cat]=x[key].map(item=>{const a=safeArticle(item,cat);ensure(!ids.has(a.id));ids.add(a.id);return a});
 }
 return {today:x.today,counts:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.length])),...groups};
}
export function normalizeCatalog(x){
 ensure(x&&x.schema==='friendx.catalog/1'&&string(x.version,64)&&string(x.name,256)&&Array.isArray(x.services)&&x.services.length<=500);
 const seen=new Set();
 const services=x.services.map(s=>{
  ensure(s&&validID(s.id)&&!seen.has(s.id)&&string(s.name,256)&&string(s.status,64)&&s.description&&string(s.description.zh,4000)&&string(s.description.en,4000));
  ensure(s.homepage===null||httpsURL(s.homepage));seen.add(s.id);
  return {id:s.id,name:s.name,status:s.status,description:{zh:s.description.zh,en:s.description.en},homepage:s.homepage===null?null:httpsURL(s.homepage)};
 });
 return {directory_schema:x.schema,directory_version:x.version,generated_at:string(x.generated_at,80)?x.generated_at:null,name:x.name,count:services.length,services};
}
async function boundedJson(r,max=4*1024*1024){
 ensure(r.ok&&r.headers.get('content-type')?.toLowerCase().includes('json'));
 const len=r.headers.get('content-length');ensure(!len||(/^\d+$/.test(len)&&Number(len)<=max));
 let n=0,p=[];if(r.body)for await(const chunk of r.body){n+=chunk.byteLength;ensure(n<=max);p.push(Buffer.from(chunk));}
 return JSON.parse(Buffer.concat(p).toString('utf8'));
}
async function readReqJson(req,max=131072){
 const ct=req.headers['content-type']||'';
 ensure(ct.toLowerCase().includes('application/json'),400);
 let n=0,chunks=[];
 for await(const chunk of req){
  n+=chunk.byteLength;
  ensure(n<=max,400);
  chunks.push(Buffer.from(chunk));
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw {code:400};}
}
function privateRows(rows,kind,workspace,subject,role){
 ensure(Array.isArray(rows)&&rows.length<=500);
 const seen=new Set(),result=[];
 for(const r of rows){
  ensure(r&&r.workspace_id===workspace&&validID(r.id)&&!seen.has(r.id)&&['private','workspace'].includes(r.visibility));
  seen.add(r.id);
  if(r.visibility==='private'){ensure(safeSubject(r.owner_sub));if(r.owner_sub!==subject)continue;}
  else{ensure(Array.isArray(r.allowed_roles)&&r.allowed_roles.length<=12&&r.allowed_roles.every(validID));if(!r.allowed_roles.includes(role))continue;}
  const entry={};
  for(const k of PRIVATE_FIELDS[kind])if(Object.hasOwn(r,k)){
   ensure(r[k]===null||string(r[k],k==='body'?16000:1000));entry[k]=r[k];
  }
  result.push(entry);
 }
 return result;
}
function publicHeaders(res){
 res.setHeader('Access-Control-Allow-Origin','*');
 res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
 res.setHeader('Access-Control-Allow-Headers','Accept');
}
function privateCORS(res,origin,origins,method){
 if(origin&&origins.has(origin)){
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Methods',method+', OPTIONS');
  res.setHeader('Access-Control-Allow-Headers',method==='POST'?'Authorization, Accept, Content-Type':'Authorization, Accept');
 }
}
const scopeFor=kind=>kind+':read';
const publicPaths=new Set(['/','/openapi.json','/v1/openapi.json','/v1/catalog','/v1/news','/v1/capabilities']);
function json(res,status,body){res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(body));}
const msg={
 400:'Invalid request.',401:'A valid, scoped API access token is required.',403:'You do not have permission for this workspace or resource.',
 404:'Resource not found.',405:'Method not allowed.',429:'Too many requests.',
 502:'The upstream response was unavailable or invalid.',503:'This service or authorization binding is not yet configured.'
};
function response(res,code,reason){
 if(code===401)res.setHeader('WWW-Authenticate','Bearer realm="friendx-app-api"');
 json(res,code,{schema:'friendx.app/1',status:'unavailable',error:{code:reason||({400:'bad_request',401:'authentication_required',403:'forbidden',404:'not_found',405:'method_not_allowed',429:'rate_limit',502:'upstream_unavailable',503:'not_configured'})[code],message:msg[code]}});
}

function validateChatBody(body){
 ensure(body&&typeof body==='object'&&!Array.isArray(body),400);
 const allowedKeys=new Set(['messages','conversation_id']);
 for(const k of Object.keys(body))ensure(allowedKeys.has(k),400);
 ensure(Array.isArray(body.messages)&&body.messages.length>=1&&body.messages.length<=50,400);
 for(const m of body.messages){
  ensure(m&&typeof m==='object'&&!Array.isArray(m),400);
  const mKeys=Object.keys(m);
  ensure(mKeys.length===2&&mKeys.includes('role')&&mKeys.includes('content'),400);
  ensure(m.role==='user'||m.role==='assistant',400);
  ensure(string(m.content,8000)&&m.content.trim().length>0,400);
 }
 const last=body.messages[body.messages.length-1];
 ensure(last.role==='user',400);
 let conversationId=null;
 if(body.conversation_id!==undefined&&body.conversation_id!==null){
  ensure(validID(body.conversation_id),400);
  conversationId=body.conversation_id;
 }
 return {userMessage:last.content.trim(),conversationId};
}

export function createApp({
 fetcher=fetch,
 authenticate=null,
 getMembership=null,
 loadPrivate=null,
 ensureUserWorkspace=null,
 day1Tenant=null,
 day1Chat=null,
 issuer=ISSUER,
 clock=Date.now,
 privateOrigins=[],
 allowLoopbackOrigins=false,
 trustLoopbackProxy=false,
 subjectRateLimit=40,
 chatRateLimit=20
}={}){
 const bound=typeof authenticate==='function'&&typeof getMembership==='function';
 const dataBound=bound&&typeof loadPrivate==='function';
 const chatBound=bound&&typeof day1Chat==='function';
 const origins=new Set(privateOrigins.filter(x=>{
  try{
   const u=new URL(x);
   if(u.origin!==x)return false;
   if(u.protocol==='https:')return true;
   if(allowLoopbackOrigins&&u.protocol==='http:'&&(u.hostname==='127.0.0.1'||u.hostname==='localhost'))return true;
   return false;
  }catch{return false}
 }));
 const cache=new Map(),inflight=new Map(),buckets=new Map(),subjectBuckets=new Map(),chatBuckets=new Map(),activeStreams=new Set();
 function take(map,key,limit){
  const now=clock();if(map.size>=5000)for(const [k,v] of map)if(v.until<=now)map.delete(k);
  if(!map.has(key)&&map.size>=5000)return false;
  let b=map.get(key);if(!b||b.until<=now){b={until:now+60000,n:0};map.set(key,b)}return ++b.n<=limit;
 }
 async function publicData(kind){
  const src=kind==='catalog'?CATALOG:NEWS;
  const former=cache.get(kind);
  if(former&&former.expires>clock())return former;
  if(inflight.has(kind))return inflight.get(kind);
  const promise=(async()=>{
   const r=await fetcher(src,{method:'GET',headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
   const raw=await boundedJson(r);
   const data=kind==='catalog'?normalizeCatalog(raw):normalizeNews(raw);
   const entry={source_url:src,fetched_at:new Date(clock()).toISOString(),data,expires:clock()+30000};
   cache.set(kind,entry);return entry;
  })();
  inflight.set(kind,promise);
  try{return await promise}finally{inflight.delete(kind)}
 }
 async function handler(req,res){
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
  ensure(typeof req.url==='string'&&req.url.length<=2048&&req.url.startsWith('/')&&!req.url.startsWith('//')&&!req.url.includes('\\')&&!req.url.includes('#'),400);
  const u=new URL(req.url,'http://127.0.0.1'),path=u.pathname;
  ensure(req.url===path+u.search,400);

  const publicRoute=publicPaths.has(path);
  const meRoute=path==='/v1/me';
  const pm=/^\/v1\/workspaces\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\/(day1|ideas|tasks|agents)$/.exec(path);
  const advisor=/^\/v1\/workspaces\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\/day1\/chat\/stream$/.exec(path);
  const convList=/^\/v1\/workspaces\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\/day1\/conversations$/.exec(path);
  const convMsgs=/^\/v1\/workspaces\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\/day1\/conversations\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\/messages$/.exec(path);
  const memList=/^\/v1\/workspaces\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\/day1\/memories$/.exec(path);
  const memDel=/^\/v1\/workspaces\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\/day1\/memories\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})$/.exec(path);

  if(!publicRoute&&!meRoute&&!pm&&!advisor&&!convList&&!convMsgs&&!memList&&!memDel)return response(res,404);

  const expectedMethod=advisor?'POST':(memDel?'DELETE':'GET');
  if(publicRoute)publicHeaders(res);else privateCORS(res,req.headers.origin,origins,expectedMethod);
  const clientIp=(trustLoopbackProxy&&(req.socket.remoteAddress==='127.0.0.1'||req.socket.remoteAddress==='::ffff:127.0.0.1')&&typeof req.headers['x-real-ip']==='string'&&req.headers['x-real-ip'].trim())?req.headers['x-real-ip'].trim():(req.socket.remoteAddress||'unknown');
  if(!take(buckets,clientIp,120)){res.setHeader('Retry-After','60');return response(res,429);}
  ensure(!u.search,400);

  if(req.method==='OPTIONS'){
   if(!publicRoute&&!origins.has(req.headers.origin))return response(res,403);
   ensure(!req.headers['access-control-request-method']||req.headers['access-control-request-method']===expectedMethod,405);
   return json(res,200,{status:'ok'});
  }
  if(req.method!==expectedMethod){res.setHeader('Allow',expectedMethod+', OPTIONS');return response(res,405);}

  if(path==='/openapi.json'||path==='/v1/openapi.json'){
   res.setHeader('Cache-Control','public, max-age=60');return json(res,200,OPENAPI);
  }
  if(path==='/'||path==='/v1/capabilities'){
   return json(res,200,{schema:'friendx.app/1',status:'ok',public_reads:['/v1/catalog','/v1/news'],documentation:'/openapi.json',
    protected_reads:PRIVATE_KINDS.map(kind=>({path:'/v1/workspaces/{workspaceId}/'+kind,scope:scopeFor(kind),state:dataBound?'authorized_source_required':'not_configured'})),
    advisor:{path:'/v1/workspaces/{workspaceId}/day1/chat/stream',method:'POST',scope:'day1:chat',state:chatBound?'ready':'not_configured',reason:chatBound?undefined:'tenant_safe_advisor_binding_required'},
    writes:chatBound?'day1_chat_only':'not_implemented'});
  }
  if(path==='/v1/catalog'||path==='/v1/news'){
   const resource=path.slice(4);
   try{
    const {data,source_url,fetched_at}=await publicData(resource);
    res.setHeader('Cache-Control','public, max-age=30');
    return json(res,200,{schema:'friendx.app/1',resource,status:'ready',source:{url:source_url,fetched_at},data});
   }catch{return response(res,502,'public_source_unavailable')}
  }

  // Protected route: bearer only. No query/cookie login and never accept claimed user/workspace headers.
  const auth=req.headers.authorization;
  if(req.headersDistinct.authorization?.length!==1||typeof auth!=='string'||!/^Bearer [A-Za-z0-9._~-]{8,8192}$/.test(auth))return response(res,401);
  if(!bound)return response(res,503,'identity_binding_not_configured');
  let p;try{p=await authenticate(auth.slice(7));}catch{return response(res,401);}
  if(!p||p.iss!==issuer||p.aud!==API_AUDIENCE||!safeSubject(p.sub)||!Number.isSafeInteger(p.exp)||p.exp*1000<=clock()||
     !Array.isArray(p.scopes)||!p.scopes.every(x=>typeof x==='string'))return response(res,401);
  const subKey=p.iss+'|'+p.sub;
  if(!take(subjectBuckets,subKey,subjectRateLimit)){res.setHeader('Retry-After','60');return response(res,429);}

  if(meRoute){
   if(typeof ensureUserWorkspace!=='function')return response(res,503,'workspace_binding_not_configured');
   if(!p.scopes.includes('day1:read')&&!p.scopes.includes('day1:chat'))return response(res,403);
   try{
    const profile=await ensureUserWorkspace({issuer:p.iss,subject:p.sub,nickname:typeof p.nickname==='string'?p.nickname:''});
    return json(res,200,{schema:'friendx.app/1',resource:'me',status:'ready',data:profile});
   }catch{return response(res,502,'workspace_source_unavailable')}
  }

  const workspace=(advisor||convList||convMsgs||memList||memDel||pm)[1];
  const kind=advisor||convList||convMsgs||memList||memDel?'day1':pm[2];
  const scope=advisor?'day1:chat':'day1:read';
  const reqScope=pm?scopeFor(kind):scope;
  if(!p.scopes.includes(reqScope))return response(res,403);

  let membership;try{membership=await getMembership({issuer:p.iss,subject:p.sub,workspace});}catch{return response(res,503,'membership_source_unavailable');}
  if(!membership||membership.workspace_id!==workspace||membership.subject!==p.sub||membership.issuer!==p.iss||membership.active!==true||
      !validID(membership.role)||!Array.isArray(membership.scopes)||!membership.scopes.includes(reqScope))return response(res,403);

  if(convList){
   if(!day1Tenant)return response(res,503,'day1_tenant_not_configured');
   const items=await day1Tenant.listConversations({issuer:p.iss,workspace,subject:p.sub});
   return json(res,200,{schema:'friendx.app/1',resource:'day1_conversations',status:'ready',workspace_id:workspace,data:{items,count:items.length}});
  }
  if(convMsgs){
   if(!day1Tenant)return response(res,503,'day1_tenant_not_configured');
   const result=await day1Tenant.listMessages({issuer:p.iss,workspace,subject:p.sub,conversationId:convMsgs[2]});
   if(!result)return response(res,404);
   return json(res,200,{schema:'friendx.app/1',resource:'day1_messages',status:'ready',workspace_id:workspace,data:result});
  }
  if(memList){
   if(!day1Tenant)return response(res,503,'day1_tenant_not_configured');
   const items=await day1Tenant.listMemories({issuer:p.iss,workspace,subject:p.sub});
   return json(res,200,{schema:'friendx.app/1',resource:'day1_memories',status:'ready',workspace_id:workspace,data:{items,count:items.length}});
  }
  if(memDel){
   if(!day1Tenant)return response(res,503,'day1_tenant_not_configured');
   const ok=await day1Tenant.deleteMemory({issuer:p.iss,workspace,subject:p.sub,memoryId:memDel[2]});
   if(!ok)return response(res,404);
   return json(res,200,{schema:'friendx.app/1',resource:'day1_memory',status:'deleted',workspace_id:workspace,id:memDel[2]});
  }

  if(advisor){
   if(!chatBound)return response(res,503,'advisor_tenant_binding_not_configured');
   const rawBody=await readReqJson(req);
   const {userMessage,conversationId}=validateChatBody(rawBody);
   if(!take(chatBuckets,subKey,chatRateLimit)){res.setHeader('Retry-After','60');return response(res,429,'chat_rate_limit');}
   if(activeStreams.has(subKey))return response(res,429,'concurrent_chat_in_progress');
   activeStreams.add(subKey);
   const ac=new AbortController();
   req.on('close',()=>ac.abort());
   let headersSent=false;
   const sendEvent=(obj)=>{
    if(res.writableEnded)return;
    if(!headersSent){
     headersSent=true;
     res.statusCode=200;
     res.setHeader('Content-Type','text/event-stream; charset=utf-8');
     res.setHeader('Cache-Control','no-cache, no-transform');
     res.setHeader('Connection','keep-alive');
     res.write(': connected\n\n');
    }
    res.write('data: '+JSON.stringify(obj)+'\n\n');
   };
   try{
    await day1Chat({
     issuer:p.iss,
     subject:p.sub,
     workspace,
     role:membership.role,
     userMessage,
     conversationId,
     signal:ac.signal,
     emit:sendEvent
    });
    if(headersSent&&!res.writableEnded)res.end();
    else if(!headersSent)return response(res,502,'advisor_empty_stream');
   }catch(err){
    if(err?.code===404&&!headersSent)return response(res,404);
    if(err?.code===400&&!headersSent)return response(res,400);
    if(headersSent&&!res.writableEnded){
     sendEvent({type:'error',status:502,detail:'对话服务暂时不可用，请稍后重试。'});
     res.end();
    }else if(!headersSent){
     return response(res,502,'advisor_upstream_failed');
    }
   }finally{
    activeStreams.delete(subKey);
   }
   return;
  }

  if(!dataBound)return response(res,503,'authorized_product_source_not_configured');
  try{
   const raw=await loadPrivate({kind,issuer:p.iss,subject:p.sub,workspace,role:membership.role,scope:reqScope});
   const items=privateRows(raw,kind,workspace,p.sub,membership.role);
   return json(res,200,{schema:'friendx.app/1',resource:kind,status:'ready',scope:'workspace',workspace_id:workspace,data:{items,count:items.length}});
  }catch{return response(res,502,'authorized_product_source_unavailable')}
 }
 const server=createServer({maxHeaderSize:16384,requestTimeout:65000,headersTimeout:10000},(req,res)=>{
  handler(req,res).catch(e=>{if(res.headersSent)return res.destroy();response(res,[400,401,403,404,405,429,502,503].includes(e?.code)?e.code:400)});
 });
 const cleanup=setInterval(()=>{const n=clock();for(const map of [buckets,subjectBuckets,chatBuckets])for(const[k,v]of map)if(v.until<=n)map.delete(k)},60000).unref();
 server.on('close',()=>clearInterval(cleanup));
 return server;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const port=Number(process.argv[2]??14003);
 ensure(Number.isSafeInteger(port)&&port>=0&&port<=65535,400);
 const app=createApp();
 app.listen(port,'127.0.0.1',()=>console.log('FriendX App API candidate: '+app.address().port+' loopback; public reads only; protected routes fail closed'));
}
