// Only operator-confirmed entries. Never expose confidential client secrets or private config.
export function getCatalogue(config,test=false){
 const input=config.catalogue??[];
 if(!Array.isArray(input)||input.length>100)throw Error('catalogue must be an array');
 const ids=new Set(),clients=new Map(config.clients.map(c=>[c.client_id,c]));
 const productUrl=value=>{
  const u=new URL(value);
  if(!test&&(u.protocol!=='https:'||!(u.hostname==='friendx.top'||u.hostname.endsWith('.friendx.top'))||u.port))throw Error('catalogue URI must be approved FriendX HTTPS');
  if(u.username||u.password||u.hash||u.search||u.href!==value)throw Error('catalogue URI must be exact');
  return value;
 };
 const out=[];
 for(const item of input){
  if(!item||typeof item!=='object'||!/^[-a-z0-9]{2,40}$/.test(item.id)||ids.has(item.id)||typeof item.name!=='string'||!item.name||item.name.length>40)throw Error('invalid catalogue product');
  ids.add(item.id);
  if(item.description!==undefined&&(typeof item.description!=='string'||item.description.length>100))throw Error('invalid catalogue description');
  const client=item.client_id===undefined?null:clients.get(item.client_id);
  if(item.client_id!==undefined&&!client)throw Error('unknown catalogue OIDC client');
  const url=item.url===undefined?null:productUrl(item.url);
  if(client&&url&&!client.redirect_uris.some(x=>new URL(x).origin===new URL(url).origin))throw Error('catalogue client origin mismatch');
  out.push({id:item.id,name:item.name,description:item.description??'',url,loginEntry:client?.login_entry??null,identityState:client?'configured':'not_configured'});
 }
 // Configured relying parties can be surfaced even without an explicit public marketing link.
 for(const client of config.clients)if(!input.some(i=>i.client_id===client.client_id)){
  out.push({id:client.client_id,name:client.client_name??client.client_id,description:'',url:null,loginEntry:client.login_entry??null,identityState:'configured'});
 }
 return out;
}
