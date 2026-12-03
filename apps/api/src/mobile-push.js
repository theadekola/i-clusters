import {pool} from './db.js';
import {get,mutate} from './store.js';
import {notificationPreferences} from './notifications.js';
import {quietNow} from './notification-schedule.js';
import {permits} from './permission-policy.js';
const tokenPattern=/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,200}\]$/;
const levels={info:0,warning:1,critical:2};
const roleRanks=new Map([['viewer',10],['auditor',20],['operator',30],['admin',40],['owner',50]]);
const fail=(code,status=400)=>Object.assign(Error(code),{status});
const profile=()=>process.env.ICLUSTERS_CLUSTER_PROFILE||'default';
export function mobileAlertAccess(account,scope=profile()){
 if(!account||account.status!=='active'||!roleRanks.get(account.role))return false;
 if(account.role==='owner')return true;
 if(account.cluster_roles!=null){const assigned=account.cluster_roles[scope];if(!roleRanks.get(assigned)||roleRanks.get(assigned)>roleRanks.get(account.role))return false;}
 return permits(account.permission_keys,'GET','/alerts',{},account.id);
}
export function createMobilePush({persistence={get,mutate},db=pool,fetcher=fetch,now=()=>Date.now(),scope=profile,env=process.env}={}){
 let pending=null,lastPrune=0;
 const rows=()=>persistence.get().mobilePushDevices||[];
 async function account(user,sid){
  if(!sid||!user)return null;
  const result=await db.query('SELECT u.id,u.role,u.status,u.token_version,u.cluster_roles,u.permission_keys FROM users u JOIN auth_sessions s ON s.user_id=u.id WHERE u.id=$1 AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>NOW()',[user,sid]);
  return result.rows[0]||null;
 }
 async function prune(){
  const known=rows();if(!known.length)return;
  const valid=new Set();
  for(const row of known){
   let current;try{current=await account(row.user,row.sid)}catch{return}
   if(mobileAlertAccess(current,scope())&&(current.token_version||0)===row.version)valid.add(row.token+'|'+row.sid);
  }
  if(valid.size!==known.length){const examined=new Set(known.map(row=>row.token+'|'+row.sid));persistence.mutate(s=>{s.mobilePushDevices=(s.mobilePushDevices||[]).filter(row=>!examined.has(row.token+'|'+row.sid)||valid.has(row.token+'|'+row.sid))});}
 }
 async function send(token,body){
  const headers={'Content-Type':'application/json',Accept:'application/json'};
  if(env.EXPO_PUSH_ACCESS_TOKEN)headers.Authorization='Bearer '+env.EXPO_PUSH_ACCESS_TOKEN;
  const response=await fetcher('https://exp.host/--/api/v2/push/send',{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(10000),body:JSON.stringify({to:token,title:'i-Clusters',body,channelId:'infrastructure',priority:'high',ttl:3600,data:{kind:'infrastructure-alert'}})});
  if(!response.ok)throw fail('mobile_push_unavailable',502);
  const result=await response.json(),ticket=Array.isArray(result.data)?result.data[0]:result.data;
  if(ticket?.status==='ok')return true;
  if(ticket?.details?.error==='DeviceNotRegistered')return false;
  throw fail('mobile_push_unavailable',502);
 }
 async function configure(user,input){
  if(!user?.sid||typeof input?.token!=='string'||!tokenPattern.test(input.token)||!['enable','disable','test'].includes(input.action))throw fail('mobile_push_invalid');
  const token=input.token;
  if(input.action==='disable'){
   persistence.mutate(s=>{s.mobilePushDevices=(s.mobilePushDevices||[]).filter(row=>row.token!==token||row.user!==user.sub);});
   return {enabled:false};
  }
  const current=await account(user.sub,user.sid);
  if(!mobileAlertAccess(current,scope()))throw fail('mobile_push_forbidden',403);
  const registered=rows().find(row=>row.token===token&&row.user===user.sub&&row.sid===user.sid);
  if(input.action==='test'){
   if(!registered)throw fail('mobile_push_not_registered',409);
   if(now()-(registered.lastTest||0)<60000)throw fail('mobile_push_rate_limit',429);
   persistence.mutate(s=>{const row=s.mobilePushDevices.find(r=>r.token===token&&r.sid===user.sid);if(row)row.lastTest=now();});
   const accepted=await send(token,'Test notification');
   if(!accepted){persistence.mutate(s=>{s.mobilePushDevices=(s.mobilePushDevices||[]).filter(row=>row.token!==token||row.sid!==user.sid)});throw fail('mobile_push_not_registered',409);}
   return {enabled:true,accepted:true};
  }
  if(registered&&registered.version===(current.token_version||0))return {enabled:true};
  await prune();
  if(rows().filter(row=>row.token!==token).length>=100||rows().filter(row=>row.token!==token&&row.user===user.sub).length>=10)throw fail('mobile_push_limit',409);
  persistence.mutate(s=>{s.mobilePushDevices=(s.mobilePushDevices||[]).filter(row=>row.token!==token);s.mobilePushDevices.push({token,user:user.sub,sid:user.sid,version:current.token_version||0,since:now(),sent:[],nextAttempt:0});});
  return {enabled:true};
 }
 function deliver(alerts){
  if(pending)return pending;
  pending=(async()=>{
   if(now()-lastPrune>=3600000){lastPrune=now();await prune();}
   const pref=notificationPreferences(persistence.get());
   if(!pref.enabled||quietNow(pref,now())||pref.deliveryMode!=='immediate')return;
   const candidates=(alerts||[]).filter(a=>a.status==='active'&&!a.resolution&&['warning','critical'].includes(a.severity)&&levels[a.severity]>=levels[pref.minimumSeverity]&&Number.isFinite(Date.parse(a.triggered))&&Date.parse(a.triggered)<=now()&&Number.isFinite(Date.parse(a.lastSeen))&&Math.abs(now()-Date.parse(a.lastSeen))<=180000);
   if(!candidates.length)return;
   for(const row of rows().slice(0,100)){
    if(row.nextAttempt>now())continue;
    const eligible=candidates.filter(a=>Date.parse(a.triggered)>=row.since&&!row.sent.includes(a.id)).slice(0,20);
    if(!eligible.length)continue;
    let current;try{current=await account(row.user,row.sid)}catch{continue}
    if(!mobileAlertAccess(current,scope())||(current.token_version||0)!==row.version){persistence.mutate(s=>{s.mobilePushDevices=(s.mobilePushDevices||[]).filter(r=>r.token!==row.token||r.sid!==row.sid)});continue;}
    if(!rows().some(r=>r.token===row.token&&r.sid===row.sid))continue;
    let accepted;try{accepted=await send(row.token,'Alert notification')}catch{persistence.mutate(s=>{const r=s.mobilePushDevices.find(r=>r.token===row.token&&r.sid===row.sid);if(r)r.nextAttempt=now()+300000});continue;}
    persistence.mutate(s=>{const r=s.mobilePushDevices.find(r=>r.token===row.token&&r.sid===row.sid);if(!r)return;if(!accepted){s.mobilePushDevices=s.mobilePushDevices.filter(x=>x!==r);return}r.sent=[...new Set([...r.sent,...eligible.map(a=>a.id)])].slice(-1000);r.nextAttempt=now()+60000;});
   }
  })().finally(()=>{pending=null});return pending;
 }
 return {configure,deliver};
}
export const mobilePush=createMobilePush();
