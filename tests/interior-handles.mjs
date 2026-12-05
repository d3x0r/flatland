import assert from 'node:assert/strict';
import {World,Vector} from '../flatland_client/flatland.classes.mjs';
import {encodeWorld,decodeWorld} from '../server/world-codec.mjs';
import {editInteriorHandle,editInteriorWall} from '../server/interior-edits.mjs';
import {junctions,validateVolumes,atHeight} from '../flatland_client/wall-planes.mjs';
import {buildPortalScene} from '../flatland_client/portal3d.mjs';
import {interiorHandles,pickInteriorHandle,projectInteriorPoint,HandleDrag} from '../flatland_client/interior-handles.mjs';
const log=console.log;console.log=()=>{};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const edit=(w,id,options)=>editInteriorHandle(w,{wid:id,lineId:w.walls[id].line.id,...options});
const point=(w,id,end,z)=>{const e=validateVolumes(w).get(id);return atHeight(end?e.b:e.a,end?e.bv:e.av,z);};
function sealed(w) {
  const geometry=validateVolumes(w);
  for(const group of junctions(w))for(const z of [-1,0,1.5,3,4]) {
    let first;
    for(const [wall,end] of group.members) {
      const e=geometry.get(wall.id),p=atHeight(end?e.b:e.a,end?e.bv:e.av,z);
      if(first){near(p.x,first.x);near(p.y,first.y);}else first=p;
      near(e.n.x*p.x+e.n.y*p.y,e.c+e.k*z);
    }
  }
}
try {
  for(const level of ['floor','ceiling'])for(const end of [false,true]) {
    const w=new World();w.createSquareSector(0,0);w.walls[3].addConnectedSector(5);
    w.setSectorHeights(0,1,4);w.setSectorHeights(1,1,4);
    const z=level==='floor'?1:4,other=5-z,a=point(w,3,end,z),b=point(w,3,end,other);
    const line=w.walls[3].line,mate=w.walls[3].into;
    edit(w,3,{kind:'corner',end,level,dx:.25,dy:.15});sealed(w);
    const after=point(w,3,end,z),fixed=point(w,3,end,other);
    near(after.x,a.x+.25);near(after.y,a.y+.15);near(fixed.x,b.x);near(fixed.y,b.y);
    assert.equal(w.walls[3].line,line);assert.equal(mate.line,line,'shared object identities survive edits');
    sealed(decodeWorld(encodeWorld(w)));
  }
  {
    const w=new World();w.createSquareSector(0,0);w.walls[3].addConnectedSector(5);
    editInteriorWall(w,{wid:3,lineId:3,tilt:8,pivotZ:1.5});
    const before=[0,1.5,3].map(z=>point(w,3,false,z));
    edit(w,3,{kind:'junction',end:false,dx:.1,dy:-.2});sealed(w);
    for(const [i,z] of [0,1.5,3].entries()) {
      const p=point(w,3,false,z);near(p.x,before[i].x+.1);near(p.y,before[i].y-.2);
    }
    const prior=[false,true].map(end=>point(w,3,end,3));
    edit(w,3,{kind:'rim',level:'floor',dx:.1,dy:.1});sealed(w);
    for(const [i,end] of [false,true].entries()) {const p=point(w,3,end,3);near(p.x,prior[i].x);near(p.y,prior[i].y);}
    edit(w,3,{kind:'corner',end:false,level:'floor',dz:.2});sealed(w);near(w.sectors[0].floorHeight,.2);near(w.sectors[1].floorHeight,0);
    const beforeBad=encodeWorld(w);
    assert.throws(()=>edit(w,3,{kind:'corner',end:false,level:'floor',dz:10}));
    assert.throws(()=>edit(w,3,{kind:'corner',end:false,level:'floor',dx:100}));
    assert.throws(()=>edit(w,3,{kind:'junction',end:false,dz:1}));
    assert.throws(()=>edit(w,3,{kind:'corner',end:false,level:'roof',dx:1}));
    assert.equal(encodeWorld(w),beforeBad,'rejected edits are atomic');
  }
  {
    const w=new World();w.createSquareSector(0,0);w.walls[3].addConnectedSector(5);
    const half=w.walls[3].splitAt(new Vector(5,0));half.peel();
    const group=junctions(w).find(g=>g.members.some(([wall,end])=>wall===half && Math.abs((end?wall.to:wall.from).y)<1e-7));
    const base=encodeWorld(w);
    for(const [wall,end] of group.members) {
      const copy=decodeWorld(base),p=point(copy,wall.id,end,0);
      edit(copy,wall.id,{kind:'junction',end,dx:.15,dy:.2});sealed(copy);
      for(const [other,e] of group.members){const q=point(copy,other.id,e,0);near(q.x,p.x+.15);near(q.y,p.y+.2);}
    }
  }
  {
    const w=new World();w.createSquareSector(0,0);w.createSquareSector(0,0);
    const untouched=w.walls.filter(wall=>wall?.sector.id===1).map(wall=>({...point(w,wall.id,false,0)}));
    edit(w,3,{kind:'corner',end:false,level:'ceiling',dx:.2,dy:.1});sealed(w);
    assert.deepEqual(w.walls.filter(wall=>wall?.sector.id===1).map(wall=>point(w,wall.id,false,0)),untouched,'coincident unjoined rooms do not participate');
  }
  {
    const w=new World();w.createSquareSector(0,0);const scene=buildPortalScene(w);
    const camera={x:-4,y:0,z:1.5,sectorId:0},selected={wid:3,lineId:3};
    const handles=interiorHandles(scene,camera,selected);
    assert.equal(handles.points.length,4);assert.ok(handles.segments.length>40);
    for(const corner of handles.points)assert.equal(pickInteriorHandle(handles,corner.screen).kind,'corner','corners take precedence over edges');
    const handle=handles.points[0],drag=new HandleDrag(handle,camera,handle.screen);
    const destination={...handle.p,x:handle.p.x+.2,y:handle.p.y+.3};
    const screen=projectInteriorPoint(camera,destination);drag.move(screen);const command=drag.take();
    near(command.dx,.2);near(command.dy,.3);editInteriorHandle(w,command);sealed(w);
    assert.equal(drag.take(),null);
    const height=new HandleDrag(handle,camera,handle.screen,{height:true});height.move({...handle.screen,y:handle.screen.y-20});
    assert.ok(height.take().dz>0);
    w.createSquareSector(0,0);const hidden=interiorHandles(buildPortalScene(w),camera,{wid:w.sectors[1].wall.id,lineId:w.sectors[1].wall.line.id});
    assert.equal(hidden.points.length,0);assert.equal(hidden.segments.length,0,'unjoined overlapping handles cannot be selected through walls');
  }
  log('Interior handles passed: corners, intersection/rim edges, pinned opposite height, planar joined/peeled junctions, overlap isolation, serialization, atomic rejection and perspective dragging.');
}finally{console.log=log;}
