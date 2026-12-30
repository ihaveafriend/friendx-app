export class LegacyUnavailable extends Error {}
export async function verifyLegacy(base,name,password,fetcher=fetch){
 // Never persist or log a password or the legacy token. Legacy service must be loopback only.
 if(!name||typeof name!=='string'||name.length>40||typeof password!=='string'||!password||password.length>1024)return null;
 let response,login,m;
 try{
  response=await fetcher(new URL('/api/login',base),{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({name,password}),redirect:'error',signal:AbortSignal.timeout(7000)});
  if([400,401,403,404,429].includes(response.status))return null;
  if(!response.ok)throw new LegacyUnavailable();
  login=await response.json();
  if(typeof login.id!=='string'||!login.id||typeof login.token!=='string'||!login.token||login.kind!=='human')return null;
  response=await fetcher(new URL('/api/me',base),{headers:{authorization:'Bearer '+login.token,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
  if([400,401,403,404,429].includes(response.status))return null;
  if(!response.ok)throw new LegacyUnavailable();
  m=await response.json();
  if(m.id!==login.id||m.kind!=='human'||m.hasPassword!==true||m.isUserAccount!==true||typeof m.name!=='string'||!m.name||m.name.length>80||m.banned===true)return null;
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(m.id))return null;
  const v=m.registeredAt??m.registered_at??null;
  const registeredAt=(typeof v==='number'&&Number.isFinite(v)&&v>0)||(typeof v==='string'&&v.length<=64&&!Number.isNaN(Date.parse(v)))?String(v):null;
  const no=Number(m.memberNo??m.member_no);const memberNo=Number.isSafeInteger(no)&&no>0?no:null;
  return {id:m.id,name:m.name,registeredAt,memberNo};
 }catch(e){
  if(e instanceof LegacyUnavailable)throw e;
  throw new LegacyUnavailable();
 }finally{
  if(login&&typeof login==='object')delete login.token;
 }
}
export class RegistrationRejected extends Error {constructor(status){super('registration rejected');this.status=status}}
export class RegistrationUncertain extends Error {}
export async function getRegistrationStatus(base,fetcher=fetch){
 try{
  const r=await fetcher(new URL('/api/stats',base),{headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(3000)});
  if(!r.ok)return {available:false};
  const p=await r.json(),limit=p.registrationLimit,remaining=p.registrationRemaining;
  if(limit!==1024||p.registrationLimited!==true||!Number.isInteger(remaining)||remaining<0||remaining>1024||typeof p.registrationOpen!=='boolean'||(remaining===0&&p.registrationOpen))return {available:false};
  return {available:true,limit,used:limit-remaining,remaining,open:p.registrationOpen&&remaining>0};
 }catch{return {available:false}}
}
// A 201 means account creation completed. If verification fails after a successful
// trusted local response, provide the recovery code once but NEVER authorize a grant.
export async function registerLegacy(base,name,password,fetcher=fetch){
 let result;
 try{
  const r=await fetcher(new URL('/api/register',base),{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({name,password,displayKind:'human'}),redirect:'error',signal:AbortSignal.timeout(7000)});
  if([400,401,403,409,422,429].includes(r.status))throw new RegistrationRejected(r.status);
  if(r.status!==201)throw new RegistrationUncertain();
  result=await r.json();
  if(typeof result.recoveryCode!=='string'||result.recoveryCode.length<4||result.recoveryCode.length>256)throw new RegistrationUncertain();
  const valid=p=>p&&typeof p.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.id)&&p.kind==='human'&&p.hasPassword===true&&p.isUserAccount===true&&typeof p.name==='string'&&p.name.length>0&&p.name.length<=80&&p.banned!==true;
  const recoveryCode=result.recoveryCode; // transient only
  if(!valid(result)||typeof result.token!=='string'||!result.token)return {recoveryCode,account:null};
  let me;
  try{
   const verify=await fetcher(new URL('/api/me',base),{headers:{authorization:'Bearer '+result.token,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
   if(!verify.ok)return {recoveryCode,account:null};
   me=await verify.json();
  }catch{return {recoveryCode,account:null}}
  if(!valid(me)||me.id!==result.id)return {recoveryCode,account:null};
  const v=me.registeredAt??me.registered_at??null,registeredAt=(typeof v==='number'&&Number.isFinite(v)&&v>0)||(typeof v==='string'&&v.length<=64&&!Number.isNaN(Date.parse(v)))?String(v):null;
  const no=Number(me.memberNo??me.member_no),memberNo=Number.isSafeInteger(no)&&no>0?no:null;
  return {recoveryCode,account:{id:me.id,name:me.name,registeredAt,memberNo}};
 }catch(e){if(e instanceof RegistrationRejected||e instanceof RegistrationUncertain)throw e;throw new RegistrationUncertain();}
 finally{if(result&&typeof result==='object'){delete result.token;delete result.recoveryCode;}}
}
