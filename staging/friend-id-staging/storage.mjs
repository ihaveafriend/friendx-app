import { DatabaseSync } from 'node:sqlite';

const grantable = new Set(['AccessToken','AuthorizationCode','RefreshToken','DeviceCode','BackchannelAuthenticationRequest','PreAuthorizedCode']);
const now=()=>Math.floor(Date.now()/1000);
export function openStorage(path){
 const db=new DatabaseSync(path);
 db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS oidc (model TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER, uid TEXT, user_code TEXT, grant_id TEXT, PRIMARY KEY(model,id));
  CREATE INDEX IF NOT EXISTS oidc_uid ON oidc(model, uid);
  CREATE INDEX IF NOT EXISTS oidc_user_code ON oidc(model, user_code);
  CREATE INDEX IF NOT EXISTS oidc_grant ON oidc(grant_id);
  CREATE INDEX IF NOT EXISTS oidc_expiry ON oidc(expires);
  CREATE TABLE IF NOT EXISTS accounts (subject TEXT PRIMARY KEY, nickname TEXT NOT NULL, first_id_login INTEGER NOT NULL, last_id_login INTEGER NOT NULL, chat_registered_at TEXT);
  CREATE TABLE IF NOT EXISTS csrf (uid TEXT PRIMARY KEY, token_hash TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS throttles (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS account_member_snapshot (subject TEXT PRIMARY KEY, member_no INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS account_tx (tx_hash TEXT PRIMARY KEY, payload TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS account_sessions (session_hash TEXT PRIMARY KEY, subject TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS registration_pending (uid TEXT PRIMARY KEY, proof_hash TEXT NOT NULL, subject TEXT NOT NULL, expires INTEGER NOT NULL);
 `);
 const stmt=(sql)=>db.prepare(sql);
 const upsert=stmt('INSERT INTO oidc VALUES(?,?,?,?,?,?,?) ON CONFLICT(model,id) DO UPDATE SET payload=excluded.payload,expires=excluded.expires,uid=excluded.uid,user_code=excluded.user_code,grant_id=excluded.grant_id');
 const read=stmt('SELECT payload FROM oidc WHERE model=? AND id=? AND (expires IS NULL OR expires>?)');
 const byUid=stmt('SELECT payload FROM oidc WHERE model=? AND uid=? AND (expires IS NULL OR expires>?)');
 const byCode=stmt('SELECT payload FROM oidc WHERE model=? AND user_code=? AND (expires IS NULL OR expires>?)');
 const del=stmt('DELETE FROM oidc WHERE model=? AND id=?');
 const consume=stmt('UPDATE oidc SET payload=json_set(payload,\'$.consumed\',?) WHERE model=? AND id=? AND (expires IS NULL OR expires>?) AND json_extract(payload,\'$.consumed\') IS NULL');
 const revoke=stmt('DELETE FROM oidc WHERE grant_id=?');
 const decode=row=>row?JSON.parse(row.payload):undefined;
 class Adapter{
  constructor(model){this.model=model}
  async upsert(id,payload,expiresIn){upsert.run(this.model,id,JSON.stringify(payload),typeof expiresIn==='number'?now()+expiresIn:null,payload.uid??null,payload.userCode??null,grantable.has(this.model)?payload.grantId??null:null)}
  async find(id){return decode(read.get(this.model,id,now()))}
  async findByUid(uid){return decode(byUid.get(this.model,uid,now()))}
  async findByUserCode(code){return decode(byCode.get(this.model,code,now()))}
  async destroy(id){del.run(this.model,id)}
  async consume(id){if(consume.run(now(),this.model,id,now()).changes!==1)throw Error('authorization artifact already consumed or expired');}
  async revokeByGrantId(grantId){revoke.run(grantId)}
 }
 const accountSet=stmt('INSERT INTO accounts(subject,nickname,first_id_login,last_id_login,chat_registered_at) VALUES(?,?,?,?,?) ON CONFLICT(subject) DO UPDATE SET nickname=excluded.nickname,last_id_login=excluded.last_id_login,chat_registered_at=COALESCE(accounts.chat_registered_at,excluded.chat_registered_at)');
 const accountRead=stmt('SELECT a.subject,a.nickname,a.first_id_login,a.last_id_login,a.chat_registered_at,b.member_no FROM accounts a LEFT JOIN account_member_snapshot b ON b.subject=a.subject WHERE a.subject=?');
 const memberSet=stmt('INSERT INTO account_member_snapshot VALUES(?,?) ON CONFLICT(subject) DO NOTHING');
 const csrfSet=stmt('INSERT INTO csrf VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET token_hash=excluded.token_hash,expires=excluded.expires');
 const csrfConsume=stmt('DELETE FROM csrf WHERE uid=? AND token_hash=? AND expires>?');
 const throttle=stmt('INSERT INTO throttles VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN expires<=? THEN 1 ELSE hits+1 END,expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING hits');
 const txPut=stmt('INSERT INTO account_tx VALUES(?,?,?)');
 const txTake=stmt('DELETE FROM account_tx WHERE tx_hash=? AND expires>? RETURNING payload');
 const sessionPut=stmt('INSERT INTO account_sessions VALUES(?,?,?)');
 const sessionGet=stmt('SELECT subject FROM account_sessions WHERE session_hash=? AND expires>?');
 const sessionDelete=stmt('DELETE FROM account_sessions WHERE session_hash=?');
 const registrationPut=stmt('INSERT INTO registration_pending VALUES(?,?,?,?) ON CONFLICT(uid) DO UPDATE SET proof_hash=excluded.proof_hash,subject=excluded.subject,expires=excluded.expires');
 const registrationTake=stmt('DELETE FROM registration_pending WHERE uid=? AND proof_hash=? AND expires>? RETURNING subject');
 function sweep(){let t=now();db.prepare('DELETE FROM oidc WHERE expires IS NOT NULL AND expires<=?').run(t);db.prepare('DELETE FROM csrf WHERE expires<=?').run(t);db.prepare('DELETE FROM throttles WHERE expires<=?').run(t);for(const tname of ['account_tx','account_sessions','registration_pending'])db.prepare('DELETE FROM '+tname+' WHERE expires<=?').run(t)}
 return {Adapter,accountSet:(id,name,registeredAt,memberNo)=>{accountSet.run(id,name,now(),now(),registeredAt??null);if(Number.isSafeInteger(memberNo)&&memberNo>0)memberSet.run(id,memberNo)},accountRead:id=>accountRead.get(id),csrfSet:(uid,hash)=>csrfSet.run(uid,hash,now()+900),csrfConsume:(uid,hash)=>csrfConsume.run(uid,hash,now()).changes===1,allow:(key,limit,window)=>{let t=now();return throttle.get(key,t+window,t,t).hits<=limit},txPut:(key,payload)=>txPut.run(key,JSON.stringify(payload),now()+300),txTake:key=>decode(txTake.get(key,now())),sessionPut:(key,sub)=>sessionPut.run(key,sub,now()+1800),sessionGet:key=>sessionGet.get(key,now())?.subject,sessionDelete:key=>sessionDelete.run(key),registrationPut:(uid,proof,sub)=>registrationPut.run(uid,proof,sub,now()+300),registrationTake:(uid,proof)=>registrationTake.get(uid,proof,now())?.subject,sweep,close:()=>db.close()};
}
