'use strict';
const install=document.getElementById('install');
let promptEvent=null;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();promptEvent=event;install.hidden=false});
install.addEventListener('click',async()=>{
 const event=promptEvent;if(!event)return;
 promptEvent=null;install.hidden=true;
 try{await event.prompt();await event.userChoice}catch{}
});
window.addEventListener('appinstalled',()=>{promptEvent=null;install.hidden=true});
