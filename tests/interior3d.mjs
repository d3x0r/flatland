import assert from 'node:assert/strict';
import {World,Vector} from '../flatland_client/flatland.classes.mjs';
import {encodeWorld,decodeWorld} from '../server/world-codec.mjs';
import {editInteriorWall,editSectorHeights,editPlanarGeometry} from '../server/interior-edits.mjs';
import {validateVolumes,junctions,wallPlane,atHeight} from '../flatland_client/wall-planes.mjs';
import {buildPortalScene,tracePlaneRay,pickInteriorWall,moveCamera,renderPortalFrame} from '../flatland_client/portal3d.mjs';
const log=console.log;console.log=()=>{};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const edit=(w,id,params)=>editInteriorWall(w,{wid:id,lineId:w.walls[id].line.id,...params});
function sealed(w) {
  const edges=validateVolumes(w);
  for(const group of junctions(w))for(const z of [-1,0,1.5,3,4]) {
    let first;
    for(const [wall,end] of group.members) {
      const e=edges.get(wall.id),p=atHeight(end?e.b:e.a,end?e.bv:e.av,z);
      if(first){near(p.x,first.x);near(p.y,first.y);}else first=p;
      const plane=wallPlane(wall.line);near(plane.n.x*p.x+plane.n.y*p.y,plane.c+plane.k*z);
    }
  }
}
try {
  const w=new World();w.createSquareSector(0,0);w.walls[3].addConnectedSector(5);
  const wall=w.walls[3],mate=wall.into,line=wall.line;
  edit(w,3,{push:.5});near(wall.line.r.o.x,4.5);assert.equal(wall.into,mate);assert.equal(mate.line,line);sealed(w);
  const camera={x:0,y:0,z:1.5,sectorId:0};
  let scene=buildPortalScene(w);
  assert.equal(pickInteriorWall(scene,camera,320,200,640,400).sectorId,1);
  assert.equal(pickInteriorWall(scene,camera,320,200,640,400,{includePortals:true}).wall.id,3);
  const pivot=wall.line.r.o.x;
  edit(w,3,{tilt:10,pivotZ:1.5});sealed(w);near(line.planeTilt,Math.tan(Math.PI/18));
  scene=buildPortalScene(w);
  near(tracePlaneRay(scene,camera,{x:1,y:0,z:0},{includePortals:true}).x,pivot);
  const high=tracePlaneRay(scene,{...camera,z:2.5},{x:1,y:0,z:0},{includePortals:true});
  near(high.x,pivot-line.planeTilt);assert.equal(high.wall.id,3);
  assert.equal(moveCamera(scene,camera,{x:8,y:0,z:1.5}).sectorId,1);
  assert.equal(decodeWorld(encodeWorld(w)).walls[3].line.planeTilt,line.planeTilt);
  const before=encodeWorld(w);
  assert.throws(()=>edit(w,3,{push:100}),/collapse|invert|cross|endpoints|corner/);
  assert.equal(encodeWorld(w),before,'rejected geometry leaves all live objects unchanged');
  assert.throws(()=>edit(w,3,{tilt:Infinity}));assert.throws(()=>editInteriorWall(w,{wid:3,lineId:-1,push:1}));
  assert.equal(encodeWorld(w),before);
  assert.throws(()=>editSectorHeights(w,0,0,1000),/collapse|invert|cross/);
  assert.equal(encodeWorld(w),before);
  const pixels=new Uint8ClampedArray(640*400*4);
  let start=performance.now();renderPortalFrame(scene,camera,pixels,640,400);
  log('Tilted 640×400 frame: '+Math.round(performance.now()-start)+'ms');
  const copy=decodeWorld(encodeWorld(w));copy.createSquareSector(0,0);copy.setSectorHeights(2,-100,100);
  const overlap=new Uint8ClampedArray(pixels.length);renderPortalFrame(buildPortalScene(copy),camera,overlap,640,400);
  assert.deepEqual(overlap,pixels,'tilted rays cannot see unjoined overlapping rooms');
  const split=wall.splitAt(new Vector(wall.line.r.o.x,0));
  assert.ok(split);sealed(w);
  assert.ok(w.lines.filter(l=>l && Math.abs(l.planeTilt-line.planeTilt)<1e-8).length>=2);
  // Non-collinear third walls at each portal end require neighbouring tilt.
  const multi=new World();multi.createSquareSector(0,0);const outer=multi.walls[3].addConnectedSector(5);
  outer.move(0,2,false);edit(multi,3,{tilt:8,pivotZ:1.5});sealed(multi);
  assert.ok(multi.lines.some(l=>l!==multi.walls[3].line && Math.abs(l.planeTilt)>1e-5),'tilt propagates at multi-wall junctions');
  let broadcasts=0;multi.on('update',()=>{sealed(multi);broadcasts++;});
  editPlanarGeometry(multi,w=>w.walls[0].move(.2,.1,false));sealed(multi);assert.equal(broadcasts,1);
  editPlanarGeometry(multi,w=>w.walls[0].addConnectedSector(2));sealed(multi);
  editPlanarGeometry(multi,w=>w.deleteSector(2));sealed(multi);
  editPlanarGeometry(multi,w=>w.walls[0].addConnectedSector(2));sealed(multi); // reuse holes in live pools
  const multiBefore=encodeWorld(multi);
  assert.throws(()=>editPlanarGeometry(multi,w=>w.walls[3].move(100,0,false)));
  assert.equal(encodeWorld(multi),multiBefore);
  // Vertical flight hits the slanted wall, then slides along its plane.
  const single=new World();single.createSquareSector(0,0);edit(single,3,{tilt:30,pivotZ:0});sealed(single);
  scene=buildPortalScene(single);
  const stop=moveCamera(scene,{x:4,y:0,z:.5,sectorId:0},{x:4,y:0,z:2.5});
  near(stop.z,Math.sqrt(3)+(2.5-Math.sqrt(3))*Math.sqrt(3)/2);
  near(stop.x,4-(2.5-Math.sqrt(3))/2);
  assert.ok(stop.x+Math.tan(Math.PI/6)*stop.z<5);
  const down=moveCamera(scene,{x:0,y:0,z:1,sectorId:0},{x:0,y:0,z:-10});assert.ok(down.z>0 && down.z<.001);
  log('Interior 3D passed: selection, portal picking, push, real plane tilt, shared corners, atomic rejection, collision, overlap isolation, splitting and serialization.');
}finally{console.log=log;}
