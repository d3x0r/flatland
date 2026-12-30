// Uses only a disposable, explicitly named verification world on localhost.
import assert from 'node:assert/strict';
import {JSOX} from '../node_modules/jsox/lib/jsox.mjs';
import {encodeWorld} from '../server/world-codec.mjs';
import {validateVolumes,wallPlane} from '../flatland_client/wall-planes.mjs';
const [mode,name,scenario]=process.argv.slice(2);
if(!['prepare','remove'].includes(mode) || !name?.startsWith('Interior verification '))throw new Error('Usage: check-interior-live.mjs prepare|remove "Interior verification <unique suffix>"');
const log=console.log;console.log=()=>{};
const ws=new WebSocket('ws://localhost:8191/','Flatland');
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let pending;
const parser=JSOX.begin(msg=>{
  if(!pending)return;
  if(msg.op==='error'){const p=pending;pending=null;clearTimeout(p.timer);p.reject(new Error(msg.error));}
  else if(msg.op===pending.op){const p=pending;pending=null;clearTimeout(p.timer);p.resolve(msg);}
});
ws.onmessage=e=>parser.write(e.data);
const request=(msg,op)=>new Promise((resolve,reject)=>{
  pending={op,resolve,reject,timer:setTimeout(()=>reject(new Error('Timed out waiting for '+op)),8000)};
  ws.send(JSOX.stringify(msg));
});
try {
  const list=await request({op:'worlds',key:''},'worlds');
  if(mode==='remove') {
    assert.ok(list.worlds.some(w=>w.name===name),'Only remove the named verification world');
    await request({op:'deleteWorld',world:{name}},'deleteWorld');
    log('Removed '+name);
  }else {
    assert.ok(!list.worlds.some(w=>w.name===name),'Never overwrite an existing world');
    await request({op:'create',sub:'world',name},'world');
    let {world}=await request({op:'move',t:'o',wid:3,lockCreate:true,scale:.2,x:0,y:0},'worldUpdate');
    ws.send('{op:endDrag}');
    assert.equal(world.sectors.filter(Boolean).length,2);
    const lineId=world.walls[3].line.id;
    ({world}=await request({op:'editWall3D',wid:3,lineId,push:-.25,tilt:-5,pivotZ:1.5},'worldUpdate'));
    world.restoreSectorOwners();validateVolumes(world);
    assert.ok(Math.abs(world.walls[3].line.planeTilt-Math.tan(-Math.PI/36))<1e-8);
    assert.equal(world.walls[3].line,world.walls[3].into.line);
    const before=encodeWorld(world);
    await assert.rejects(request({op:'editWall3D',wid:3,lineId,push:500},'worldUpdate'),/collapse|invert|cross/);
    // An unchanged operation broadcasts the authoritative state for comparison.
    ({world}=await request({op:'editWall3D',wid:3,lineId,push:0},'worldUpdate'));
    assert.equal(encodeWorld(world),before);
    if(scenario==='rotate') {
      const line=world.walls[3].line,plane=wallPlane(line),pivotZ=1.5;
      const pivotX=line.r.o.x+plane.n.x*plane.k*pivotZ,pivotY=line.r.o.y+plane.n.y*plane.k*pivotZ;
      for(const rotate of [7,-3,-4]) {
        ({world}=await request({op:'editWall3D',wid:3,lineId,rotate,pivotX,pivotY,pivotZ},'worldUpdate'));
        world.restoreSectorOwners();validateVolumes(world);
        const p=wallPlane(world.walls[3].line);
        assert.ok(Math.abs(p.k-plane.k)<1e-8);
        assert.ok(Math.abs(p.n.x*pivotX+p.n.y*pivotY-p.c-p.k*pivotZ)<1e-8);
        assert.equal(world.walls[3].line,world.walls[3].into.line);
      }
      log('Live rotation, fixed vertical pivot, preserved lean and joined-wall broadcasts passed.');
    }
    if(scenario==='handles') {
      for(const command of [
        {kind:'corner',end:false,level:'ceiling',dx:.2,dy:.1},
        {kind:'junction',end:true,dx:.1,dy:.1},
        {kind:'rim',level:'floor',dx:.1,dy:0},
        {kind:'corner',end:false,level:'floor',dz:.25}
      ]) {
        ({world}=await request({op:'editHandle3D',wid:3,lineId,...command},'worldUpdate'));
        world.restoreSectorOwners();validateVolumes(world);assert.equal(world.walls[3].line,world.walls[3].into.line);
      }
      const saved=encodeWorld(world);
      await assert.rejects(request({op:'editHandle3D',wid:3,lineId,kind:'corner',end:false,level:'floor',dz:10},'worldUpdate'),/height|collapse|invert/);
      ({world}=await request({op:'world',world:{name}},'world'));
      assert.ok(encodeWorld(world)===saved,'rejected handle edit must preserve the authoritative world');
      await request({op:'setSectorHeights',id:1,floorHeight:.75,ceilingHeight:4},'Sector');
      log('Live corner/edge edits, plane height, shared geometry, broadcasts and atomic rejection passed.');
    }
    if(scenario==='junction') {
      const x=world.walls[3].line.r.o.x;
      ({world}=await request({op:'splitWall',wall:3,start:{x:x-1,y:0,z:0},end:{x:x+1,y:0,z:0}},'worldUpdate'));
      const half=world.walls[3].end.id,mate=world.walls[half].into.id;
      ({world}=await request({op:'peelWall',id:half},'worldUpdate'));
      ({world}=await request({op:'move',t:'o',wid:half,x:.2,y:.1,lockSlope:false},'worldUpdate'));
      ws.send('{op:endDrag}');
      const other=world.walls[3].into.id;
      for(const [wid,t] of [[half,'e0'],[mate,'e0'],[3,'e1'],[other,'e1']]) {
        const prior={...world.walls[half].from};
        ({world}=await request({op:'move',t,wid,x:.06,y:.06,gridLock:true,scale:.005,lockSlope:false,lockLineOrigin:false},'worldUpdate'));
        world.restoreSectorOwners();validateVolumes(world);
        const p=world.walls[half].from;
        assert.ok(Math.abs(p.x-prior.x)+Math.abs(p.y-prior.y)>1e-5,'the selected endpoint must actually move');
        for(const q of [world.walls[mate].from,world.walls[3].to,world.walls[other].to])assert.ok(Math.hypot(q.x-p.x,q.y-p.y)<1e-6);
        ws.send('{op:endDrag}');
      }
      log('Live split/peel junction passed through all four endpoint handles with Grid Lock.');
    }
    log('Live push/tilt, join identity, broadcast and rejection passed: '+name);
  }
}finally{ws.close();}
