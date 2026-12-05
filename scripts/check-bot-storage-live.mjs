// Verify only the explicitly named disposable world, after placing a bot in UI.
import assert from 'node:assert/strict';
import {JSOX} from '../node_modules/jsox/lib/jsox.mjs';
const [name]=process.argv.slice(2);
if(!name?.startsWith('Interior verification '))throw new Error('Supply a disposable verification world name');
const ws=new WebSocket('ws://localhost:8191/','Flatland');
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let pending,serial=0;
const parser=JSOX.begin(msg=>{
  if(!pending)return;
  if(msg.op==='error' || (msg.op===pending.op && (msg.op!=='botStorage' || msg.requestId===pending.id))) {
    const p=pending;pending=null;clearTimeout(p.timer);msg.error?p.reject(Object.assign(new Error(msg.error),{code:msg.code})):p.resolve(msg.data || msg);
  }
});
ws.onmessage=e=>parser.write(e.data);
function request(data,op='botStorage') {
  return new Promise((resolve,reject)=>{
    const id=++serial;pending={id,op,resolve,reject,timer:setTimeout(()=>reject(new Error('Timed out')),10000)};
    ws.send(JSOX.stringify({...data,requestId:id}));
  });
}
try {
  await request({op:'worlds',key:''},'worlds');
  await assert.rejects(request({op:'loadBots',worldName:name}),/Open the requested world/);
  await request({op:'world',world:{name}},'world');
  const original=await request({op:'loadBots',worldName:name});
  assert.equal(original.bots.length,1,'Place exactly one test bot in the UI first');
  const circuit=JSOX.parse(original.bots[0].brain);
  assert.ok(circuit.some(piece=>Math.abs(piece.p?.t-.55)<1e-6),'edited neuron threshold reached server');
  const data={bots:original.bots,tags:!original.tags};
  const changed=await request({op:'saveBots',worldName:name,revision:original.revision,data});
  await assert.rejects(request({op:'saveBots',worldName:name,revision:original.revision,data:{bots:[],tags:false}}),/another editor/);
  await request({op:'saveBots',worldName:name,revision:changed.revision,data:{bots:original.bots,tags:original.tags}});
  const restored=await request({op:'loadBots',worldName:name});
  assert.deepEqual(restored.bots,original.bots);assert.equal(restored.tags,original.tags);
  console.log('Live storage passed: selected-world scope, actual edited circuit, save acknowledgement, stale-writer rejection and reload.');
}finally{ws.close();}
