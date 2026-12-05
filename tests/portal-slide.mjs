import assert from 'node:assert/strict';
import fs from 'node:fs';
import {World} from '../flatland_client/flatland.classes.mjs';
import {decodeWorld} from '../server/world-codec.mjs';
import {editInteriorWall} from '../server/interior-edits.mjs';
import {buildPortalScene,insideVolume,moveCamera,tracePlaneRay} from '../flatland_client/portal3d.mjs';
const log=console.log;console.log=()=>{};
const near=(a,b)=>assert.ok(Math.abs(a-b)<2e-6,`${a} != ${b}`);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
try {
  const world=new World();world.createSquareSector(0,0);let scene=buildPortalScene(world);
  const start={x:4,y:0,z:1.5,sectorId:0};
  let next=moveCamera(scene,start,{x:6,y:1,z:1.5});
  near(next.x,5);near(next.y,.5+Math.sqrt(5)/2);
  assert.ok(insideVolume(scene,next));assert.ok(next.y>1.6,'slide retains full residual speed rather than the projected component');
  next=moveCamera(scene,{...start,x:5-scene.epsilon*2},{x:6,y:.001,z:1.5});
  near(next.y,Math.hypot(1,.001));assert.ok(insideVolume(scene,next));
  next=moveCamera(scene,start,{x:6,y:0,z:1.5});near(next.x,5);near(next.y,0);near(next.z,1.5);
  next=moveCamera(scene,{x:4,y:4,z:1.5,sectorId:0},{x:6,y:6,z:1.5});
  near(next.x,5);near(next.y,5);assert.ok(insideVolume(scene,next),'solid corner cannot eject the camera');
  next=moveCamera(scene,{x:4,y:4,z:.5,sectorId:0},{x:6,y:6,z:1.5});
  near(next.z,2.5);assert.ok(insideVolume(scene,next),'two wall contacts allow full-speed movement up their crease');
  for(const [z,targetZ,boundary] of [[.5,-.5,0],[2.5,3.5,3]]) {
    next=moveCamera(scene,{x:0,y:0,z,sectorId:0},{x:2,y:0,z:targetZ});
    near(next.x,1+Math.sqrt(5)/2);near(next.z,boundary);assert.ok(insideVolume(scene,next));
  }
  next=moveCamera(scene,{x:0,y:-5+scene.epsilon*2,z:1.5,sectorId:0},{x:4,y:-5-scene.epsilon*2,z:1.5});
  near(next.x,4);assert.ok(insideVolume(scene,next),'grazing hit stays inside and slides');
  const back=moveCamera(scene,next,{x:0,y:0,z:1.5});near(back.x,0);near(back.y,0);
  next=moveCamera(scene,start,{x:5,y:0,z:1.5});assert.ok(insideVolume(scene,next),'exact endpoint contact retains collision metadata and clearance');
  world.walls[3].addConnectedSector(5);scene=buildPortalScene(world);
  next=moveCamera(scene,{x:0,y:4,z:1.5,sectorId:0},{x:8,y:6,z:1.5});
  near(next.x,4+Math.sqrt(68)/2);near(next.y,5);assert.equal(next.sectorId,1,'slide enters a portal beside the contacted wall');
  const expected={...next};world.createSquareSector(0,0);
  assert.deepEqual(moveCamera(buildPortalScene(world),{x:0,y:4,z:1.5,sectorId:0},{x:8,y:6,z:1.5}),expected,'unjoined overlapping rooms never affect collision response');
  world.setSectorHeights(1,2,3);scene=buildPortalScene(world);
  next=moveCamera(scene,{x:4,y:0,z:1.5,sectorId:0},{x:6,y:1,z:1.5});
  assert.equal(next.sectorId,0,'a portal sill is a solid wall below its opening');near(next.y,.5+Math.sqrt(5)/2);
  const tilted=new World();tilted.createSquareSector(0,0);editInteriorWall(tilted,{wid:3,lineId:3,tilt:30,pivotZ:0});scene=buildPortalScene(tilted);
  next=moveCamera(scene,{x:4,y:0,z:.5,sectorId:0},{x:4,y:0,z:2.5});
  near(next.x,4-(2.5-Math.sqrt(3))/2);near(next.z,Math.sqrt(3)+(2.5-Math.sqrt(3))*Math.sqrt(3)/2);assert.ok(insideVolume(scene,next));
  {
    // A concave wall ends before the next angled boundary. Its infinite plane
    // must not keep constraining motion after the finite face has been left.
    const points=[[0,0],[10,-10],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10]];
    const room={id:0,floorHeight:0,ceilingHeight:3},lines=[],walls=[];
    points.forEach(([x,y],i)=>{
      const [bx,by]=points[(i+1)%points.length],line={id:i,planeTilt:0,r:{o:{x,y},n:{x:bx-x,y:by-y}}};lines.push(line);
      walls.push({id:i,sector:room,line,from:{x,y},to:{x:bx,y:by},next:()=>walls[(i+1)%points.length]});
    });
    room.wall=walls[0];const concave=buildPortalScene({sectors:[room],walls,lines});
    const end=moveCamera(concave,{x:2,y:8,z:1.5,sectorId:0},{x:8,y:-20,z:1.5});
    near(end.x,10);near(end.y,-10);assert.ok(insideVolume(concave,end));
  }
  let seed=771;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
  const exercise=(scene,current,count)=>{
    const b=scene.bounds;
    for(let i=0;i<count;i++) {
      const target={x:b.minX+(random()*2-.5)*(b.maxX-b.minX),y:b.minY+(random()*2-.5)*(b.maxY-b.minY),z:random()*12-4};
      const next=moveCamera(scene,current,target);
      assert.ok(insideVolume(scene,next),'random wall/floor/ceiling slides remain inside their sector');
      assert.ok(distance(current,next)<=distance(current,target)+scene.epsilon*32,'collision response cannot spend more than the movement budget');
      assert.ok(tracePlaneRay(scene,next,{x:1,y:0,z:0}),'sliding cannot strand the renderer on a boundary');
      current=next;
    }
  };
  exercise(scene,{x:0,y:0,z:1.5,sectorId:0},500);
  if(process.argv[2]) {
    let count=0;
    for(const entry of JSON.parse(fs.readFileSync(process.argv[2])).worlds) {
      const scene=buildPortalScene(decodeWorld(entry.data)),b=scene.bounds;
      for(const sector of scene.sectors.values()) {
        let current;
        for(let i=0;i<20000 && !current;i++) {
          const p={x:b.minX+random()*(b.maxX-b.minX),y:b.minY+random()*(b.maxY-b.minY),z:(sector.floor+sector.ceiling)/2,sectorId:sector.id};
          if(insideVolume(scene,p))current=p;
        }
        assert.ok(current,'find a camera position in captured sector '+sector.id);exercise(scene,current,100);count+=100;
      }
    }
    log(`Captured-world 3D sliding passed: ${count} movement sweeps.`);
  }
  log('3D sliding passed: full residual speed, head-on stops, corners/creases, tilted walls, floors/ceilings, grazing contact, portals and overlap isolation.');
}finally{console.log=log;}
