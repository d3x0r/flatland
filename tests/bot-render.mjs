import assert from 'node:assert/strict';
import {World} from '../flatland_client/flatland.classes.mjs';
import {buildPortalScene,renderPortalFrame} from '../flatland_client/portal3d.mjs';
import {renderPortalBots,bodyRayInterval,bodyRayHit,drawMapBots} from '../flatland_client/bot-render.mjs';
import {computeVisibility} from '../flatland_client/visibility.mjs';
import {editInteriorWall} from '../server/interior-edits.mjs';
const log=console.log;console.log=()=>{};
try {
  const world=new World();world.createSquareSector(0,0);world.walls[3].addConnectedSector(5);world.createSquareSector(0,0);
  world.setSectorHeights(0,0,4);world.setSectorHeights(1,1,4);
  const camera={x:0,y:0,z:2,sectorId:0},bot={id:1,pose:{x:7,y:0,yaw:0,sectorId:1},radius:.2};
  let scene=buildPortalScene(world);
  const draw=(bots)=>{const p=new Uint8ClampedArray(160*100*4);renderPortalBots(scene,camera,p,160,100,{bots});return p;};
  const visible=draw([bot]);assert.ok(visible.some(v=>v),'joined room body is visible');
  assert.ok(!draw([{...bot,pose:{...bot.pose,x:2,sectorId:2}}]).some(v=>v),'overlapping unjoined sector stays hidden');
  assert.ok(!draw([{...bot,pose:{...bot.pose,x:12}}]).some(v=>v),'wall occludes body beyond the room');
  assert.ok(!draw([{...bot,invalid:true}]).some(v=>v));
  const interval=bodyRayInterval(camera,{x:1,y:0},bot,1,4);
  assert.equal(interval.bottom,1);assert.equal(interval.top,1.7);
  assert.equal(bodyRayHit(camera,0,interval),null,'body does not float to eye height');
  assert.ok(bodyRayHit(camera,-.1,interval)>6);
  const near={...bot,id:2,pose:{...bot.pose,x:3,sectorId:0}};
  assert.deepEqual(draw([bot,near]),draw([near,bot]),'body depth ordering is independent of input order');
  const cells=computeVisibility(scene,camera).cells;let arcs=0,clips=0;
  const ctx={save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},clip(){clips++;},arc(){arcs++;},fill(){},stroke(){}};
  drawMapBots(ctx,[bot,{...bot,pose:{...bot.pose,sectorId:2}}],p=>p,1,cells);
  assert.equal(arcs,1);assert.equal(clips,1,'LOS clips only against the matching sector cells');
  world.setSectorHeights(1,5,8);scene=buildPortalScene(world);
  assert.ok(!draw([bot]).some(v=>v),'closed height opening hides body');
  world.setSectorHeights(1,1,4);
  editInteriorWall(world,{wid:3,lineId:world.walls[3].line.id,tilt:5,pivotZ:1.5});scene=buildPortalScene(world);
  assert.ok(draw([bot]).some(v=>v),'tilted portals still admit the body');
  assert.ok(!draw([{...bot,pose:{...bot.pose,x:2,sectorId:2}}]).some(v=>v));
  const timings=[];
  for(const width of [640,320]) {
    const height=width*5/8,pixels=new Uint8ClampedArray(width*height*4),start=performance.now();
    renderPortalFrame(scene,camera,pixels,width,height);const geometry=performance.now()-start,t=performance.now();
    renderPortalBots(scene,camera,pixels,width,height,{bots:[bot]});
    timings.push({width,geometryMs:Math.round(geometry),bodiesMs:Math.round(performance.now()-t)});
  }
  log('Bot rendering passed: floor anchoring, portal/height clipping, tilted walls, overlap isolation, depth ordering and LOS sector clips. '+JSON.stringify(timings));
}finally{console.log=log;}
