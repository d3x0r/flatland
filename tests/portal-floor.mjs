import assert from 'node:assert/strict';
import {World} from '../flatland_client/flatland.classes.mjs';
import {buildPortalScene,moveCamera,insideVolume} from '../flatland_client/portal3d.mjs';
import {editInteriorWall} from '../server/interior-edits.mjs';
const log=console.log;console.log=()=>{};
const near=(a,b)=>assert.ok(Math.abs(a-b)<2e-6,`${a} != ${b}`);
try {
  const w=new World();w.createSquareSector(0,0);const outer=w.walls[3].addConnectedSector(5);
  w.setSectorHeights(1,.5,4);let scene=buildPortalScene(w);
  const start={x:4,y:0,z:1.6,sectorId:0},target={x:6,y:0,z:1.6};
  let next=moveCamera(scene,start,target,{followFloor:true});assert.equal(next.sectorId,1);near(next.z,2.1);near(next.x,6);assert.ok(insideVolume(scene,next));
  near(moveCamera(scene,start,target).z,1.6,'free flight keeps absolute elevation');
  next=moveCamera(scene,next,{x:4,y:0,z:next.z},{followFloor:true});assert.equal(next.sectorId,0);near(next.z,1.6);
  outer.addConnectedSector(5);w.setSectorHeights(2,1,5);scene=buildPortalScene(w);
  next=moveCamera(scene,start,{x:12,y:0,z:1.6},{followFloor:true});assert.equal(next.sectorId,2);near(next.z,2.6);near(next.x,12);
  w.createSquareSector(0,0);w.setSectorHeights(3,-100,100);scene=buildPortalScene(w);
  assert.deepEqual(moveCamera(scene,start,{x:12,y:0,z:1.6},{followFloor:true}),next,'unjoined overlap does not change floor following');
  w.setSectorHeights(1,.5,1.9);scene=buildPortalScene(w);
  next=moveCamera(scene,start,target,{followFloor:true});assert.equal(next.sectorId,1);near(next.z,1.85);assert.ok(insideVolume(scene,next),'ceiling clearance clamps floor-relative elevation');
  w.setSectorHeights(1,3,5);scene=buildPortalScene(w);
  next=moveCamera(scene,start,target,{followFloor:true});assert.equal(next.sectorId,0);assert.ok(next.x<5,'closed height overlap cannot be crossed');
  w.setSectorHeights(1,2,5);scene=buildPortalScene(w);
  next=moveCamera(scene,start,target,{followFloor:true});assert.equal(next.sectorId,0,'a sill above eye level still blocks the point camera');
  w.setSectorHeights(1,.5,4);editInteriorWall(w,{wid:3,lineId:3,tilt:10,pivotZ:1.5});scene=buildPortalScene(w);
  next=moveCamera(scene,{...start,x:3},target,{followFloor:true});assert.equal(next.sectorId,1);assert.ok(insideVolume(scene,next));near(next.z,2.1);
  // Following works with wall sliding in the same movement, not only a direct
  // unobstructed portal crossing.
  next=moveCamera(scene,{x:3,y:4,z:1.6,sectorId:0},{x:8,y:6,z:1.6},{followFloor:true});assert.equal(next.sectorId,1);assert.ok(insideVolume(scene,next));near(next.z,2.1);
  log('Floor following passed: up/down steps, multiple portals, free flight, low ceilings, solid sills, disconnected overlap, tilted portals and wall sliding.');
}finally{console.log=log;}
