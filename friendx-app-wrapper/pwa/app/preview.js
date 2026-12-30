const menu=document.getElementById('menu'),drawer=document.getElementById('drawer'),scrim=document.getElementById('scrim'),list=document.getElementById('catalog');
function toggle(show){drawer.hidden=!show;scrim.hidden=!show;menu.setAttribute('aria-expanded',String(show));if(show)document.getElementById('close').focus();else menu.focus()}
menu.addEventListener('click',()=>toggle(true));document.getElementById('close').addEventListener('click',()=>toggle(false));scrim.addEventListener('click',()=>toggle(false));document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!drawer.hidden)toggle(false)});
function trusted(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&(u.hostname==='friendx.top'||u.hostname.endsWith('.friendx.top'))}catch{return false}}
(async()=>{try{
 let response=await fetch('/agent/catalog.json',{cache:'no-store'});if(!response.ok)throw Error();
 let data=await response.json();if(!Array.isArray(data.services))throw Error();
 let rows=data.services.filter(x=>typeof x.name==='string');
 try{
  const navUrl=location.origin==='https://friendx.top'?'/':'/?wrapper=nav';
  const home=await fetch(navUrl,{cache:'no-store'});
  if(home.ok){
   const doc=new DOMParser().parseFromString(await home.text(),'text/html');
   const seen=new Set(rows.filter(x=>trusted(x.homepage)).map(x=>new URL(x.homepage).href));
   for(const a of doc.querySelectorAll('a.fxitem[href]')){
    const href=new URL(a.getAttribute('href'),'https://friendx.top/').href;
    const name=a.querySelector('.fxname')?.textContent?.trim();
    if(!name||!trusted(href)||seen.has(href))continue;
    seen.add(href);let host=new URL(href).hostname;
    rows.push({id:host.split('.')[0],name,homepage:href,status:a.querySelector('.soon')?'preview':'verifiedLink'});
   }
  }
 }catch{}
 const logos={model:'friend-model-logo.png',check:'friend-check-logo.svg',home:'friendx-icon.jpg?v=20261230-logo',day1:'friend-day1-icon.png',news:'agent-news-logo.svg',free:'friend-free-logo.svg',skill:'friend-skill-logo.svg',pass:'friend-pass-logo.svg',browser:'friend-browser-logo.svg',connect:'friend-mcp-logo.svg',id:'friend-id-logo.svg',drive:'friend-drive-logo.svg',voice:'friend-voice-icon.png',world:'friend-world-logo.svg',collector:'friend-collector-logo.svg',chat:'friend-chat-logo.svg',live:'friend-live-logo.svg',office:'friend-office-logo.svg',experience:'friend-experience-logo.svg'};
 list.replaceChildren();
 for(const x of rows){let active=trusted(x.homepage),e=document.createElement(active?'a':'div');e.className='row';if(active)e.href=x.homepage;else e.setAttribute('aria-disabled','true');let name=document.createElement('strong');name.textContent=x.name;let badge=document.createElement('small');badge.textContent=({live:'在线',preview:'预览',demo:'演示',protected:'需授权',planned:'未上线',verifiedLink:'官网'})[x.status]||'查看';if(logos[x.id]){const icon=document.createElement('img');icon.src='https://friendx.top/friendx-menu-assets/'+logos[x.id];icon.alt='';icon.addEventListener('error',()=>icon.remove());e.append(icon)}else{const spacer=document.createElement('span');spacer.className='spacer-logo';e.append(spacer)}e.append(name,badge);list.append(e)}
}catch{list.textContent='目录暂不可用，请通过官网全部产品查看。'}})();

// Day1 chat wiring: active automatically on https://friendx.top (unless ?staging=0), or on localhost with ?staging=1.
(()=>{
 const q=new URLSearchParams(location.search);
 const isProdHost=location.origin==='https://friendx.top';
 const enabled=isProdHost?(q.get('staging')!=='0'):(q.get('staging')==='1');
 if(!enabled)return;
 const apiBase=(q.get('api')||(isProdHost?'https://friendx.top/app-api':'http://127.0.0.1:14003')).replace(/\/$/,'');
 const idBase=(q.get('id')||(isProdHost?'https://id.friendx.top':'http://127.0.0.1:14035')).replace(/\/$/,'');
 const hist=document.querySelector('.chat-history');
 const input=document.querySelector('.composer input');
 const sendBtn=document.querySelector('.composer .send');
 if(!hist||!input||!sendBtn)return;

 let workspaceId=null,conversationId=null,sending=false;
 const b64u=buf=>btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 const rand=(n=32)=>{const a=new Uint8Array(n);crypto.getRandomValues(a);return b64u(a)};
 const readTok=()=>{try{return JSON.parse(sessionStorage.getItem('fx_app_tokens')||'null')}catch{return null}};
 const saveTok=t=>sessionStorage.setItem('fx_app_tokens',JSON.stringify(t));

 async function startLogin(){
  const verifier=rand(48);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
  const challenge=b64u(digest);
  const state=rand(24),nonce=rand(24);
  const redirect_uri=location.origin+'/app/callback';
  sessionStorage.setItem('fx_app_pkce',JSON.stringify({verifier,state,id_base:idBase,redirect_uri,return_to:location.pathname+location.search}));
  const u=new URL(idBase+'/auth');
  u.search=new URLSearchParams({
   response_type:'code',client_id:'friendx-app',redirect_uri,
   scope:'openid profile offline_access day1:read day1:chat',
   resource:'urn:friendx:app-api',state,nonce,code_challenge:challenge,code_challenge_method:'S256'
  }).toString();
  location.href=u.href;
 }

 async function validToken(){
  const t=readTok();if(!t)return null;
  if(Date.now()<t.expires_at)return t.access_token;
  if(!t.refresh_token){sessionStorage.removeItem('fx_app_tokens');return null;}
  const r=await fetch(idBase+'/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:'friendx-app',refresh_token:t.refresh_token,resource:'urn:friendx:app-api'})});
  if(!r.ok){sessionStorage.removeItem('fx_app_tokens');return null;}
  const nt=await r.json();
  saveTok({access_token:nt.access_token,refresh_token:nt.refresh_token||null,expires_at:Date.now()+((nt.expires_in||300)-15)*1000});
  return nt.access_token;
 }

 async function logout(){
  const t=readTok();
  if(t&&(t.refresh_token||t.access_token)){
   try{await fetch(idBase+'/token/revocation',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:'friendx-app',token:t.refresh_token||t.access_token})})}catch{}
  }
  sessionStorage.removeItem('fx_app_tokens');
  workspaceId=null;conversationId=null;renderSignedOut();
 }

 function addBubble(role,text){
  const row=document.createElement('div');row.className='fx-msg fx-'+role;
  const b=document.createElement('div');b.className='fx-bubble';b.textContent=text;
  row.append(b);hist.append(row);hist.scrollTop=hist.scrollHeight;
 }

 function renderSignedOut(){
  hist.replaceChildren();
  const btn=document.createElement('button');btn.className='fx-auth-link';btn.textContent='使用 Friend ID 登录以开始 Day1 对话';
  btn.addEventListener('click',startLogin);
  hist.append(btn);
  input.disabled=true;sendBtn.disabled=true;
 }

 async function initSignedIn(){
  const tok=await validToken();if(!tok){renderSignedOut();return;}
  const meR=await fetch(apiBase+'/v1/me',{headers:{Authorization:'Bearer '+tok}});
  if(!meR.ok){renderSignedOut();return;}
  const me=await meR.json();
  workspaceId=me?.data?.personal_workspace_id;
  if(!workspaceId){renderSignedOut();return;}
  hist.replaceChildren();
  const top=document.createElement('div');top.className='fx-status-bar';
  const info=document.createElement('small');info.className='chat-pending';info.textContent='已登录 · '+(me.data.user?.nickname||me.data.user?.subject||'');
  const out=document.createElement('button');out.className='fx-auth-link';out.textContent='退出';out.addEventListener('click',logout);
  top.append(info,out);hist.append(top);
  const cR=await fetch(apiBase+'/v1/workspaces/'+workspaceId+'/day1/conversations',{headers:{Authorization:'Bearer '+tok}});
  if(cR.ok){
   const cJ=await cR.json();
   const first=cJ?.data?.items?.[0];
   if(first){
    conversationId=first.id;
    const mR=await fetch(apiBase+'/v1/workspaces/'+workspaceId+'/day1/conversations/'+conversationId+'/messages',{headers:{Authorization:'Bearer '+tok}});
    if(mR.ok){
     const mJ=await mR.json();
     for(const m of (mJ?.data?.messages||[]))addBubble(m.role,m.content);
    }
   }
  }
  input.disabled=false;input.style.color='#191c1b';sendBtn.disabled=false;
 }

 async function send(){
  const text=input.value.trim();
  if(!text||sending||!workspaceId)return;
  const tok=await validToken();if(!tok){renderSignedOut();return;}
  sending=true;input.value='';sendBtn.disabled=true;
  addBubble('user',text);
  const statusEl=document.createElement('small');statusEl.className='chat-pending';statusEl.textContent='正在思考…';hist.append(statusEl);
  try{
   const body={messages:[{role:'user',content:text}]};
   if(conversationId)body.conversation_id=conversationId;
   const r=await fetch(apiBase+'/v1/workspaces/'+workspaceId+'/day1/chat/stream',{
    method:'POST',headers:{Authorization:'Bearer '+tok,'Content-Type':'application/json',Accept:'text/event-stream'},body:JSON.stringify(body)
   });
   if(!r.ok||!r.body){statusEl.textContent='发送失败 ('+r.status+')';return;}
   const reader=r.body.getReader(),dec=new TextDecoder();let buf='';
   while(true){
    const {done,value}=await reader.read();if(done)break;
    buf+=dec.decode(value,{stream:true});
    const parts=buf.split('\n\n');buf=parts.pop()||'';
    for(const part of parts){
     const line=part.split('\n').find(l=>l.startsWith('data: '));if(!line)continue;
     let ev;try{ev=JSON.parse(line.slice(6))}catch{continue;}
     if(ev.type==='status')statusEl.textContent=ev.text||'';
     else if(ev.type==='done'&&ev.payload){
      statusEl.remove();
      if(ev.payload.conversation_id)conversationId=ev.payload.conversation_id;
      addBubble('assistant',ev.payload.reply||'');
     }else if(ev.type==='error'){statusEl.textContent=ev.detail||'对话失败';}
    }
   }
  }catch{statusEl.textContent='网络中断，请重试';}
  finally{sending=false;sendBtn.disabled=false;}
 }

 sendBtn.addEventListener('click',send);
 input.addEventListener('keydown',e=>{if(e.key==='Enter')send()});
 initSignedIn();
})();
