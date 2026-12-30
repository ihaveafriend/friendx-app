const menu=document.getElementById('menu'),drawer=document.getElementById('drawer'),scrim=document.getElementById('scrim'),list=document.getElementById('catalog');
function toggle(show){drawer.hidden=!show;scrim.hidden=!show;menu.setAttribute('aria-expanded',String(show));if(show)document.getElementById('close').focus();else menu.focus()}
menu.addEventListener('click',()=>toggle(true));document.getElementById('close').addEventListener('click',()=>toggle(false));scrim.addEventListener('click',()=>toggle(false));document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!drawer.hidden)toggle(false)});
function trusted(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&(u.hostname==='friendx.top'||u.hostname.endsWith('.friendx.top'))}catch{return false}}
(async()=>{try{
 let response=await fetch('/agent/catalog.json',{cache:'no-store'});if(!response.ok)throw Error();
 let data=await response.json();if(!Array.isArray(data.services))throw Error();
 let rows=data.services.filter(x=>typeof x.name==='string');
 list.replaceChildren();
 for(const x of rows){let active=trusted(x.homepage),e=document.createElement(active?'a':'div');e.className='row';if(active)e.href=x.homepage;else e.setAttribute('aria-disabled','true');let name=document.createElement('strong');name.textContent=x.name;let badge=document.createElement('small');badge.textContent=({live:'在线',preview:'预览',demo:'演示',protected:'需授权',planned:'未上线'})[x.status]||'查看';e.append(name,badge);list.append(e)}
}catch{list.textContent='目录暂不可用，请通过官网全部产品查看。'}})();
