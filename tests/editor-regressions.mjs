import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { World, Vector, classes } from '../flatland_client/flatland.classes.mjs';
import { JSOX } from '../node_modules/jsox/lib/jsox.mjs';

const originalLog = console.log;
console.log = () => {};
classes.setEncoders(JSOX);
classes.setDecoders(JSOX);
try {
  // Lock Slopes changes intersections, never the supporting rays of neighbours.
  for(const joined of [false,true]) for(let side=0;side<4;side++) {
    const world = new World(); world.createSquareSector(0,0);
    const wall = world.walls[side];
    if(joined) wall.addConnectedSector(3);
    else world.walls[(side+2)%4].setEnd(.3,.2,false,false);
    const rays = world.lines.map(line=>({line,o:new Vector().set(line.r.o),n:new Vector().set(line.r.n)}));
    assert.equal(wall.move(.25,.15,true),true);
    for(const {line,o,n} of rays) {
      assert.ok(line.r.n.equals(n),'every slope remains fixed');
      if(line !== wall.line) assert.ok(line.r.o.equals(o),'adjoining ray origins remain fixed');
      else assert.ok(line.r.o.equals(new Vector(o.x+.25,o.y+.15,o.z)));
    }
    world.sectors.forEach(s=>s.checkWalls());
  }
  {
    const world = new World(); world.createSquareSector(0,0);
    const wall = world.walls[0];
    const slope = new Vector().set(wall.start.line.r.n);
    wall.move(.25,.15,false);
    assert.equal(wall.start.line.r.n.equals(slope),false,'unlocked movement can reshape adjoining slopes');
    world.sectors.forEach(s=>s.checkWalls());
  }
  {
    const world = new World(); world.createSquareSector(0,0);
    const wall = world.walls[0]; wall.splitAt(new Vector(-5,0));
    const before = JSOX.stringify(world);
    assert.equal(wall.move(1,0,true),false,'parallel split neighbour prevents a perpendicular locked move');
    assert.equal(JSOX.stringify(world),before,'rejected moves do not change geometry');
  }
  for (let side = 0; side < 4; side++) {
    const world = new World();
    world.createSquareSector(0, 0);
    // Loaded worlds must restore each wall's owning sector, too.
    const loaded = JSOX.parse(JSOX.stringify(world)).restoreSectorOwners();
    const source = loaded.walls[side];
    assert.equal(source.sector, loaded.sectors[0]);
    const before = [source.from.x, source.from.y, source.to.x, source.to.y];
    const outer = source.addConnectedSector(2);
	const midpoint = new Vector().add(outer.from,outer.to).scale(0.5);
	const across = new Vector().crossproduct(Vector.Z,outer.line.r.n).normalize().scale(0.1);
	assert.equal(outer.sector.findWall(across,midpoint), outer, 'new wall is selectable before moving its sides');
    assert.equal(loaded.sectors.length, 2);
    assert.equal(loaded.walls.length, 8);
    assert.equal(source.into.into, source);
    assert.equal(source.into.line, source.line);
    assert.notEqual(source.into.sector, source.sector);
    assert.equal(source.sector.contains(outer.sector.r.o), false);
    assert.equal(outer.sector.contains(outer.sector.r.o), true);
    const dx = outer.line.r.o.x - source.line.r.o.x;
    const dy = outer.line.r.o.y - source.line.r.o.y;
    outer.move(dx, dy, true);
    assert.deepEqual([source.from.x, source.from.y, source.to.x, source.to.y], before);
    for (const sector of loaded.sectors) sector.checkWalls();
    const copy = JSOX.parse(JSOX.stringify(loaded)).restoreSectorOwners();
    for (const sector of copy.sectors) sector.checkWalls();
    assert.equal(copy.walls[side].into.into, copy.walls[side]);
    assert.equal(copy.walls[side].into.line, copy.walls[side].line);
  }

  for (const extrudeFirst of [false,true]) for (const reverse of [false, true]) {
    const world = new World();
    world.createSquareSector(0,0);
    if(extrudeFirst) world.walls[3].addConnectedSector(2);
    world.createSquareSector(20,0);
    const start = new Vector(extrudeFirst ? 6 : 4,0), end = new Vector(16,0);
    const marked = world.findWallsAlong(reverse ? end : start, reverse ? start : end);
    const expected = extrudeFirst ? [7,8] : [3,4];
    assert.deepEqual(marked.map(w=>w.id), reverse ? expected.reverse() : expected);
    const fixed = [marked[0].from.x,marked[0].from.y,marked[0].to.x,marked[0].to.y];
    marked[0].weld(marked[1]);
    assert.deepEqual([marked[0].from.x,marked[0].from.y,marked[0].to.x,marked[0].to.y],fixed);
    assert.equal(marked[0].into,marked[1]);
    assert.equal(marked[0].line,marked[1].line);
    world.sectors.forEach(s=>s.checkWalls());
    assert.throws(()=>marked[0].weld(marked[1]));
    JSOX.parse(JSOX.stringify(world)).restoreSectorOwners().sectors.forEach(s=>s.checkWalls());
  }

  for (const shared of [false,true]) for (let side=0; side<4; side++) {
    const world = new World(); world.createSquareSector(0,0);
    const wall = world.walls[side];
    if(shared) wall.addConnectedSector(2);
    const a = new Vector().set(wall.from), b = new Vector().set(wall.to);
    const normal = new Vector().set(wall.line.r.n);
    const cut = new Vector().addScaled(a,new Vector().sub(b,a),0.3);
    const second = wall.splitAt(cut);
    assert.ok(wall.line.r.n.equals(normal) && second.line.r.n.equals(normal));
    assert.ok(wall.line.r.o.equals(new Vector().add(a,cut).scale(0.5)));
    assert.ok(second.line.r.o.equals(new Vector().add(cut,b).scale(0.5)));
    assert.ok(wall.to.equals(cut) && second.from.equals(cut));
    assert.equal(wall.end,second); assert.equal(second.start,wall);
    if(shared) { assert.equal(second.into.into,second); assert.equal(second.into.line,second.line); }
    world.sectors.forEach(s=>s.checkWalls());
    assert.throws(()=>wall.splitAt(a));
    wall.setEnd(.2,.1,false,false);
    world.sectors.forEach(s=>s.checkWalls());
    JSOX.parse(JSOX.stringify(world)).restoreSectorOwners().sectors.forEach(s=>s.checkWalls());
  }

  for(let side=0; side<4; side++) {
    const world = new World(); world.createSquareSector(0,0);
    const source = world.walls[side]; source.addConnectedSector(4);
    const mate = source.into;
    source.peel();
    assert.equal(source.into,null); assert.equal(mate.into,null);
    assert.notEqual(source.line,mate.line);
    assert.ok(source.from.equals(mate.from));
    assert.equal(source.peelEndpointPinned(false),false);
    assert.equal(source.peelEndpointPinned(true),false);
    const before = new Vector().set(mate.line.r.o);
    source.move(.2,.3,false);
    assert.ok(before.equals(mate.line.r.o));
    world.sectors.forEach(s=>s.checkWalls());

    const bridgeWorld = new World(); bridgeWorld.createSquareSector(0,0);
    const base = bridgeWorld.walls[side]; base.addConnectedSector(4);
    const oldMate = base.into;
    const outer = base.addConnectedSector(1);
    assert.equal(outer.into,oldMate);
    assert.equal(base.into.sector,outer.sector);
    bridgeWorld.sectors.forEach(s=>s.checkWalls());
    bridgeWorld.deleteSector(outer.sector.id);
    assert.equal(base.into,null); assert.equal(oldMate.into,null);
    bridgeWorld.sectors.forEach(s=>s?.checkWalls());
    JSOX.parse(JSOX.stringify(bridgeWorld)).restoreSectorOwners().sectors.forEach(s=>s?.checkWalls());
    bridgeWorld.createSquareSector(20,20);
    bridgeWorld.sectors.forEach(s=>s?.checkWalls());
  }
  {
    const world = new World();
    for(const p of [[0,0],[10,0],[0,10],[10,10]]) world.createSquareSector(...p);
    for(const [a,b] of [[3,4],[1,10],[5,14],[11,12]]) world.walls[a].weld(world.walls[b]);
    const wall = world.walls[3]; wall.peel();
    assert.equal(wall.peelEndpointPinned(false),false);
    assert.equal(wall.peelEndpointPinned(true),true);
    const pinned = new Vector().set(wall.to);
    wall.move(1,0,false);
    assert.ok(wall.to.equals(pinned));
    world.sectors.forEach(s=>s.checkWalls());
    const restored = JSOX.parse(JSOX.stringify(world)).restoreSectorOwners();
    assert.equal(restored.walls[3].peelEndpointPinned(true),true);
  }

  // Exercise the actual server event queue: creation must serialize only after
  // the connected wall ring is complete, and subsequent movement stays incremental.
  const serverSource = readFileSync(new URL('../server/server.mjs', import.meta.url), 'utf8');
  const packets = [];
  const serverContext = vm.createContext({ JSOX, console: { log() {}, trace() {} } });
  vm.runInContext(serverSource.slice(serverSource.indexOf('function setupWorldEvents('), serverSource.indexOf('const root = await')), serverContext);
  const serverWorld = new World();
  serverWorld.createSquareSector(0, 0);
  serverContext.setupWorldEvents({ send: (_, packet) => packets.push(packet) }, serverWorld);
  const extruded = serverWorld.walls[0].addConnectedSector(2);
  serverWorld.on('update');
  assert.equal(packets.length, 1);
  const messages = [];
  const parser = JSOX.begin(message => messages.push(message));
  parser.write(packets[0]);
  assert.equal(messages[0].op, 'worldUpdate');
  const clientWorld = messages[0].world.restoreSectorOwners();
  const heldOrigin = clientWorld.walls[extruded.id].line.r.o;
  const heldSectorOrigin = clientWorld.sectors[extruded.sector.id].r.o;
  clientWorld.sectors.forEach(sector => sector.checkWalls());
  extruded.move(-1, 0, true);
  serverWorld.on('update');
  assert.equal(packets.length, 2);
  parser.write(packets[1]);
  assert.ok(messages.slice(1).some(message => message.op === 'Line'));
  assert.equal(clientWorld.walls[extruded.id].line.r.o,heldOrigin);
  assert.equal(clientWorld.sectors[extruded.sector.id].r.o,heldSectorOrigin);
  assert.equal(heldOrigin.x,extruded.line.r.o.x);
  clientWorld.sectors.forEach(sector => sector.checkWalls());
  serverWorld.moveSector(extruded.sector.id,.25,.5,false);
  parser.write(packets.at(-1));
  assert.equal(clientWorld.sectors[extruded.sector.id].origin,heldSectorOrigin);
  assert.ok(heldSectorOrigin.equals(extruded.sector.origin));
  const splitPoint = new Vector().add(extruded.from,extruded.to).scale(.5);
  const cross = new Vector().crossproduct(Vector.Z,extruded.line.r.n).normalize();
  extruded.splitAlong(new Vector().addScaled(splitPoint,cross,-1),new Vector().addScaled(splitPoint,cross,1));
  parser.write(packets.at(-1));
  const splitUpdate = messages.at(-1);
  assert.equal(splitUpdate.op,'worldUpdate');
  splitUpdate.world.restoreSectorOwners().sectors.forEach(s=>s.checkWalls());

  class Element {
    style = {}; children = []; handlers = {}; captures = {};
    append(...children) { this.children.push(...children); }
    appendChild(child) { this.append(child); }
    addEventListener(name, fn, capture) { (this.handlers[name] ||= []).push(fn);if(capture)this.captures[name]=true; }
    emit(name, event = {}) { for (const fn of this.handlers[name] || []) fn({ type: name, ...event }); }
    getContext() { return {}; }
    getBoundingClientRect() { return { left: 0, top: 0, width:1024, height:768 }; }
  }
  const document = { body: new Element(), createElement: () => new Element(), createTextNode: t => t };
  const window = new Element();
  const sent = [];
  const l = { scale: 1, ws: { send: message => sent.push(message) } };
  const editorState = { lockCreate: false, lockSlope: false, lockLineOrigin: false, lockDrag: false, commandClick: false };
  const mouse = { pos: {}, rpos: {}, mouseLock: { near: {}, drag: false } };
  const source = readFileSync(new URL('../flatland_client/flatland.js', import.meta.url), 'utf8');
  const pickingWorld = new World(); pickingWorld.createSquareSector(0,0);
  pickingWorld.walls[0].addConnectedSector(2);
  const pickContext = vm.createContext({Vector,l:{world:pickingWorld},REAL_SCALE:x=>x*.1,
    DrawLine(){},tmp:new Vector(),Near:(a,b,d)=>a&&b&&Math.abs(a.x-b.x)<d&&Math.abs(a.y-b.y)<d,
  });
  vm.runInContext(source.slice(source.indexOf('const editorState ='),source.indexOf('function DrawLine('))+
    source.slice(source.indexOf('function releaseHandle()'),source.indexOf('function drawCursor()'))+
    '\nthis.mouse = mouse;',pickContext);
  const picker = pickContext.mouse;
  const preferred = pickingWorld.walls[1];
  picker.CurWall = preferred; picker.CurSector = preferred.sector;
  picker.mouseLock.anchor = new Vector(100,100); // stale origin capture
  const corner = new Vector().set(preferred.from);
  picker.isNear(corner);
  assert.equal(picker.CurWall,preferred,'coincident endpoints prefer the current wall');
  const selectedEnd = picker.mouseLock.to;
  assert.ok(picker.mouseLock.anchor.equals(corner),'every capture replaces the release anchor');
  for(let i=0;i<20;i++) {
    picker.isNear(new Vector(corner.x+(i%2 ? .04 : -.04),corner.y+.03));
    assert.equal(picker.CurWall,preferred);
    assert.equal(picker.mouseLock.to,selectedEnd);
    assert.ok(picker.mouseLock.near);
  }
  // Unrelated hover state must not retarget the captured wall.
  picker.CurWall = pickingWorld.walls[0];
  pickContext.refreshHandle();
  assert.equal(picker.CurWall,preferred);
  picker.isNear(new Vector(100,100));
  assert.equal(picker.mouseLock.near,null,'pointer travel beyond 30 pixels releases a soft lock');
  assert.equal(picker.CurWall,preferred);
  picker.rpos.set(corner);
  pickContext.releaseHandle();
  picker.isNear(corner);
  assert.equal(picker.mouseLock.near,null,'explicit release must not immediately recapture');
  picker.isNear(new Vector(100,100));
  picker.CurWall = picker.CurSector = null;
  picker.isNear(corner);
  assert.equal(picker.mouseLock.near,null,'endpoint ownership comes from the selected wall');
  picker.CurWall = preferred; picker.CurSector = preferred.sector;
  picker.isNear(corner);
  const stableId = picker.mouseLock.wallId;
  const pickDocument = {body:new Element(),createElement:()=>new Element(),createTextNode:t=>t};
  Object.assign(pickContext,{document:pickDocument,window:new Element(),app:{},markingMenu:null,
    popups:{create:class extends Element {divContent=new Element();}},
    botRequest:async()=>({bots:[]}),canvasRedraw(){},REAL_X:x=>x,REAL_Y:y=>y,console});
  pickContext.l.scale=.1; pickContext.l.ws={send(){}};
  vm.runInContext(source.slice(source.indexOf('function setupWorld('),source.indexOf('function dispatchChanges(')),pickContext);
  pickContext.setupWorld(pickingWorld);
  picker.pos.set(corner);
  let crossingLookups=0;
  for(const sector of pickingWorld.sectors) sector.findWall=()=>{crossingLookups++; return null;};
  for(let i=0;i<20;i++) pickContext.l.canvas.emit('mousemove',{
    clientX:corner.x+(i%2 ? .04 : -.04),clientY:corner.y+.03});
  assert.equal(crossingLookups,0,'wall crossing selection is suspended while a handle is captured');
  assert.equal(picker.mouseLock.wallId,stableId);
  assert.equal(picker.CurWall.id,stableId);
  picker.mouseLock.drag=true;
  pickContext.window.emit('mouseup');
  assert.ok(picker.mouseLock.near,'mouse-up ends dragging but keeps the attachment');
  pickDocument.body.emit('keydown',{key:'Control',target:{},preventDefault(){}});
  assert.ok(picker.mouseLock.near,'mode keys must not discard an attachment');
  pickDocument.body.emit('keydown',{key:'Escape',target:{},preventDefault(){}});
  assert.equal(picker.mouseLock.near,null);
  Object.assign(picker.mouseLock,{releasedAt:null,near:preferred.from,anchor:corner,to:'CurEnds[0]',wallId:preferred.id,sectorId:preferred.sector.id});
  pickContext.refreshHandle();
  const geometryBefore=JSOX.stringify(pickingWorld);
  const other=pickingWorld.walls[3];
  pickContext.l.canvas.emit('mousedown',{buttons:1,clientX:other.line.r.o.x,clientY:other.line.r.o.y,preventDefault(){},stopPropagation(){}});
  assert.equal(picker.CurWall,preferred,'clicking does not release the attachment');
  assert.equal(picker.mouseLock.drag,true,'a click starts dragging the existing handle');
  assert.equal(JSOX.stringify(pickingWorld),geometryBefore,'press alone does not move geometry');
  pickContext.window.emit('mouseup');
  for(const type of ['CurOrigin','CurEnds[0]','CurEnds[1]','CurSlope','CurSecOrigin']) {
    Object.assign(picker.mouseLock,{releasedAt:null,anchor:corner,drag:true,near:preferred.from,to:type,wallId:preferred.id,sectorId:preferred.sector.id});
    pickContext.refreshHandle();
    const captured = picker.mouseLock.near;
    picker.isNear(new Vector(1000,1000));
    assert.equal(picker.mouseLock.near,captured,`${type} stays attached just like the sector origin`);
    assert.equal(picker.mouseLock.to,type);
    picker.mouseLock.drag=false;
    picker.isNear(new Vector(corner.x+2.9,corner.y));
    assert.ok(picker.mouseLock.near,`${type} tolerates travel inside the release radius`);
    picker.isNear(new Vector(corner.x+3.1,corner.y));
    assert.equal(picker.mouseLock.near,null,`${type} releases outside the radius`);
  }
  const menus = [];
  const context = vm.createContext({ document, window, l, editorState, mouse, Vector, console, markingMenu:null, setTimeout:fn=>fn(),botRequest:async()=>({bots:[]}),
    app: {}, popups: { create: class extends Element { divContent = new Element(); } },
    setupMenu: mark => ({show: (...position) => menus.push({mark,position})}), canvasRedraw() {}, REAL_X: x => x, REAL_Y: y => y, REAL_SCALE:x=>x, DISPLAY_X:x=>x, DISPLAY_Y:y=>y, Near:(a,b,d)=>Math.abs(a.x-b.x)<d && Math.abs(a.y-b.y)<d });
  vm.runInContext(source.slice(source.indexOf('function setupWorld('), source.indexOf('function dispatchChanges(')), context);
  const editor = context.setupWorld({ restoreSectorOwners() { return this; } });
  const toggles = editor.children.at(-1);
  const inputs = toggles.children.map(label => label.children[0]);
  assert.equal(document.body.captures.keydown,true,'modifier tracking precedes viewer bubbling handlers');
  assert.equal(document.body.captures.keyup,true);
  const key = (type, key, repeat = false) => document.body.emit(type, { key, code: key, repeat, target: {}, preventDefault() {} });
  key('keydown', 'Shift');
  assert.equal(editorState.lockCreate, true);
  assert.equal(inputs[2].checked, true);
  key('keyup', 'Shift');
  assert.equal(inputs[2].checked, false);
  document.body.emit('keydown',{key:'Shift',target:{closest:()=>true},composedPath:()=>[{dataset:{interiorEditor:'true'}}]});
  assert.equal(inputs[2].checked,true,'Shift is tracked even inside a viewer number input');
  document.body.emit('keyup',{key:'Shift',target:{closest:()=>true},composedPath:()=>[{dataset:{interiorEditor:'true'}}]});
  assert.equal(inputs[2].checked,false);
  inputs[2].checked = true; inputs[2].emit('change');
  key('keydown', 'a'); key('keyup', 'a');
  assert.equal(editorState.lockCreate, true);
  key('keydown', 'Control'); assert.equal(inputs[1].checked, true);
  key('keyup', 'Control'); assert.equal(inputs[1].checked, false);
  key('keydown', 'Tab'); key('keydown', 'Tab', true);
  assert.equal(editorState.lockDrag, true);
  mouse.mouseLock.near = {};
  l.canvas.emit('mousedown', { buttons: 1, clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} });
  assert.equal(mouse.drag, true);
  assert.equal(mouse.mouseLock.drag, false);
  window.emit('mouseup');
  assert.equal(mouse.drag, false);
  key('keydown', 'Tab');
  l.canvas.emit('mousedown', { buttons: 1, clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} });
  // Mode changes clear the old hotspot; reacquire it before dragging.
  mouse.mouseLock.near = {};
  l.canvas.emit('mousedown', { buttons: 1, clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} });
  assert.equal(mouse.mouseLock.drag, true);
  window.emit('mouseup');
  assert.equal(sent.at(-1), '{op:endDrag}');
  window.emit('blur');
  assert.equal(inputs[2].checked, false);

  const markingWorld = new World();
  markingWorld.createSquareSector(0,0); markingWorld.createSquareSector(20,0);
  l.world = markingWorld;
  l.canvas.emit('mousedown', {buttons:2,clientX:4,clientY:0,preventDefault(){},stopPropagation(){}});
  assert.equal(menus.length,0,'right press must not open a menu');
  l.canvas.emit('mousemove', {clientX:16,clientY:0});
  assert.deepEqual(mouse.mark.walls.map(w=>w.id),[3,4]);
  assert.equal(mouse.pos.x,16);
  window.emit('mouseup', {clientX:16,clientY:0});
  assert.equal(menus.length,1);
  assert.equal(mouse.mark.active,false);

  class Image { complete = true; }
  const draws = [];
  context.HTMLImageElement = Image;
  l.cursor = new Image(); l.cursorSpot = {x:5,y:5};
  l.worldCtx = {drawImage: (...args)=>draws.push(args)};
  mouse.mark = null;
  mouse.pos = {x:50,y:70}; mouse.CurWall = markingWorld.walls[0]; mouse.mouseLock.to = 'CurOrigin'; mouse.mouseLock.near = mouse.CurWall.line.r.o; mouse.CurWall.line.r.o.set(new Vector(900,900));
  vm.runInContext(source.slice(source.indexOf('function refreshHandle()'), source.indexOf('function setupMenu(')),context);
  context.drawCursor();
  assert.deepEqual(draws[0].slice(1),[895,895], 'editor cursor remains attached to remotely moved handle');

  let createdMenus = 0;
  const menu = {items:[],hide(){},reset(){this.items=[];},addItem(label,callback){this.items.push({label,callback});}};
  const menuContext = vm.createContext({popups:{createMenu(){createdMenus++; return menu;}}, l,mouse,JSOX,canvasRedraw(){}});
  vm.runInContext(source.slice(source.indexOf('let markingMenu ='),source.indexOf('function setupWorld(')),menuContext);
  const mark = {walls:[markingWorld.walls[0]],start:new Vector(-6,1),end:new Vector(-4,1)};
  menuContext.setupMenu(mark); menuContext.setupMenu(mark);
  assert.equal(createdMenus,1);
  assert.equal(menu.items.length,2);
  assert.equal(menu.items[0].label,'Break Wall');
  menu.items[0].callback();
  assert.equal(JSOX.parse(sent.at(-1)).op,'splitWall');
  mark.walls[0].into = {};
  menuContext.setupMenu(mark);
  const peel = menu.items.find(item=>item.label === 'Peel Walls');
  assert.ok(peel); peel.callback();
  assert.equal(JSOX.parse(sent.at(-1)).op,'peelWall');
  menuContext.setupMenu({walls:[],sector:{id:12}});
  assert.equal(menu.items[0].label,'Delete Sector');
  menu.items[0].callback();
  assert.equal(JSOX.parse(sent.at(-1)).op,'deleteSector');
} finally {
  console.log = originalLog;
}
console.log('Editor regressions passed: live origins, reusable menu, splitting, controls, marking, extrusion, merging, broadcasts, and serialization.');
