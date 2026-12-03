import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET||='test-secret-for-mobile-push-tests-0000000000';
process.env.JWT_REFRESH_SECRET||='test-refresh-secret-for-mobile-push-tests-0000';
const {createMobilePush,mobileAlertAccess}=await import('../src/mobile-push.js');
const token='ExpoPushToken[testtoken0123456789]';
const user={sub:'user-1',sid:'session-1'};
function fixture(){
 let now=Date.parse('2026-12-01T12:00:00Z'),active=true,account={id:user.sub,status:'active',role:'viewer',token_version:0},state={},requests=[];
 const service=createMobilePush({persistence:{get:()=>state,mutate:fn=>fn(state)},db:{query:async(_sql,params)=>({rows:active&&params[0]===user.sub&&params[1]===user.sid?[account]:[]})},env:{},scope:()=> 'default',now:()=>now,fetcher:async(url,init)=>{requests.push({url,body:JSON.parse(init.body)});return {ok:true,json:async()=>({data:{status:'ok',id:'ticket'}})}}});
 return {service,state,requests,advance:n=>now+=n,expire:()=>active=false,alert:(id,severity='critical')=>({id,severity,status:'active',title:'private host title',details:'private details',triggered:new Date(now).toISOString(),lastSeen:new Date(now).toISOString()})};
}
test('push registration is session bound, explicit, deduplicated, and payloads omit infrastructure details',async()=>{
 const f=fixture();await assert.rejects(f.service.configure({...user,sid:null},{token,action:'enable'}),{status:400});
 await assert.rejects(f.service.configure(user,{token:'https://example.com',action:'enable'}),{status:400});
 assert.deepEqual(await f.service.configure(user,{token,action:'enable'}),{enabled:true});
 const a=f.alert('a');await f.service.deliver([a]);await f.service.deliver([a]);assert.equal(f.requests.length,1);
 assert.equal(f.requests[0].url,'https://exp.host/--/api/v2/push/send');assert.equal(f.requests[0].body.to,token);assert.ok(!JSON.stringify(f.requests[0]).includes('private'));
 f.advance(61000);f.expire();await f.service.deliver([f.alert('b')]);assert.equal(f.requests.length,1);assert.equal(f.state.mobilePushDevices.length,0);
});
test('push tests require registration and are rate limited, and disable removes registration',async()=>{
 const f=fixture();await assert.rejects(f.service.configure(user,{token,action:'test'}),{status:409});
 await f.service.configure(user,{token,action:'enable'});assert.deepEqual(await f.service.configure(user,{token,action:'test'}),{enabled:true,accepted:true});
 await assert.rejects(f.service.configure(user,{token,action:'test'}),{status:429});
 assert.deepEqual(await f.service.configure(user,{token,action:'disable'}),{enabled:false});await f.service.deliver([f.alert('a')]);assert.equal(f.requests.length,1);
});
test('scoped users cannot register for another cluster or bypass narrowed alert permissions',()=>{
 assert.equal(mobileAlertAccess({id:'a',role:'viewer',status:'active',cluster_roles:{lab:'viewer'}},'default'),false);
 assert.equal(mobileAlertAccess({id:'a',role:'viewer',status:'active',permission_keys:[]},'default'),false);
 assert.equal(mobileAlertAccess({id:'a',role:'viewer',status:'active'},'default'),true);
});
