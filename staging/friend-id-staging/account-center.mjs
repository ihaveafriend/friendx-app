import * as oidc from 'openid-client';
import {createHash,randomBytes} from 'node:crypto';
import express from 'express';
import {accountPage,errorPage} from './ui.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('base64url');
export const accountClientId='friend-id-account';
export function accountClient(config){
 if(!config.account_center?.enabled)return null;
 if(typeof config.account_center.client_secret!=='string'||config.account_center.client_secret.length<43)throw Error('account-center secret required');
 return {client_id:accountClientId,client_secret:config.account_center.client_secret,client_name:'Friend ID 账号中心',redirect_uris:[config.issuer+'/account/callback'],post_logout_redirect_uris:[config.issuer+'/'],response_types:['code'],grant_types:['authorization_code'],token_endpoint_auth_method:'client_secret_basic'};
}
export function readCookie(req,name){
 const m=(req.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
 if(m.length!==1)return null;
 const v=m[0].slice(name.length+1);return /^[A-Za-z0-9_-]{43}$/.test(v)?v:null;
}
export function installAccountRoutes(app,{config,store,test,products,quota}){
 const c=accountClient(config);if(!c)return;
 const conf=new oidc.Configuration({issuer:config.issuer,authorization_endpoint:config.issuer+'/auth',token_endpoint:config.issuer+'/token',jwks_uri:config.issuer+'/jwks',end_session_endpoint:config.issuer+'/session/end',response_types_supported:['code'],id_token_signing_alg_values_supported:['RS256']},c.client_id,{client_secret:c.client_secret,id_token_signed_response_alg:'RS256'},oidc.ClientSecretBasic(c.client_secret));
 if(test)oidc.allowInsecureRequests(conf);
 else conf[oidc.customFetch]=async (url,options)=>{
  const u=new URL(url);if(u.origin!==config.issuer||!['/token','/jwks'].includes(u.pathname))throw Error('unexpected issuer endpoint');
  const headers=new Headers(options.headers);headers.set('host','id.friendx.top');headers.set('x-forwarded-host','id.friendx.top');headers.set('x-forwarded-proto','https');
  return fetch('http://127.0.0.1:'+config.port+u.pathname+u.search,{...options,headers,redirect:'error'});
 };
 oidc.enableNonRepudiationChecks(conf);
 const txCookie='friend_id_account_tx',sessionCookie='friend_id_account';
 const cookieOptions={httpOnly:true,secure:!test,sameSite:'lax',path:'/account'};
 app.get('/account/login',async(req,res)=>{
  const prior=readCookie(req,sessionCookie);
  if(prior&&store.sessionGet(hash(prior)))return res.redirect(303,'/account');
  const tx=random(),state=oidc.randomState(),nonce=oidc.randomNonce(),codeVerifier=oidc.randomPKCECodeVerifier();
  store.txPut(hash(tx),{state,nonce,codeVerifier});
  res.cookie(txCookie,tx,{...cookieOptions,maxAge:300000});
  const url=oidc.buildAuthorizationUrl(conf,{redirect_uri:c.redirect_uris[0],scope:'openid profile',state,nonce,code_challenge:await oidc.calculatePKCECodeChallenge(codeVerifier),code_challenge_method:'S256'});
  res.redirect(303,url.href);
 });
 app.get('/account/callback',async(req,res)=>{
  const tx=readCookie(req,txCookie);res.clearCookie(txCookie,cookieOptions);
  const p=tx&&store.txTake(hash(tx));
  if(!p)return res.status(400).type('html').send(errorPage('登录已过期','请重新开始安全登录。','/account/login'));
  try{
   const result=await oidc.authorizationCodeGrant(conf,new URL(req.originalUrl,config.issuer),{pkceCodeVerifier:p.codeVerifier,expectedState:p.state,expectedNonce:p.nonce,idTokenExpected:true});
   const sub=result.claims()?.sub;if(!sub||!store.accountRead(sub))return res.status(403).type('html').send(errorPage('身份未确认','请重新登录。','/account/login'));
   const old=readCookie(req,sessionCookie);if(old)store.sessionDelete(hash(old));
   const key=random();store.sessionPut(hash(key),sub);res.cookie(sessionCookie,key,{...cookieOptions,maxAge:1800000});res.redirect(303,'/account');
  }catch{return res.status(400).type('html').send(errorPage('无法完成登录','认证响应无效或已使用，请重新登录。','/account/login'))}
 });
 app.get('/account',async(req,res)=>{
  const session=readCookie(req,sessionCookie),sub=session&&store.sessionGet(hash(session)),account=sub&&store.accountRead(sub);
  if(!account)return res.redirect(303,'/account/login');
  const csrf=random();store.csrfSet('account:'+hash(session),hash(csrf));
  res.type('html').send(accountPage({account,csrf,products,quota:await quota()}));
 });
 app.post('/account/logout',express.urlencoded({extended:false,limit:'1kb',parameterLimit:1}),(req,res)=>{
  const session=readCookie(req,sessionCookie);
  const csrf=req.body?.csrf;
  if(req.headers.origin!==config.issuer||!session||!store.sessionGet(hash(session))||typeof csrf!=='string'||!store.csrfConsume('account:'+hash(session),hash(csrf)))return res.sendStatus(403);
  store.sessionDelete(hash(session));res.clearCookie(sessionCookie,cookieOptions);
  const url=oidc.buildEndSessionUrl(conf,{client_id:c.client_id,post_logout_redirect_uri:config.issuer+'/'});
  res.redirect(303,url.href);
 });
}
