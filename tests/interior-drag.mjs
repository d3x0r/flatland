import assert from 'node:assert/strict';
import {World} from '../flatland_client/flatland.classes.mjs';
import {buildPortalScene,pickInteriorWall} from '../flatland_client/portal3d.mjs';
import {wallPlane,validateVolumes} from '../flatland_client/wall-planes.mjs';
import {WallDrag} from '../flatland_client/wall-drag.mjs';
import {PortalViewer} from '../flatland_client/portal-view.mjs';
import {editInteriorWall} from '../server/interior-edits.mjs';
import {editInteriorHandle} from '../server/interior-edits.mjs';
import {interiorHandles} from '../flatland_client/interior-handles.mjs';
const log=console.log;console.log=()=>{};
const frames=new Map();let frameId=0;
const previous={document:globalThis.document,window:globalThis.window,requestAnimationFrame:globalThis.requestAnimationFrame,cancelAnimationFrame:globalThis.cancelAnimationFrame};
class Element {
  style={cssText:''};dataset={};children=[];value='';handlers={};width=640;height=400;
  constructor(tag){this.tag=tag;}
  setAttribute(){} append(...children){this.children.push(...children);if(this.tag==='select' && this.value==='')this.value=children[0]?.value ?? '';}
  replaceChildren(){this.children=[];this.value='';}
  addEventListener(name,fn){this.handlers[name]=fn;} removeEventListener(name){delete this.handlers[name];}
  getContext(){return new Proxy({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})},{get:(o,k)=>o[k] || (()=>{})});}
  getBoundingClientRect(){return {left:0,top:0,width:640,height:400};}
  focus(){document.activeElement=this;}setPointerCapture(){}
}
globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>text};
globalThis.window=new Element('window');
globalThis.requestAnimationFrame=fn=>{frames.set(++frameId,fn);return frameId;};
globalThis.cancelAnimationFrame=id=>frames.delete(id);
const event=(x,y,extra={})=>({button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){},stopPropagation(){},...extra});
try {
  const world=new World();world.createSquareSector(0,0);world.walls[3].addConnectedSector(5);
  const camera={x:0,y:0,z:1.5,sectorId:0},scene=buildPortalScene(world),lineId=world.walls[3].line.id;
  const hit=pickInteriorWall(scene,camera,320,170,640,400,{selectedLineId:lineId});
  assert.equal(hit.wall.id,3,'selected open portals can be grabbed without Alt');
  const drag=new WallDrag(hit,camera,{x:320,y:170},true);
  drag.move({x:320,y:168});assert.equal(drag.take(),null,'click jitter does not edit');
  drag.move({x:360,y:130});let command=drag.take();
  assert.equal(command.rotate,6);assert.equal(command.tilt,undefined);
  editInteriorWall(world,command);validateVolumes(world);
  const plane=wallPlane(world.walls[3].line);
  assert.ok(Math.abs(plane.n.x*hit.x+plane.n.y*hit.y-plane.c-plane.k*hit.z)<1e-7,'grabbed world point remains on the rotated plane');
  assert.equal(plane.k,0,'horizontal rotation does not introduce lean');
  assert.equal(drag.take(),null,'a redraw does not resend movement');
  drag.move({x:340,y:150});command=drag.take();assert.equal(command.rotate,-3,'reversal is incremental');
  assert.equal(command.pivotX,hit.x);assert.equal(command.pivotY,hit.y);
  drag.move({x:340,y:120});assert.equal(drag.take(),null,'vertical motion alone does not rotate');
  const opposite=new WallDrag(hit,{x:8,y:0,z:1.5,sectorId:1},{x:320,y:170});
  opposite.move({x:320,y:120});assert.ok(opposite.take().push>0,'away follows the side from which the wall is grabbed');
  const enormous=new WallDrag(hit,camera,{x:0,y:0},true);enormous.move({x:1000,y:0});
  let total=0;while((command=enormous.take())){assert.ok(Math.abs(command.rotate)<=30);total+=command.rotate;}
  assert.equal(total,150,'large motion is preserved in bounded requests');

  const sent=[];
  const viewer=new PortalViewer({popups:{create:class{divContent=new Element('div');show(){}remove(){}}},
    parent:new Element('div'),getWorld:()=>world,send:msg=>sent.push(msg)});
  viewer.placing=false;viewer.camera=camera;viewer.selected={wid:3,lineId,pivotZ:1.5};viewer.selectedInfo();
  viewer.canvas.onpointerdown(event(320,170,{shiftKey:true}));
  assert.equal(viewer.drag.wall.rotate,true);
  viewer.canvas.onpointermove(event(350,140));
  assert.equal(sent.length,0,'pointer moves are batched until a frame or release');
  viewer.updateWorld();assert.equal(viewer.drag.wall.rotate,true,'redraw retains rotation mode');
  viewer.canvas.onpointerup(event(360,130));
  assert.equal(sent.length,1);assert.equal(sent[0].rotate,6,'release includes the final pointer position');
  assert.equal(viewer.drag,null);assert.equal(frames.size,0,'release cancels queued flushes');
  assert.equal(viewer.yaw,0,'wall dragging cannot turn the camera');
  const count=sent.length;
  viewer.canvas.onpointerdown(event(320,170));viewer.canvas.onpointermove(event(320,140));viewer.canvas.onpointercancel();
  assert.equal(sent.length,count);assert.equal(frames.size,0,'capture cancellation drops unsent movement');
  viewer.canvas.onpointerdown(event(320,170));viewer.canvas.onpointermove(event(320,150));
  for(const [id,fn] of [...frames]){frames.delete(id);fn();}
  assert.ok(sent.at(-1).push<0,'ordinary dragging pushes away');assert.equal(sent.at(-1).tilt,0);
  viewer.updateWorld();assert.ok(viewer.drag.wall,'server redraws retain the gesture and its pivot');
  viewer.canvas.onpointerup(event(320,150));
  viewer.canvas.onpointerdown(event(320,170,{button:2}));viewer.canvas.onpointermove(event(350,170));
  assert.ok(viewer.yaw>0,'right-drag looks even when a wall is selected');viewer.canvas.onpointerup(event(350,170,{button:2}));
  viewer.canvas.onkeydown({key:'Shift',preventDefault(){}});assert.equal(frames.size,0,'Shift alone does not start an animation loop');
  viewer.camera={x:-4,y:0,z:1.5,sectorId:0};viewer.yaw=0;
  let handles=interiorHandles(viewer.scene,viewer.camera,viewer.selected);
  const corner=handles.points.find(p=>p.level==='ceiling');assert.ok(corner);
  viewer.canvas.onpointerdown(event(corner.screen.x,corner.screen.y));
  assert.equal(viewer.drag.wall.handle.kind,'corner');
  viewer.canvas.onpointermove(event(corner.screen.x+10,corner.screen.y));
  viewer.canvas.onpointerup(event(corner.screen.x+12,corner.screen.y));
  assert.equal(sent.at(-1).op,'editHandle3D');assert.equal(viewer.yaw,0);
  editInteriorHandle(world,sent.at(-1));viewer.updateWorld();assert.ok(viewer.camera);
  handles=interiorHandles(viewer.scene,viewer.camera,viewer.selected);
  const floor=handles.points.find(p=>p.level==='floor');
  viewer.canvas.onpointerdown(event(floor.screen.x,floor.screen.y,{shiftKey:true}));
  viewer.canvas.onpointerup(event(floor.screen.x,floor.screen.y-10));
  assert.ok(sent.at(-1).dz>0,'Shift on a corner changes its horizontal plane height');
  const oldZ=viewer.camera.z;
  editInteriorHandle(world,sent.at(-1));viewer.updateWorld();
  assert.ok(Math.abs(viewer.camera.z-oldZ-sent.at(-1).dz)<1e-8,'live floor edits carry the camera');
  viewer.followFloor.checked=false;const freeZ=viewer.camera.z;
  world.setSectorHeights(0,world.sectors[0].floorHeight+.1,3);viewer.updateWorld();assert.equal(viewer.camera.z,freeZ);
  viewer.dispose();assert.equal(window.handlers.blur,undefined);
  log('Interior dragging passed: push/rotation, fixed grab point, portal selection, batching, reversal, release, cancel, redraws and camera isolation.');
}finally{console.log=log;Object.assign(globalThis,previous);}
