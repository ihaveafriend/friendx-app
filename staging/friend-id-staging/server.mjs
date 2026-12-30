import express from 'express';
import {Provider,errors} from 'oidc-provider';
import {randomBytes,createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {openStorage} from './storage.mjs';
import {verifyLegacy,LegacyUnavailable,getRegistrationStatus,registerLegacy,RegistrationRejected,RegistrationUncertain} from './bridge.mjs';
import {homepage,loginPage,errorPage,registerPage,registrationComplete,logoutConfirm,passwordToggleScript} from './ui.mjs';
import {getCatalogue} from './catalogue.mjs';
import {accountClient,accountClientId,installAccountRoutes,readCookie} from './account-center.mjs';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

const hash=s=>createHash('sha256').update(s).digest('hex');
const passwordScriptHash=createHash('sha256').update(passwordToggleScript,'utf8').digest('base64');
const random=()=>randomBytes(32).toString('base64url');
const approvedHosts=new Set(['chat.friendx.top','live.friendx.top']);
export const NATIVE_APP_CLIENT_ID='friendx-app';
export const NATIVE_APP_RESOURCE='urn:friendx:app-api';
export const NATIVE_APP_AUDIENCE='friendx-app-api';
export const NATIVE_APP_SCOPES=['openid','profile','offline_access','day1:read','day1:chat'];
const NATIVE_APP_API_SCOPES=new Set(['day1:read','day1:chat']);
const PROD_APP_ORIGIN='https://friendx.top';

function safeEqual(a,b){
 if(typeof a!=='string'||typeof b!=='string')return false;
 const ba=Buffer.from(a,'utf8'),bb=Buffer.from(b,'utf8');
 return ba.length===bb.length&&timingSafeEqual(ba,bb);
}

function isLoopbackHttp(u){
 return u.protocol==='http:'&&(u.hostname==='127.0.0.1'||u.hostname==='localhost')&&!u.username&&!u.password;
}

function isNativeAppRedirect(uri,stagingOrTest){
 if(uri==='top.friendx.wrapper:/oauth/callback'||uri==='https://friendx.top/app/callback')return true;
 if(stagingOrTest){
  try{
   const u=new URL(uri);
   if(isLoopbackHttp(u)&&u.pathname==='/app/callback'&&!u.search&&!u.hash&&u.href===uri)return true;
  }catch{}
 }
 return false;
}

function checkConfig(c,test){
 const staging=c.staging===true;
 const relaxed=test||staging;
 if(!relaxed&&c.issuer!=='https://id.friendx.top')throw Error('Production issuer must be https://id.friendx.top');
 if(staging){
  const iu=new URL(c.issuer);
  if(!isLoopbackHttp(iu)||iu.pathname!=='/'||iu.search||iu.hash)throw Error('Staging issuer must be loopback HTTP origin');
 }
 const l=new URL(c.legacy);
 if(l.protocol!=='http:'||l.hostname!=='127.0.0.1'||l.username||l.password||l.pathname!=='/'||l.search||l.hash||(!relaxed&&l.port!=='3910'))throw Error('Legacy verifier must be approved loopback Chat server');
 if(!Number.isInteger(c.port)||c.port<1024||c.port>65535)throw Error('invalid port');
 if(!c.db||(!test&&c.db===':memory:'))throw Error('persistent database required');
 if(!Array.isArray(c.cookieKeys)||c.cookieKeys.length<2||c.cookieKeys.some(k=>typeof k!=='string'||k.length<43))throw Error('invalid cookie keys');
 if(!Array.isArray(c.jwks?.keys)||!c.jwks.keys.some(k=>k.d&&k.kty==='RSA'&&k.kid))throw Error('private RSA signing key required');
 if(!Array.isArray(c.clients))throw Error('invalid clients');
 if(c.introspection_secret!==undefined&&(typeof c.introspection_secret!=='string'||c.introspection_secret.length<32))throw Error('invalid introspection secret');
 if(c.registration_enabled!==undefined&&typeof c.registration_enabled!=='boolean')throw Error('invalid registration setting');
 if(c.account_center!==undefined&&typeof c.account_center?.enabled!=='boolean')throw Error('invalid account-center setting');
 if(c.clients.some(x=>x.client_id===accountClientId))throw Error('reserved account-center client ID');
 let seen=new Set();
 for(const client of c.clients){
  if(!/^[a-zA-Z0-9_-]{3,64}$/.test(client.client_id)||seen.has(client.client_id))throw Error('invalid/duplicate client id');
  seen.add(client.client_id);
  if(!Array.isArray(client.redirect_uris)||!client.redirect_uris.length)throw Error('callback required');
  const isNative=client.client_id===NATIVE_APP_CLIENT_ID;
  const origin=new Map([['friend-news','https://news.friendx.top'],['friend-skill','https://skill.friendx.top']]).get(client.client_id);
  const experience=client.client_id==='friend-experience';
  const office=client.client_id==='friend-office';
  if(typeof client.client_id!=='string')throw Error('invalid client type');
  if(isNative){
   if(client.token_endpoint_auth_method!=='none')throw Error('native app client must be public (auth method none)');
   if(client.client_secret)throw Error('native public client must not have client_secret');
   for(const uri of client.redirect_uris){
    if(!isNativeAppRedirect(uri,relaxed))throw Error('native app callback not approved: '+uri);
   }
   continue;
  }
  if(origin&&(client.redirect_uris.length!==1||client.redirect_uris[0]!==origin+'/oidc/callback'||client.login_entry!==origin+'/login'||client.token_endpoint_auth_method!=='client_secret_basic'))throw Error('invalid product client');
  if(experience&&(client.redirect_uris.length!==1||client.redirect_uris[0]!=='https://experience.friendx.top/callback'||client.login_entry!=='https://experience.friendx.top/login'||client.token_endpoint_auth_method!=='client_secret_basic'))throw Error('invalid experience client');
  if(office&&(client.redirect_uris.length!==1||client.redirect_uris[0]!=='https://office.friendx.top/workspace/callback'||client.login_entry!=='https://office.friendx.top/workspace/login'||client.token_endpoint_auth_method!=='client_secret_basic'))throw Error('invalid office client');
  for(const uri of client.redirect_uris){
   const u=new URL(uri);
   if(!relaxed&&(u.protocol!=='https:'||!origin&&!experience&&!office&&!approvedHosts.has(u.hostname)||u.port||u.hostname!==u.host))throw Error('callback host not approved');
   if(u.username||u.password||u.hash||u.search||uri.includes('*')||u.href!==uri)throw Error('callback must be exact');
  }
  if(client.login_entry!==undefined){
   const launch=new URL(client.login_entry);
   if(!relaxed&&(launch.protocol!=='https:'||!origin&&!experience&&!office&&!approvedHosts.has(launch.hostname)||launch.port||launch.hostname!==launch.host))throw Error('login entry host not approved');
   if(launch.username||launch.password||launch.hash||launch.search||client.login_entry.includes('*')||launch.href!==client.login_entry)throw Error('login entry must be exact');
   if(!client.redirect_uris.some(callback=>new URL(callback).origin===launch.origin))throw Error('product login entry must match client callback origin');
  }
  if(client.token_endpoint_auth_method!=='client_secret_basic'&&(!test||client.token_endpoint_auth_method!=='none'))throw Error('confidential client required');
  if(client.token_endpoint_auth_method==='client_secret_basic'&&(typeof client.client_secret!=='string'||client.client_secret.length<43))throw Error('strong server-side client secret required');
 }
}

export function makeServer(config,{test=false}={}){
 checkConfig(config,test);
 const staging=config.staging===true;
 const insecureCookies=test||staging;
 const issuerUrl=new URL(config.issuer);
 const store=openStorage(config.db);
 const clients=config.clients.map(c=>{
  const isNative=c.client_id===NATIVE_APP_CLIENT_ID;
  const base={
   client_id:c.client_id,
   client_name:c.client_name??c.client_id,
   redirect_uris:c.redirect_uris,
   response_types:['code'],
   grant_types:isNative?['authorization_code','refresh_token']:['authorization_code'],
   token_endpoint_auth_method:c.token_endpoint_auth_method,
   application_type:isNative?'native':'web'
  };
  if(c.token_endpoint_auth_method!=='none')base.client_secret=c.client_secret;
  return base;
 });
 const center=accountClient(config);if(center)clients.push(center);
 const products=getCatalogue(config,test||staging);
 const known=new Set(clients.map(c=>c.client_id));
 const regEnabled=config.registration_enabled===true;
 const quota=()=>getRegistrationStatus(config.legacy);
 const bucket=s=>createHmac('sha256',config.cookieKeys[0]).update(s).digest('hex');

 const accessTokenTTL=Number.isSafeInteger(config.accessTokenTTL)&&config.accessTokenTTL>0?config.accessTokenTTL:300;
 const refreshTokenTTL=Number.isSafeInteger(config.refreshTokenTTL)&&config.refreshTokenTTL>0?config.refreshTokenTTL:30*24*3600;
 const grantTTL=Math.max(3600,refreshTokenTTL);

 const provider=new Provider(config.issuer,{
  clients,adapter:store.Adapter,
  jwks:config.jwks,
  cookies:{keys:config.cookieKeys,long:{httpOnly:true,sameSite:'lax',secure:!insecureCookies},short:{httpOnly:true,sameSite:'lax',secure:!insecureCookies}},
  pkce:{required:()=>true},
  scopes:['openid','profile','offline_access'],
  claims:{profile:['preferred_username','name']},
  rotateRefreshToken:true,
  issueRefreshToken:async(_ctx,client)=>{
   if(client.clientId!==NATIVE_APP_CLIENT_ID)return false;
   return client.grantTypeAllowed('refresh_token');
  },
  features:{
   devInteractions:{enabled:false},
   registration:{enabled:false},
   revocation:{enabled:true},
   resourceIndicators:{
    enabled:true,
    defaultResource:(_ctx,client)=>client?.clientId===NATIVE_APP_CLIENT_ID?NATIVE_APP_RESOURCE:undefined,
    useGrantedResource:()=>true,
    getResourceServerInfo:(_ctx,resourceIndicator,client)=>{
     if(client?.clientId===NATIVE_APP_CLIENT_ID&&resourceIndicator===NATIVE_APP_RESOURCE){
      return {
       scope:'day1:read day1:chat',
       audience:NATIVE_APP_AUDIENCE,
       accessTokenTTL,
       accessTokenFormat:'opaque'
      };
     }
     throw new errors.InvalidTarget('unsupported resource indicator');
    }
   },
   rpInitiatedLogout:{
    enabled:true,
    logoutSource:(ctx,form)=>{ctx.body=logoutConfirm(form)},
    postLogoutSuccessSource:ctx=>{ctx.body=errorPage('已退出统一登录','Friend ID 的登录状态已结束。')}
   }
  },
  ttl:{
   AccessToken:accessTokenTTL,
   AuthorizationCode:60,
   Grant:grantTTL,
   IdToken:accessTokenTTL,
   Interaction:900,
   RefreshToken:refreshTokenTTL,
   Session:1800
  },
  findAccount:async(_ctx,id)=>{
   const found=store.accountRead(id);if(!found)return;
   return {accountId:id,claims:async()=>({sub:id,name:found.nickname,preferred_username:found.nickname})};
  },
  async loadExistingGrant(ctx){
   const o=ctx.oidc;
   const id=o.result?.consent?.grantId||o.session.grantIdFor(o.client.clientId);
   if(id){
    const existing=await provider.Grant.find(id);
    if(existing)return existing;
   }
   if(!o.session.accountId||!known.has(o.client.clientId))return;
   const scopes=(o.params.scope||'').split(/\s+/).filter(Boolean);
   if(!scopes.includes('openid'))return;
   if(o.client.clientId===NATIVE_APP_CLIENT_ID){
    const allowed=new Set(NATIVE_APP_SCOPES);
    if(!scopes.every(s=>allowed.has(s)))return;
    const grant=new provider.Grant({accountId:o.session.accountId,clientId:o.client.clientId});
    const oidcScopes=scopes.filter(s=>!NATIVE_APP_API_SCOPES.has(s));
    const apiScopes=scopes.filter(s=>NATIVE_APP_API_SCOPES.has(s));
    grant.addOIDCScope(oidcScopes.join(' '));
    if(apiScopes.length)grant.addResourceScope(NATIVE_APP_RESOURCE,apiScopes.join(' '));
    const grantId=await grant.save();
    o.session.grantIdFor(o.client.clientId,grantId);
    return grant;
   }
   if(!scopes.every(s=>s==='openid'||s==='profile'))return;
   const grant=new provider.Grant({accountId:o.session.accountId,clientId:o.client.clientId});
   grant.addOIDCScope('openid profile');
   const grantId=await grant.save();
   o.session.grantIdFor(o.client.clientId,grantId);
   return grant;
  },
  renderError(ctx){ctx.type='html';ctx.body=errorPage('请求无法完成','请返回发起登录的产品重新开始。无效回调、权限或会话将被拒绝。');}
 });

 provider.on('revocation.success',async(ctx)=>{
  try{
   const grantId=ctx.oidc?.entities?.RefreshToken?.grantId||ctx.oidc?.entities?.AccessToken?.grantId;
   if(grantId)await new store.Adapter('Grant').revokeByGrantId(grantId);
  }catch{}
 });

 provider.proxy=!insecureCookies;
 const app=express();
 const returnHint='friend_id_return_product', retryHint='friend_id_navigation_retried';
 const retryFor=req=>{
  const key=(req.headers.cookie??'').split(/; */).find(x=>x.startsWith(returnHint+'='))?.slice(returnHint.length+1);
  return config.clients.find(c=>c.client_id===key&&c.login_entry)?.login_entry||'/account/login';
 };
 const recoverNavigation=(req,res,err,status=400)=>{
  const category=err instanceof errors.SessionNotFound?'session-missing':err?.name==='InvalidRequest'?'invalid-request':err?.name==='SyntaxError'?'bad-form':'navigation-rejected';
  console.warn('Friend ID: '+category);
  const entry=retryFor(req),attempted=(req.headers.cookie??'').split(/; */).some(x=>x===retryHint+'=1');
  if(req.method==='GET'&&category==='session-missing'&&entry!=='/account/login'&&!attempted){
   res.cookie(retryHint,'1',{httpOnly:true,secure:!insecureCookies,sameSite:'lax',path:'/',maxAge:120000});
   return res.redirect(303,entry);
  }
  return res.status(status).type('html').send(errorPage('登录未完成','登录状态可能已过期或无法继续。请返回产品重新登录，不需要再次注册。',retryFor(req)));
 };
 app.disable('x-powered-by');if(!insecureCookies)app.set('trust proxy','loopback');

 // Direct loopback-only authenticated introspection endpoint (before HTTPS host check so local API can call 127.0.0.1:3935 directly).
 app.post('/internal/introspect',express.json({limit:'8kb'}),async(req,res)=>{
  const remote=req.socket.remoteAddress||'';
  const directLoopback=remote==='127.0.0.1'||remote==='::1'||remote==='::ffff:127.0.0.1';
  const hasProxyHeaders=Boolean(req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']||req.headers['x-real-ip']);
  if(!directLoopback||hasProxyHeaders)return res.status(403).json({active:false});
  if(!config.introspection_secret)return res.status(503).json({active:false,error:'introspection_not_configured'});
  const auth=req.headers.authorization;
  if(typeof auth!=='string'||!auth.startsWith('Bearer ')||!safeEqual(auth.slice(7),config.introspection_secret))return res.status(401).json({active:false});
  const token=req.body?.token;
  if(typeof token!=='string'||token.length<8||token.length>4096)return res.json({active:false});
  try{
   const at=await provider.AccessToken.find(token);
   if(!at||at.isExpired||!at.accountId)return res.json({active:false});
   if(at.grantId){
    const grant=await provider.Grant.find(at.grantId);
    if(!grant||grant.isExpired)return res.json({active:false});
   }
   const acct=store.accountRead(at.accountId);
   if(!acct)return res.json({active:false});
   return res.json({
    active:true,
    iss:config.issuer,
    sub:at.accountId,
    client_id:at.clientId,
    aud:at.aud||null,
    scope:at.scope||'',
    scopes:(at.scope||'').split(/\s+/).filter(Boolean),
    exp:at.exp,
    iat:at.iat,
    nickname:acct.nickname
   });
  }catch{
   return res.json({active:false});
  }
 });

 const extraFormActions=[];
 for(const c of config.clients){
  if(c.client_id===NATIVE_APP_CLIENT_ID){
   for(const u of c.redirect_uris)extraFormActions.push(u);
  }
 }
 const formActionList=[
  "'self'",
  'https://chat.friendx.top','https://live.friendx.top',
  'https://news.friendx.top/oidc/callback','https://skill.friendx.top/oidc/callback',
  'https://experience.friendx.top/callback','https://office.friendx.top/workspace/callback',
  ...extraFormActions
 ].join(' ');

 app.use((req,res,next)=>{
  if(!insecureCookies&&(req.protocol!=='https'||req.hostname!=='id.friendx.top'))return res.sendStatus(400);
  res.set('Cache-Control','no-store');
  res.set('Referrer-Policy',req.path==='/register'||req.path==='/account'||req.path.startsWith('/account/')||req.path.startsWith('/interaction/')?'same-origin':'no-referrer');
  res.set('X-Content-Type-Options','nosniff');
  res.set('X-Frame-Options','DENY');
  res.set('Content-Security-Policy',"default-src 'none'; script-src 'sha256-" + passwordScriptHash + "' https://id.friendx.top/friendx-menu.js; style-src 'unsafe-inline' https://id.friendx.top/friendx-menu.css; img-src https://id.friendx.top/friendx-menu-assets/; form-action " + formActionList + "; frame-ancestors 'none'; base-uri 'none'");
  if(!insecureCookies)res.set('Strict-Transport-Security','max-age=31536000');
  if(['/token','/token/revocation'].includes(req.path)){
   const origin=req.headers.origin;
   let allowCors=origin===PROD_APP_ORIGIN;
   if(!allowCors&&staging&&origin){
    try{allowCors=isLoopbackHttp(new URL(origin));}catch{}
   }
   if(allowCors){
    res.set('Access-Control-Allow-Origin',origin);
    res.set('Vary','Origin');
    res.set('Access-Control-Allow-Methods','POST, OPTIONS');
    res.set('Access-Control-Allow-Headers','Content-Type');
    if(req.method==='OPTIONS')return res.sendStatus(204);
   }
  }
  if(req.method==='GET'&&req.path==='/auth'&&typeof req.query.client_id==='string'&&typeof req.query.redirect_uri==='string'){
   const c=config.clients.find(c=>c.client_id===req.query.client_id&&c.login_entry&&c.redirect_uris.includes(req.query.redirect_uri));
   if(c)res.cookie(returnHint,c.client_id,{httpOnly:true,secure:!insecureCookies,sameSite:'lax',path:'/',maxAge:900000});
  }
  next();
 });

 app.get('/',async(_req,res)=>res.type('html').send(homepage({registrationEnabled:regEnabled,accountCenter:!!center,quota:await quota(),products})));
 app.get('/api/catalogue',(_req,res)=>res.set('Access-Control-Allow-Origin','*').json({issuer:config.issuer,products}));
 app.get('/api/registration-status',async(_req,res)=>res.set('Access-Control-Allow-Origin','*').json(await quota()));
 installAccountRoutes(app,{config,store,test:insecureCookies,products,quota});
 app.get('/healthz',(_req,res)=>res.json({status:'ok',idProvider:'oidc',staging,enabledClients:clients.length}));
 app.get('/interaction/:uid',async(req,res)=>{
  let details;
  try{details=await provider.interactionDetails(req,res);}
  catch(err){
   if(!(err instanceof errors.SessionNotFound)||req.method!=='GET')throw err;
   return recoverNavigation(req,res,err);
  }
  const {uid,prompt,params}=details;
  if(uid!==req.params.uid||prompt.name!=='login'||!known.has(params.client_id))return res.status(400).type('text').send('invalid interaction');
  const csrf=random();store.csrfSet(uid,hash(csrf));
  const client=clients.find(c=>c.client_id===params.client_id);
  const status=await quota();res.type('html').send(loginPage({uid,csrf,clientName:client.client_name,registrationEnabled:regEnabled,registrationActive:regEnabled&&status.available&&status.open,quota:status}));
 });
 app.post('/interaction/:uid/login',express.urlencoded({extended:false,limit:'8kb',parameterLimit:3}),async(req,res)=>{
  const {uid,prompt,params}=await provider.interactionDetails(req,res);
  if(uid!==req.params.uid||prompt.name!=='login'||!known.has(params.client_id))return recoverNavigation(req,res,null,403);
  if(req.headers.origin!==issuerUrl.origin)return recoverNavigation(req,res,null,403);
  const {username,password,csrf}=req.body??{};
  if(typeof csrf!=='string'||csrf.length!==43||!store.csrfConsume(uid,hash(csrf)))return res.status(403).send('invalid interaction');
  if(typeof username!=='string'||typeof password!=='string'||username.length>40||!username.trim()||password.length>1024||!password)return res.status(401).send('invalid credentials');
  const name=username.trim();
  if(!store.allow(bucket('ip:'+req.ip),60,60)||!store.allow(bucket('name:'+name.toUpperCase()),7,60))return res.status(429).send('please try again later');
  let account;
  try{account=await verifyLegacy(config.legacy,name,password);}catch(e){if(e instanceof LegacyUnavailable)return res.status(503).type('html').send(errorPage('账号验证暂不可用','Chat 认证服务暂时不可用，未创建或更改账号。','/interaction/'+encodeURIComponent(uid)));throw e;}finally{delete req.body.password}
  if(!account)return res.status(401).type('html').send(errorPage('账号或密码未通过验证','请确认是已注册的 Chat 人类用户。不会自动创建或合并账号。','/interaction/'+encodeURIComponent(uid)));
  store.accountSet(account.id,account.name,account.registeredAt,account.memberNo);
  let result={login:{accountId:account.id}};
  if(params.client_id===NATIVE_APP_CLIENT_ID){
   const scopes=(params.scope||'').split(/\s+/).filter(Boolean);
   const allowed=new Set(NATIVE_APP_SCOPES);
   if(scopes.includes('openid')&&scopes.every(x=>allowed.has(x))){
    const grant=new provider.Grant({accountId:account.id,clientId:params.client_id});
    const oidcScopes=scopes.filter(x=>!NATIVE_APP_API_SCOPES.has(x));
    const apiScopes=scopes.filter(x=>NATIVE_APP_API_SCOPES.has(x));
    grant.addOIDCScope(oidcScopes.join(' '));
    if(apiScopes.length)grant.addResourceScope(NATIVE_APP_RESOURCE,apiScopes.join(' '));
    result.consent={grantId:await grant.save()};
   }
  }
  await provider.interactionFinished(req,res,result,{mergeWithLastSubmission:false});
 });
 const txCookie='friend_id_reg_tx',cookieOptions={httpOnly:true,secure:!insecureCookies,sameSite:'lax',path:'/register'};
 const regStatus=async(res)=>{
  const status=await quota();
  if(!regEnabled||!status.available||!status.open){res.status(status.available?403:503).type('html').send(errorPage('注册暂不可用','预发布注册名额已用完、注册暂未启用或剩余名额暂未核验。已有用户仍可登录。','/'));return null;}
  return status;
 };
 const formBody=express.urlencoded({extended:false,limit:'8kb',parameterLimit:4});
 async function interaction(req,res){
  const info=await provider.interactionDetails(req,res);
  if(info.uid!==req.params.uid||info.prompt.name!=='login'||!known.has(info.params.client_id)){res.sendStatus(403);return null;}
  return info;
 }
 app.get('/register',async(req,res)=>{
  const status=await regStatus(res);if(!status)return;
  const tx=random(),csrf=random();store.csrfSet('reg:'+hash(tx),hash(csrf));
  res.cookie(txCookie,tx,{...cookieOptions,maxAge:300000});
  res.type('html').send(registerPage({action:'/register',returnTo:center?'/account/login':'/',csrf,quota:status}));
 });
 app.get('/interaction/:uid/register',async(req,res)=>{
  const info=await interaction(req,res);if(!info)return;
  const status=await regStatus(res);if(!status)return;
  const csrf=random(),path='/interaction/'+encodeURIComponent(info.uid);store.csrfSet('regi:'+info.uid,hash(csrf));
  res.type('html').send(registerPage({action:path+'/register',returnTo:path,clientName:clients.find(c=>c.client_id===info.params.client_id).client_name,csrf,quota:status}));
 });
 async function register(req,res,info){
  const tx=info?null:readCookie(req,txCookie);
  if(!info)res.clearCookie(txCookie,cookieOptions);
  const csrfKey=info?'regi:'+info.uid:tx?'reg:'+hash(tx):null;
  const {username,password,confirm,csrf}=req.body??{};
  if(req.headers.origin!==issuerUrl.origin||!csrfKey||typeof csrf!=='string'||!store.csrfConsume(csrfKey,hash(csrf)))return res.sendStatus(403);
  const path=info?'/interaction/'+encodeURIComponent(info.uid):'';
  const retry=path+'/register',returnTo=path||(center?'/account/login':'/');
  const status=await regStatus(res);if(!status)return;
  if(typeof username!=='string'||!username.trim()||username.trim().length>40||typeof password!=='string'||password.length<12||password.length>1024||confirm!==password){
   delete req.body.password;delete req.body.confirm;
   return res.status(400).type('html').send(errorPage('请检查注册资料','昵称、密码长度（至少12字符）或两次密码不一致。',retry));
  }
  if(!store.allow(bucket('reg-ip:'+req.ip),5,300)||!store.allow(bucket('reg-name:'+username.trim().toUpperCase()),3,300)){delete req.body.password;delete req.body.confirm;return res.status(429).type('html').send(errorPage('请稍后重试','注册尝试过多。',retry));}
  let result;
  try{result=await registerLegacy(config.legacy,username.trim(),password);}
  catch(e){
   if(e instanceof RegistrationRejected){const msg=e.status===409?'账号可能已经存在，请使用原账号登录，勿重复注册。':'注册未通过，可能名额已满、资料有误或请求太频繁。';return res.status(e.status).type('html').send(errorPage('注册未完成',msg,returnTo));}
   if(e instanceof RegistrationUncertain)return res.status(503).type('html').send(errorPage('注册结果待确认','注册请求可能已完成，不能安全地自动重试。请先尝试登录原昵称；若无法登录，请使用 Chat 账号恢复或联系管理员。',returnTo));
   throw e;
  }finally{delete req.body.password;delete req.body.confirm}
  let proof=null;
  if(result.account){
   store.accountSet(result.account.id,result.account.name,result.account.registeredAt,result.account.memberNo);
   if(info){proof=random();store.registrationPut(info.uid,hash(proof),result.account.id);}
  }
  const response=registrationComplete({recoveryCode:result.recoveryCode,verified:!!result.account,continueAction:proof?path+'/register/continue':null,csrf:proof,returnTo});
  delete result.recoveryCode;
  res.status(201).type('html').send(response);
 }
 app.post('/register',formBody,(req,res)=>register(req,res,null));
 app.post('/interaction/:uid/register',formBody,async(req,res)=>{const info=await interaction(req,res);if(info)return register(req,res,info)});
 app.post('/interaction/:uid/register/continue',express.urlencoded({extended:false,limit:'1kb',parameterLimit:1}),async(req,res)=>{
  const info=await interaction(req,res);if(!info)return;
  if(req.headers.origin!==issuerUrl.origin||typeof req.body?.csrf!=='string')return res.sendStatus(403);
  const sub=store.registrationTake(info.uid,hash(req.body.csrf));
  if(!sub||!store.accountRead(sub))return res.sendStatus(403);
  await provider.interactionFinished(req,res,{login:{accountId:sub}},{mergeWithLastSubmission:false});
 });
 app.use(provider.callback());
 app.use((err,req,res,_next)=>{
  if(res.headersSent)return;
  if((req.method==='GET'||req.method==='POST')&&(req.path==='/auth'||req.path==='/account'||req.path.startsWith('/account/')||req.path.startsWith('/interaction/')))return recoverNavigation(req,res,err);
  return res.status(400).type('text').send('invalid request');
 });
 const sweep=setInterval(()=>{try{store.sweep()}catch{}},60000);sweep.unref();
 return {app,provider,store,close(){clearInterval(sweep);store.close()}};
}

async function main(){
 const cfgPath=process.env.FRIEND_ID_CONFIG;
 if(!cfgPath)throw Error('FRIEND_ID_CONFIG is required');
 process.umask(0o077);
 const file=fs.statSync(cfgPath);
 if(!file.isFile()||(file.mode&0o077)!==0)throw Error('private config must be mode 0600');
 const config=JSON.parse(fs.readFileSync(cfgPath,'utf8'));
 const s=makeServer(config);
 const server=s.app.listen(config.port,'127.0.0.1',()=>console.log('Friend ID listening on loopback port '+config.port+'; configured clients '+config.clients.length));
 const stop=()=>server.close(()=>{s.close();process.exit(0)});
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch((e)=>{console.error('Friend ID startup failed:',e?.message||'inspect private configuration');process.exit(1)});
