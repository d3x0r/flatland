// Seed display-only bodies in an explicitly disposable two-room test world.
import assert from 'node:assert/strict';
import {JSOX} from '../node_modules/jsox/lib/jsox.mjs';
const [name]=process.argv.slice(2);
if(!name?.startsWith('Interior verification '))throw new Error('Supply a disposable verification world');
const ws=new WebSocket('ws://localhost:8191/','Flatland');
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let pending,serial=0;
const parser=JSOX.begin(msg=>{
  if(!pending || (msg.op!==pending.op && msg.op!=='error'))return;
  if(msg.op==='botStorage' && msg.requestId!==pending.id)return;
  const p=pending;pending=null;clearTimeout(p.timer);msg.error?p.reject(new Error(msg.error)):p.resolve(msg.data || msg);
});
ws.onmessage=e=>parser.write(e.data);
const request=(data,op='botStorage')=>new Promise((resolve,reject)=>{
  const id=++serial;pending={id,op,resolve,reject,timer:setTimeout(()=>reject(new Error('Timed out')),10000)};
  ws.send(JSOX.stringify({...data,requestId:id}));
});
try {
  await request({op:'worlds',key:''},'worlds');
  await request({op:'world',world:{name}},'world');
  const old=await request({op:'loadBots',worldName:name});assert.equal(old.bots.length,0,'Never overwrite existing bots');
  await request({op:'setSectorHeights',id:1,floorHeight:.75,ceilingHeight:3},'Sector');
  const bots=[{id:'render-body-a',designId:'render-design',pose:{x:7,y:0,yaw:0,sectorId:1},brain:'[]'}];
  await request({op:'saveBots',worldName:name,revision:old.revision,data:{bots,tags:false,designs:[{id:'render-design',name:'Display test',circuit:'[]'}]}});
  const saved=await request({op:'loadBots',worldName:name});assert.deepEqual(saved.bots,bots);
  console.log('Saved display fixture: one bot at (7, 0), sector 1 floor 0.75, without opening Bot lab.');
}finally{ws.close();}
