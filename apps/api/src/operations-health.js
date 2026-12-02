import {normalizeHardware} from './hardware-monitoring.js';
const text=(v,n=100)=>typeof v==='string'?v.slice(0,n):'';
const number=(v,min,max)=>(typeof v==='number'||typeof v==='string'&&v!=='')&&Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max?Number(v):null;
export function publicOperations(input,receivedAt=Date.now(),previous=null){
 if(!input||typeof input!=='object')return null;
 if(previous&&previous.sampledAt===input.sampledAt)return previous;
 const list=(v,n)=>Array.isArray(v)?v.slice(0,n):[];
 return {receivedAt,...(input.hardware?{hardware:normalizeHardware(input.hardware)}:{}),sampledAt:number(input.sampledAt,0,1e12),disks:list(input.disks,16).map(r=>({name:text(r?.name),healthy:typeof r?.healthy==='boolean'?r.healthy:null})),...(Number.isSafeInteger(input.driveCount)&&input.driveCount>=0?{driveCount:input.driveCount}:{}),ups:list(input.ups,8).map(r=>({name:text(r?.name),status:text(r?.status,80),charge:number(r?.charge,0,100),runtime:number(r?.runtime,0,1e9)})),errors:list(input.errors,32).map(v=>text(v,240))};
}
export function operationsView(nodes,now=Date.now()){
 return {sampledAt:new Date(now).toISOString(),nodes:nodes.map(n=>({id:n.id,name:n.name,online:n.online,version:n.version,status:!n.online?'offline':n.version<7?'update-required':!n.operations?'waiting':now-n.operations.receivedAt>180000?'stale':'current',...{report:n.operations||null}}))};
}
export function operationalConditions(view){
 const rows=[];
 for(const node of view.nodes.filter(n=>n.status==='current')){
  const add=(id,title,severity,details)=>rows.push({key:`operations:${node.id}:${id}`,connectorId:`operations:${node.id}`,provider:'hardware',source:node.name,title,severity,details});
  for(const disk of node.report.disks)if(disk.healthy===false)add('disk:'+disk.name,'Disk health failure','critical',`${disk.name} reports a failed SMART health assessment. Protect data and inspect the disk.`);
  for(const ups of node.report.ups){const flags=ups.status.split(/\s+/);if(flags.includes('LB'))add('ups:'+ups.name,'UPS battery low','critical','Protect workloads and check the UPS shutdown policy.');else if(flags.includes('OB'))add('ups:'+ups.name,'UPS running on battery','warning','Mains power is unavailable. Check remaining runtime.');}
 }
 return rows;
}
export function validateOperationalAction(body){
 const fail=m=>{throw Object.assign(Error(m),{status:400})};
 if(!body||typeof body!=='object')fail('Invalid operational request');
 const action=body.action;
 if(!['network-check','install-tools'].includes(action))fail('Unsupported operational action');
 const result={action};
 return result;
}
export function operationalRecovery(alert,view){
 const node=view?.nodes?.find(n=>alert.connectorId===`operations:${n.id}`);if(node?.status!=='current')return false;
 const suffix=alert.key?.slice(`operations:${node.id}:`.length);
 if(suffix?.startsWith('disk:'))return node.report.disks.some(r=>r.name===suffix.slice(5)&&r.healthy===true);
 if(suffix?.startsWith('ups:'))return node.report.ups.some(r=>r.name===suffix.slice(4)&&r.status.split(/\s+/).includes('OL')&&!r.status.split(/\s+/).some(v=>['OB','LB'].includes(v)));
 return false;
}
