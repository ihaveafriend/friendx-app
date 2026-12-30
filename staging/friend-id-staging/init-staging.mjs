import {generateKeyPairSync,randomBytes} from 'node:crypto';
import fs from 'node:fs';

const target=process.argv[2]||'/var/lib/friendx-app-staging/friend-id-staging.json';
const port=Number(process.argv[3]||14035);
const previewPort=Number(process.argv[4]||14004);
const dbPath=process.argv[5]||'/var/lib/friendx-app-staging/friend-id-staging.sqlite';
const legacyUrl=process.argv[6]||'http://127.0.0.1:3910/';

if(fs.existsSync(target)){
 console.log('Staging config already exists at',target);
 process.exit(0);
}
process.umask(0o077);
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=privateKey.export({format:'jwk'});
jwk.use='sig';jwk.alg='RS256';jwk.kid='fid-staging-'+randomBytes(6).toString('hex');

const config={
 staging:true,
 issuer:'http://127.0.0.1:'+port,
 legacy:legacyUrl,
 port,
 db:dbPath,
 registration_enabled:false,
 account_center:{enabled:false},
 cookieKeys:[randomBytes(32).toString('base64url'),randomBytes(32).toString('base64url')],
 introspection_secret:randomBytes(32).toString('base64url'),
 jwks:{keys:[jwk]},
 clients:[
  {
   client_id:'friendx-app',
   client_name:'FriendX App (Staging)',
   redirect_uris:[
    'top.friendx.wrapper:/oauth/callback',
    'http://127.0.0.1:'+previewPort+'/app/callback'
   ],
   token_endpoint_auth_method:'none'
  }
 ]
};
fs.writeFileSync(target,JSON.stringify(config,null,2)+'\n',{mode:0o600});
console.log('Generated Friend ID staging config at',target);
