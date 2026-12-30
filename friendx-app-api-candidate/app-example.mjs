// Framework-neutral example. Operator supplies API base; local-only candidate, no production host.
// Start in Day1 tab with composer/conversation shell, not the marketing website.
// If advisor unavailable, render explicit "待接通"; no synthetic response.
export function makeFriendXClient(base,{getAccessToken=async()=>null}={}){
 const origin=new URL(base);
 if(origin.protocol!=='https:'&&!(origin.protocol==='http:'&&origin.hostname==='127.0.0.1'))throw Error('Use HTTPS or local test');
 async function json(path,token){
  const r=await fetch(new URL(path,origin),{headers:{accept:'application/json',...(token?{authorization:'Bearer '+token}:{})},redirect:'error'});
  const v=await r.json();if(!r.ok)throw Object.assign(Error(v.error?.message||'Request failed'),{status:r.status,code:v.error?.code});return v;
 }
 function wsPath(workspace,kind){
  if(typeof workspace!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(workspace))throw Error('Select a verified workspace');
  return '/v1/workspaces/'+encodeURIComponent(workspace)+'/'+kind;
 }
 async function privateRead(workspace,kind){
  if(!['day1','ideas','tasks','agents'].includes(kind))throw Error('Unknown resource');
  const token=await getAccessToken(kind+':read');if(!token)throw Object.assign(Error('Friend ID sign in required'),{status:401});
  return json(wsPath(workspace,kind),token);
 }
 async function chat(workspace,messages){
  const cap=await json('/v1/capabilities');
  if(cap.advisor?.state!=='ready')throw Object.assign(Error('Day1 对话服务待接通，请稍后重试'),{status:503});
  const token=await getAccessToken('day1:chat');if(!token)throw Object.assign(Error('Friend ID sign in required'),{status:401});
  const r=await fetch(new URL(wsPath(workspace,'day1')+'/chat/stream',origin),{method:'POST',headers:{
   authorization:'Bearer '+token,'content-type':'application/json',accept:'text/event-stream'},
   body:JSON.stringify({messages}),redirect:'error'});
  if(!r.ok)throw Object.assign(Error('Day1 chat unavailable'),{status:r.status});
  // Future tenant-safe backend SSE; never synthesize replies on failure.
  return r.body;
 }
 return {initialTab:'day1',catalog:()=>json('/v1/catalog'),news:()=>json('/v1/news'),capabilities:()=>json('/v1/capabilities'),privateRead,chat};
}
