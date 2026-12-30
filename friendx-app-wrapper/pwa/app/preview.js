const menu=document.getElementById('menu'),drawer=document.getElementById('drawer'),scrim=document.getElementById('scrim'),list=document.getElementById('catalog');
function toggle(show){drawer.hidden=!show;scrim.hidden=!show;menu.setAttribute('aria-expanded',String(show));if(show)document.getElementById('close').focus();else menu.focus()}
menu.addEventListener('click',()=>toggle(true));document.getElementById('close').addEventListener('click',()=>toggle(false));scrim.addEventListener('click',()=>toggle(false));document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!drawer.hidden)toggle(false)});
function trusted(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&(u.hostname==='friendx.top'||u.hostname.endsWith('.friendx.top'))}catch{return false}}
(async()=>{try{
 let response=await fetch('/agent/catalog.json',{cache:'no-store'});if(!response.ok)throw Error();
 let data=await response.json();if(!Array.isArray(data.services))throw Error();
 let rows=data.services.filter(x=>typeof x.name==='string');
 // Merge any official navigation link omitted by the API directory; parse
 // only product names and URLs from the live public homepage.
 try{
  const home=await fetch('/?wrapper=nav',{cache:'no-store'});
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
 const logos={model:'friend-model-logo.png',check:'friend-check-logo.svg',home:'friendx-icon.jpg',day1:'friend-day1-icon.png',news:'agent-news-logo.svg',free:'friend-free-logo.svg',skill:'friend-skill-logo.svg',pass:'friend-pass-logo.svg',browser:'friend-browser-logo.svg',connect:'friend-mcp-logo.svg',id:'friend-id-logo.svg',drive:'friend-drive-logo.svg',voice:'friend-voice-icon.png',world:'friend-world-logo.svg',collector:'friend-collector-logo.svg',chat:'friend-chat-logo.svg',live:'friend-live-logo.svg',office:'friend-office-logo.svg',experience:'friend-experience-logo.svg'};
 list.replaceChildren();
 for(const x of rows){let active=trusted(x.homepage),e=document.createElement(active?'a':'div');e.className='row';if(active)e.href=x.homepage;else e.setAttribute('aria-disabled','true');let name=document.createElement('strong');name.textContent=x.name;let badge=document.createElement('small');badge.textContent=({live:'在线',preview:'预览',demo:'演示',protected:'需授权',planned:'未上线',verifiedLink:'官网'})[x.status]||'查看';if(logos[x.id]){const icon=document.createElement('img');icon.src='https://friendx.top/friendx-menu-assets/'+logos[x.id];icon.alt='';icon.addEventListener('error',()=>icon.remove());e.append(icon)}else{const spacer=document.createElement('span');spacer.className='spacer-logo';e.append(spacer)}e.append(name,badge);list.append(e)}
}catch{list.textContent='目录暂不可用，请通过官网全部产品查看。'}})();
