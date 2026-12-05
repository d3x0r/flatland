import assert from 'node:assert/strict';
import {World} from '../flatland_client/flatland.classes.mjs';
import {encodeWorld,decodeWorld} from '../server/world-codec.mjs';
import {buildPortalScene,traceHeightRay,moveCamera,renderPortalFrame} from '../flatland_client/portal3d.mjs';
const log=console.log;console.log=()=>{};
try {
  const world=new World();world.createSquareSector(0,0);world.walls[3].addConnectedSector(5);
  world.createSquareSector(0,0); // a coincident but unjoined room
  world.setSectorHeights(0,0,4);world.setSectorHeights(1,1,3);world.setSectorHeights(2,-50,50);
  const camera={x:0,y:0,z:2,sectorId:0},east={x:1,y:0};
  let scene=buildPortalScene(world);
  let hit=traceHeightRay(scene,camera,east,0);
  assert.equal(hit.sectorId,1);assert.equal(hit.kind,'wall');assert.equal(hit.distance,10);
  for(const slope of [.3,-.3]) {
    hit=traceHeightRay(scene,camera,east,slope);
    assert.equal(hit.kind,'wall');assert.equal(hit.sectorId,0);assert.equal(hit.distance,5,'sill/lintel closes the rest of a joined wall');
  }
  for(const slope of [.15,-.15]) {
    hit=traceHeightRay(scene,camera,east,slope);
    assert.equal(hit.kind,slope>0?'ceiling':'floor');assert.equal(hit.sectorId,1);
    assert.ok(Math.abs(hit.distance-1/.15)<1e-8);
  }
  assert.equal(moveCamera(scene,camera,{x:8,y:0}).sectorId,1);
  const low=moveCamera(scene,{...camera,z:.5},{x:8,y:0});assert.equal(low.sectorId,0);assert.ok(low.x<5);
  const pixels=new Uint8ClampedArray(160*100*4);
  renderPortalFrame(scene,camera,pixels,160,100);
  world.sectors[2].floorHeight=-100;world.sectors[2].ceilingHeight=100;
  const overlapping=new Uint8ClampedArray(pixels.length);
  renderPortalFrame(buildPortalScene(world),camera,overlapping,160,100);
  assert.deepEqual(overlapping,pixels,'unjoined overlapping geometry never affects any rendered pixel');
  world.setSectorHeights(1,5,8);scene=buildPortalScene(world);
  assert.equal(traceHeightRay(scene,camera,east,0).sectorId,0,'disjoint vertical ranges make a solid wall');
  assert.equal(moveCamera(scene,camera,{x:8,y:0}).sectorId,0);
  const copy=decodeWorld(encodeWorld(world));
  assert.equal(copy.sectors[0].ceilingHeight,4);assert.equal(copy.sectors[1].floorHeight,5);
  copy.walls[0].addConnectedSector(2);assert.equal(copy.sectors[3].ceilingHeight,4,'new sectors inherit source heights');
  const before=encodeWorld(world);
  for(const [floor,ceiling] of [[2,2],[4,1],[NaN,3],[0,Infinity]]) assert.throws(()=>world.setSectorHeights(0,floor,ceiling));
  assert.equal(encodeWorld(world),before,'invalid edits are atomic');
  const fresh=new World();fresh.createSquareSector(0,0);assert.equal(fresh.sectors[0].floorHeight,0);assert.equal(fresh.sectors[0].ceilingHeight,3);
  const start=performance.now();renderPortalFrame(buildPortalScene(copy),camera,new Uint8ClampedArray(640*400*4),640,400);
  log('Portal 3D passed: height clipping, floors/ceilings, disconnected overlap, movement, height validation and serialization. 640×400 frame: '+Math.round(performance.now()-start)+'ms');
} finally {console.log=log;}
