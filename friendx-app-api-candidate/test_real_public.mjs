import {once} from 'node:events';
import {createApp} from './server.mjs';
import assert from 'node:assert/strict';
const server=createApp();
server.listen(0,'127.0.0.1');await once(server,'listening');
try{
 const base='http://127.0.0.1:'+server.address().port;
 for(const kind of ['catalog','news']){
  const r=await fetch(base+'/v1/'+kind);const body=await r.json();
  assert.equal(r.status,200,kind+' '+JSON.stringify(body.error));
  assert.equal(body.status,'ready');assert.equal(body.resource,kind);
  if(kind==='catalog')console.log(JSON.stringify({kind,HTTP:r.status,count:body.data.count,source:body.source.url,version:body.data.directory_version}));
  else console.log(JSON.stringify({kind,HTTP:r.status,counts:body.data.counts,source:body.source.url,today:body.data.today}));
 }
 const denied=await fetch(base+'/v1/workspaces/example/tasks');assert.equal(denied.status,401);
 const advisor=await fetch(base+'/v1/workspaces/example/day1/chat/stream',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(advisor.status,401); // never sends a chat
 const doc=await fetch(base+'/openapi.json');assert.equal(doc.status,200);
 console.log('PASS actual public sources through candidate loopback; anonymous private routes 401; openapi 200');
}finally{await new Promise(resolve=>server.close(resolve))}
