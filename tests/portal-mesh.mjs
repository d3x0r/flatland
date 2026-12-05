import assert from 'node:assert/strict';
import {World} from '../flatland_client/flatland.classes.mjs';
import {buildPortalScene} from '../flatland_client/portal3d.mjs';
import {triangulate,sectorMesh,portalDrawList,bodySectors,STRIDE} from '../flatland_client/portal-mesh.mjs';
const log=console.log;console.log=()=>{};
try {
  const w=new World();w.createSquareSector(0,0);w.walls[3].addConnectedSector(5);w.createSquareSector(0,0);
  w.setSectorHeights(1,.75,3);const scene=buildPortalScene(w),camera={x:0,y:0,z:1.5,sectorId:0};
  for(const sector of scene.sectors.values()){const mesh=sectorMesh(scene,sector);assert.equal(mesh.length%(STRIDE*3),0);assert.ok(mesh.every(Number.isFinite));}
  const jobs=portalDrawList(scene,camera);assert.ok(jobs.some(j=>j.sectorId===1));assert.ok(!jobs.some(j=>j.sectorId===2));
  assert.ok(!portalDrawList(scene,camera,{yaw:Math.PI}).some(j=>j.sectorId===1),'reject out-of-view portal');
  assert.throws(()=>portalDrawList(scene,camera,{maxJobs:1}),/limit/,'no silent truncation');
  const polygon=[[0,0],[10,0],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10]].map(([x,y])=>({x,y,z:0}));
  const area=triangulate(polygon).reduce((sum,[a,b,c])=>sum+Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/2,0);
  assert.equal(area,72,'triangulate concavity without filling its notch');
  const bot={pose:{x:5.05,y:0,sectorId:1},radius:.2};assert.deepEqual([...bodySectors(scene,bot)].sort(),[0,1]);
  assert.ok(!bodySectors(scene,bot).has(2));
  w.setSectorHeights(1,5,8);const closed=buildPortalScene(w);assert.equal(portalDrawList(closed,camera).length,1);assert.deepEqual([...bodySectors(closed,bot)],[1]);
  log('Portal meshes passed: concave triangulation, finite geometry, clipping, disconnected overlap, closed heights and straddling bodies.');
}finally{console.log=log;}
