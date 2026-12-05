import assert from 'node:assert/strict';
import fs from 'node:fs';
import {World,Vector} from '../flatland_client/flatland.classes.mjs';
import {encodeWorld,decodeWorld} from '../server/world-codec.mjs';
import {editPlanarGeometry,editInteriorWall} from '../server/interior-edits.mjs';
import {junctions,validateVolumes} from '../flatland_client/wall-planes.mjs';
import {gridDragDelta} from '../flatland_client/grid.mjs';
const log=console.log;console.log=()=>{};
const close=(a,b,message)=>assert.ok(Math.abs(a-b)<1e-6,`${message}: ${a} != ${b}`);
const geometry=w=>w.walls.map(w=>w && [w.from.x,w.from.y,w.to.x,w.to.y,w.line.planeTilt]);
function exercise(world,group) {
  const saved=encodeWorld(world);let expected;
  for(const [wall,end] of group.members) {
    const copy=decodeWorld(saved),chosen=copy.walls[wall.id];
    const origin={...(end?chosen.to:chosen.from)},grid={};
    const move=(dx,dy)=>editPlanarGeometry(copy,w=>end?w.walls[wall.id].setEnd(dx,dy,false,false):w.walls[wall.id].setStart(dx,dy,false,false));
    move(.1,.15);
    for(const [member,atEnd] of group.members) {
      const p=atEnd?copy.walls[member.id].to:copy.walls[member.id].from;
      close(p.x,origin.x+.1,'every attached endpoint moves in X');close(p.y,origin.y+.15,'every attached endpoint moves in Y');
    }
    for(let i=0;i<6;i++) {
      const delta=gridDragDelta(grid,end?chosen.to:chosen.from,.04,.03,.25,`${wall.id}:${end}`);
      if(delta.x || delta.y)move(delta.x,delta.y);
    }
    validateVolumes(copy);
    const actual=geometry(copy);
    if(!expected)expected=actual;
    else for(let i=0;i<actual.length;i++)if(actual[i])for(let j=0;j<actual[i].length;j++)
      close(actual[i][j],expected[i][j],`wall ${wall.id}/${end} produces the same geometry for wall ${i}`);
    for(const [member] of group.members)if(member.peelMate) {
      assert.equal(copy.walls[member.id].into,null,'moving the junction does not rejoin peeled faces');
      assert.notEqual(copy.walls[member.id].line,copy.walls[member.peelMate.id].line);
    }
  }
}
try {
  for(let side=0;side<4;side++)for(const tilted of [false,true])for(const secondHalf of [false,true]) {
    const world=new World();world.createSquareSector(0,0);const base=world.walls[side];base.addConnectedSector(4);
    if(tilted)editInteriorWall(world,{wid:base.id,lineId:base.line.id,tilt:3,pivotZ:1.5});
    const cut=new Vector().add(base.from,base.to).scale(.5),second=base.splitAt(cut),peeled=secondHalf?second:base;
    peeled.peel();
    const pinnedEnd=peeled.peelEndpointPinned(true),anchor=new Vector().set(pinnedEnd?peeled.to:peeled.from);
    editPlanarGeometry(world,w=>w.walls[peeled.id].move(.2,.15,false));
    assert.ok((pinnedEnd?peeled.to:peeled.from).equals(anchor),'origin drag still leaves the pinned end attached');
    const group=junctions(world).find(g=>g.members.some(([w,end])=>w===peeled && end===pinnedEnd));
    assert.equal(group.lines.length,3);exercise(world,group);
  }
  const four=new World();for(const p of [[0,0],[10,0],[0,10],[10,10]])four.createSquareSector(...p);
  for(const [a,b] of [[3,4],[1,10],[5,14],[11,12]])four.walls[a].weld(four.walls[b]);
  four.walls[3].peel();exercise(four,junctions(four).find(g=>g.members.some(([w,e])=>w.id===3 && e)));
  const separate=new World();separate.createSquareSector(0,0);const side=separate.walls[3];side.addConnectedSector(3);const mate=side.into;side.peel();
  const oldMate={...mate.to};side.setEnd(.2,.15,false,false);
  assert.deepEqual({...mate.to},oldMate,'coincident but disconnected points remain independent');
  if(process.argv[2]) {
    const snapshots=JSON.parse(fs.readFileSync(process.argv[2]));let count=0;
    for(const entry of snapshots.worlds) {
      const world=decodeWorld(entry.data);
      for(const group of junctions(world))if(group.lines.length>=3 && group.members.some(([w,e])=>w.peelEndpointPinned(e))){exercise(world,group);count++;}
    }
    assert.ok(count,'captured-world regression must contain the reported junction');
    log(`Captured-world regression passed at ${count} pinned junction(s).`);
  }
  log('Endpoint junctions passed: all handles/sides, three- and four-way junctions, grid lock, tilt, peel constraints and disconnected coincident points.');
}finally{console.log=log;}
