import assert from 'node:assert/strict';
import {World,Vector} from '../flatland_client/flatland.classes.mjs';
import {encodeWorld,decodeWorld} from '../server/world-codec.mjs';
import {editInteriorWall} from '../server/interior-edits.mjs';
import {wallPlane,validateVolumes,junctions,atHeight} from '../flatland_client/wall-planes.mjs';

const log=console.log;console.log=()=>{};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
function sealed(world) {
  const edges=validateVolumes(world);
  for(const group of junctions(world))for(const z of [0,1.5,3]) {
    let first;
    for(const [wall,end] of group.members) {
      const edge=edges.get(wall.id),p=atHeight(end?edge.b:edge.a,end?edge.bv:edge.av,z);
      if(first){near(p.x,first.x);near(p.y,first.y);}else first=p;
    }
  }
}
function rotate(world,wall,pivot,degrees) {
  editInteriorWall(world,{wid:wall.id,lineId:wall.line.id,rotate:degrees,pivotX:pivot.x,pivotY:pivot.y,pivotZ:pivot.z});
  sealed(world);
}
try {
  for(const lean of [0,8]) {
    const world=new World();world.createSquareSector(0,0);
    const outer=world.walls[3].addConnectedSector(5);outer.move(0,1,false);
    const wall=world.walls[3],mate=wall.into,line=wall.line;
    if(lean)editInteriorWall(world,{wid:wall.id,lineId:line.id,tilt:lean,pivotZ:1.5});
    world.createSquareSector(0,0); // Coincident geometry is not connected.
    const unrelated=world.walls.filter(w=>w?.sector===world.sectors[2]).map(w=>({id:w.line.id,r:JSON.stringify(w.line.r)}));
    assert.equal(unrelated.length,4);
    const p=wallPlane(line),z=1.3;
    const grab={x:line.r.o.x+p.n.x*p.k*z+p.n.y*1.2,y:line.r.o.y+p.n.y*p.k*z-p.n.x*1.2,z};
    const before=world.lines.filter(Boolean).map(l=>({id:l.id,o:{...l.r.o},n:{...l.r.n},k:l.planeTilt||0}));
    rotate(world,wall,grab,7);
    const after=wallPlane(line),angle=7*Math.PI/180;
    near(after.n.x,p.n.x*Math.cos(angle)-p.n.y*Math.sin(angle));
    near(after.n.y,p.n.x*Math.sin(angle)+p.n.y*Math.cos(angle));near(after.k,p.k);
    near(after.n.x*grab.x+after.n.y*grab.y,after.c+after.k*z);
    assert.equal(wall.into,mate);assert.equal(mate.line,line,'shared live line identity survives');
    for(const {id,r} of unrelated)assert.equal(JSON.stringify(world.lines[id].r),r);
    if(!lean)assert.ok(world.lines.filter(Boolean).every(l=>!l.planeTilt),'vertical neighbours stay vertical');
    sealed(decodeWorld(encodeWorld(world)));
    rotate(world,wall,grab,-7);
    for(const old of before) {
      const current=world.lines[old.id];near(current.r.o.x,old.o.x);near(current.r.o.y,old.o.y);
      near(current.r.n.x,old.n.x);near(current.r.n.y,old.n.y);
    }
    const snapshot=encodeWorld(world);
    for(const args of [{rotate:NaN},{rotate:46},{rotate:2,pivotX:Infinity},{rotate:2,push:1}]) {
      assert.throws(()=>editInteriorWall(world,{wid:wall.id,lineId:line.id,pivotX:grab.x,pivotY:grab.y,...args}));
      assert.equal(encodeWorld(world),snapshot);
    }
    assert.throws(()=>rotate(world,wall,{x:10000,y:10000,z:0},30),/collapse|invert|cross|corner/);
    assert.equal(encodeWorld(world),snapshot,'invalid geometry is rejected atomically');
  }
  const split=new World();split.createSquareSector(0,0);split.walls[3].addConnectedSector(5);
  const wall=split.walls[3],x=wall.line.r.o.x;
  wall.splitAt(new Vector(x,0));
  const half=wall.end,first=wallPlane(wall.line),second=wallPlane(half.line);
  near(Math.abs(first.n.x*second.n.x+first.n.y*second.n.y),1);
  rotate(split,wall,{x,y:1,z:1.5},10);
  const a=wallPlane(wall.line),b=wallPlane(half.line),alignment=a.n.x*b.n.x+a.n.y*b.n.y;
  near(Math.abs(alignment),1);near(b.c,alignment*a.c);
  log('Interior rotation passed: fixed vertical axis, preserved lean, joined multi-wall corners, split planes, overlap isolation, serialization and atomic rejection.');
}finally{console.log=log;}
