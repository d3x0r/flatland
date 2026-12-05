import assert from 'node:assert/strict';
import fs from 'node:fs';
import {decodeWorld} from '../server/world-codec.mjs';
import {buildVisibilityScene,insideSector,computeVisibility,traceVisibilityRay,moveObserver,VisibilityMemory} from '../flatland_client/visibility.mjs';
import {World} from '../flatland_client/flatland.classes.mjs';
import {VisibilityViewer} from '../flatland_client/visibility-view.mjs';

function fixture(polygons,joins=[]) {
  const world={sectors:[]};let id=0;
  for(const points of polygons) {
    const sector={id:world.sectors.length};
    sector.edges=points.map((a,i)=>({id:id++,sector,from:{x:a[0],y:a[1]},to:{x:points[(i+1)%points.length][0],y:points[(i+1)%points.length][1]},into:null}));
    sector.edges.forEach((edge,i)=>edge.next=()=>sector.edges[(i+1)%points.length]);sector.wall=sector.edges[0];world.sectors.push(sector);
  }
  for(const [a,ai,b,bi] of joins) {const x=world.sectors[a].edges[ai],y=world.sectors[b].edges[bi];x.into=y;y.into=x;}
  return world;
}
const box=(x,y)=>[[x,y],[x+10,y],[x+10,y+10],[x,y+10]];
const area=points=>Math.abs(points.reduce((sum,a,i)=>{const b=points[(i+1)%points.length];return sum+a.x*b.y-b.x*a.y;},0))/2;
function sees(view,id,x,y) {
  return view.cells.some(cell=>{
    if(cell.sectorId!==id) return false;
    let inside=false;
    for(let i=0,j=cell.points.length-1;i<cell.points.length;j=i++) {
      const a=cell.points[i],b=cell.points[j];
      if((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
    }
    return inside;
  });
}
const observer={x:5,y:5,sectorId:0};
{
  const scene=buildVisibilityScene(fixture([box(0,0),box(10,0),box(0,0)],[[0,1,1,3]]));
  const view=computeVisibility(scene,observer);
  assert.deepEqual([...view.sectors].sort(),[0,1],'coincident unjoined room is invisible');
  assert.ok(Math.abs(view.cells.reduce((sum,cell)=>sum+area(cell.points),0)-200)<1e-7);
  assert.equal(traceVisibilityRay(scene,observer,{x:1,y:0}).slices.length,2);
  assert.equal(moveObserver(scene,observer,{x:15,y:5}).sectorId,1);
  const blocked=moveObserver(scene,observer,{x:-5,y:5});assert.ok(blocked.x>0 && blocked.x<1e-5);assert.equal(blocked.sectorId,0);
  assert.equal(insideSector(scene,0,{x:0,y:5}),false);
}
{
  const scene=buildVisibilityScene(fixture([box(0,0),box(10,0),box(10,10)],[[0,1,1,3],[1,2,2,0]]));
  const view=computeVisibility(scene,observer);
  assert.equal(sees(view,2,11,19),false,'corner occludes the far side of the room');
  assert.equal(sees(view,2,19,11),true);
  assert.ok(Math.abs(view.cells.reduce((sum,cell)=>sum+area(cell.points),0)-250)<1e-7);
  assert.equal(traceVisibilityRay(scene,observer,{x:Math.SQRT1_2,y:Math.SQRT1_2},20).point.sectorId,0,'the initial sweep cannot leak through a solid corner');
  const corner=moveObserver(scene,observer,{x:15,y:15});
  assert.equal(corner.sectorId,1,'sliding along the wall can enter its adjoining portal');
  assert.ok(corner.y<10,'sliding does not continue diagonally through the blocked corner into sector 2');
  const next=moveObserver(scene,{x:15,y:5,sectorId:1},{x:15,y:15});assert.equal(next.sectorId,2);
  assert.ok(view.walls.filter(w=>w.sectorId===2).every(w=>w.a.y<=w.a.x+1e-7 && w.b.y<=w.b.x+1e-7),'only visible wall fragments are returned');
}
{
  const scene=buildVisibilityScene(fixture([box(0,0),box(0,0)]));
  const grazing={x:5,y:scene.epsilon*2,sectorId:0};
  const next=moveObserver(scene,grazing,{x:9,y:-scene.epsilon*2});
  assert.ok(insideSector(scene,0,next),'an oblique outside-wall exit stays strictly inside');
  assert.ok(Math.abs(next.x-9)<1e-6 && next.y>scene.epsilon,'observer slides to the perpendicular projection of the drag target');
  assert.deepEqual([...computeVisibility(scene,next).sectors],[0],'disconnected overlap does not supply visibility');
  const back=moveObserver(scene,next,{x:8,y:3});assert.ok(Math.abs(back.y-3)<1e-6,'movement away from the wall still works');
  const corner=moveObserver(scene,observer,{x:20,y:-10});
  assert.ok(insideSector(scene,0,corner));assert.ok(corner.x>9.999 && corner.y<.001,'sliding stops inside the next solid corner');
  const normal=moveObserver(scene,observer,{x:5,y:-10});assert.ok(normal.y>0 && normal.y<.001);assert.equal(normal.x,5);
  let current=observer,seed=94331;
  for(let i=0;i<500;i++) {
    const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
    current=moveObserver(scene,current,{x:random()*40-15,y:random()*40-15});
    assert.ok(insideSector(scene,current.sectorId,current),'repeated wall/corner drags retain a valid observer');
    assert.ok(computeVisibility(scene,current).sectors.size>0,'no drag can leave zero visible sectors');
  }
  const viewer=Object.assign(Object.create(VisibilityViewer.prototype),{scene,observer:{x:10,y:5,sectorId:0},lastValidObserver:observer,
    placing:false,memory:new VisibilityMemory(),draw(){},message(){}});
  viewer.visit({x:6,y:6});assert.equal(viewer.observer.x,6);assert.equal(viewer.observer.y,6);
  assert.ok(viewer.memory.current.sectors.size>0,'a previously stranded observer recovers from its last valid position');
  viewer.observer={x:10,y:5,sectorId:0};viewer.lastValidObserver=null;
  viewer.visit({x:6,y:6});assert.equal(viewer.placing,true,'without a valid prior point, offer placement instead of staying stuck');
}
{
  const scene=buildVisibilityScene(fixture([[[0,0],[10,0],[6,8]]]));
  const start={x:4,y:2,sectorId:0},target={x:10,y:6};
  const next=moveObserver(scene,start,target);
  // Right edge has equation 2*x+y=20; orthogonal projection is (7.6,4.8).
  assert.ok(Math.abs(next.x-7.6)<1e-6 && Math.abs(next.y-4.8)<1e-6);
  assert.ok(insideSector(scene,0,next));assert.ok(computeVisibility(scene,next).sectors.size>0);
}
{
  const scene=buildVisibilityScene(fixture([box(0,0),box(10,0),box(0,10),box(10,10)],[[0,1,1,3],[0,2,2,0],[1,2,3,0],[2,1,3,3]]));
  const view=computeVisibility(scene,observer);
  assert.equal(view.sectors.size,4,'portal cycles terminate and both doors contribute');
  assert.ok(Math.abs(view.cells.reduce((sum,cell)=>sum+area(cell.points),0)-400)<1e-7);
}
{
  const scene=buildVisibilityScene(fixture([[[0,0],[10,0],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10]]]));
  const view=computeVisibility(scene,{x:1,y:8,sectorId:0});
  assert.equal(sees(view,0,9,8),false,'nonconvex sector walls block sight within the same sector');
  assert.equal(sees(view,0,2,7),true);
  assert.equal(computeVisibility(scene,{x:5,y:8,sectorId:0}).cells.length,0,'outside observer produces no visibility');
}
{
  const memory=new VisibilityMemory(6000), a={cells:[{points:[{x:1,y:2}]}]},b={cells:[]};
  memory.observe(a,0);memory.observe(b,1000);
  assert.equal(memory.frames(4000)[0].alpha,.5);
  assert.equal(memory.frames(7000).length,0);assert.equal(memory.current,b);
  memory.clear();assert.equal(memory.current,null);
  for(let t=0;t<6000;t+=5) memory.observe(a,t);
  assert.ok(memory.history.length>=100 && memory.history.length<=180,'fast movement retains the whole fading trail');
  memory.clear();memory.duration=15000;
  for(let t=0;t<14000;t+=5) memory.observe(a,t);
  assert.ok(memory.frames(14000).some(frame=>14000-frame.time>10000),'longer fade settings keep older observations');
}
{
  const log=console.log;console.log=()=>{};
  const world=new World();world.createSquareSector(0,0);world.walls[0].addConnectedSector(3);
  const scene=buildVisibilityScene(world),view=computeVisibility(scene,{x:0,y:0,sectorId:0});
  assert.equal(view.sectors.size,2,'real Flatland wall rings and joined lines work');
  assert.ok(view.cells.every(cell=>cell.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))));
  console.log=log;
}
if(process.argv[2]) {
  const log=console.log;console.log=()=>{};
  try {
    let checked=0,seed=17;
    const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
    for(const entry of JSON.parse(fs.readFileSync(process.argv[2])).worlds) {
      const scene=buildVisibilityScene(decodeWorld(entry.data)),b=scene.bounds;
      for(const sector of scene.sectors.values()) {
        const points=sector.segments.flatMap(e=>[e.a,e.b]),minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x)),minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
        let current=null;
        for(let attempt=0;attempt<10000 && !current;attempt++) {
          const p={x:minX+random()*(maxX-minX),y:minY+random()*(maxY-minY),sectorId:sector.id};
          if(insideSector(scene,sector.id,p))current=p;
        }
        assert.ok(current,'find a valid start in captured sector '+sector.id);
        for(let i=0;i<100;i++) {
          current=moveObserver(scene,current,{x:b.minX+(random()*2-.5)*(b.maxX-b.minX),y:b.minY+(random()*2-.5)*(b.maxY-b.minY)});
          assert.ok(insideSector(scene,current.sectorId,current),'captured-world movement stays inside');
          assert.ok(computeVisibility(scene,current).sectors.size>0,'captured-world movement retains visibility');checked++;
        }
      }
    }
    log(`Captured-world movement passed: ${checked} wall/portal drags.`);
  }finally{console.log=log;}
}
console.log('Visibility passed: wall sliding, grazing exits, recovery, portals, disconnected overlap, occlusion, nonconvex sectors, corners, cycles and fading memory.');
