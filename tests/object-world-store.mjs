import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const [phase,path]=process.argv.slice(2);
if(!phase) {
  const dir=await mkdtemp(join(tmpdir(),'flatland-objects-'));
  for(const phase of ['write','reload','verify']) {
    const result=spawnSync(process.execPath,['--import','sack.vfs/import',fileURLToPath(import.meta.url),phase,join(dir,'objects.os')],{encoding:'utf8',timeout:20000});
    assert.equal(result.status,0,result.stderr || result.stdout || String(result.error));
  }
  console.log('Object storage: independent writes, native references, restart, topology, pool reuse, and deletion passed. '+dir);
} else {
  console.log=()=>{};
  const {ObjectStorage}=await import('sack.vfs/object-storage');
  const {ObjectWorldStore,describeWorld}=await import('../server/object-world-store.mjs');
  const {World,Vector}=await import('../flatland_client/flatland.classes.mjs');
  const {encodeWorld,decodeWorld}=await import('../server/world-codec.mjs');
  const {editInteriorWall}=await import('../server/interior-edits.mjs');
  const {validateVolumes}=await import('../flatland_client/wall-planes.mjs');
  const storage=new ObjectStorage(path), db=new ObjectWorldStore(storage);
  const puts=[]; const put=storage.put.bind(storage); let failKind=null;
  storage.put=async(object,options)=>{
    if(object.kind===failKind) {failKind=null;throw new Error('simulated write failure');}
    const id=await put(object,options);puts.push({id,kind:object.kind});return id;
  };
  if(phase==='write') {
    const world=new World();world.createSquareSector(0,0);
    world.walls[0].addConnectedSector(3);
    world.walls[0].splitAt(new Vector(-5,0));
    world.setSectorHeights(0,-1,4);world.setSectorHeights(1,.5,2.5);
    editInteriorWall(world,{wid:0,lineId:world.walls[0].line.id,tilt:5,pivotZ:1.5});
    world.textures[0].color={r:10,g:20,b:30,a:255};
    await db.saveWorld('joined','Joined',world);
    assert.deepEqual(describeWorld(await db.loadWorld('joined')),describeWorld(world));
    db.trackWorld('joined',world);
    puts.length=0;
    assert.deepEqual(await db.saveWorld('joined','Joined',world),{created:0,updated:0,manifest:false,catalog:false});
    assert.equal(puts.length,0,'an idle repeat does not rewrite anything');
    const isolated=new World(),line=isolated.getLine();
    line.r.n.y=1;line.from=-5;line.to=5;
    await db.saveWorld('line','Line',isolated);
    const root=(await db.listWorlds()).find(w=>w.key==='line');
    const manifest=await storage.get(root.object);
    const lineID=storage.stored.get(manifest.lines[0]);
    puts.length=0;line.r.o.x=2;failKind='lines';
    await assert.rejects(db.saveWorld('line','Line',isolated),/simulated write failure/);
    assert.deepEqual(await db.saveWorld('line','Line',isolated),{created:0,updated:1,manifest:false,catalog:false});
    assert.deepEqual(puts,[{id:lineID,kind:'lines'}],'one line edit writes exactly its own object');
    await db.saveWorld('empty','Empty',new World());
    const topology=new World();topology.createSquareSector(0,0);
    topology.textures[0].color=null;
    topology.walls[0].addConnectedSector(2);
    await db.saveWorld('topology','Topology',topology);
    topology.walls[0].peel();topology.deleteSector(1);
    await db.saveWorld('topology','Topology',topology);
    await writeFile(path+'.json',JSON.stringify({lineID,topology:describeWorld(topology)}));
    const partial=new World();partial.createSquareSector(0,0);
    await db.saveWorld('partial','Interrupted',partial);
    partial.walls[0].addConnectedSector(2);
    failKind='world';
    await assert.rejects(db.saveWorld('partial','Interrupted',partial),/simulated write failure/);
    await writeFile(path+'.partial',encodeWorld(partial));
  } else if(phase==='reload') {
    const primary=decodeWorld(await readFile(path+'.partial','utf8'));
    await assert.rejects(db.loadWorld('partial'),/Reference outside world/);
    db.trackWorld('partial',primary);
    await db.saveWorld('partial','Interrupted',primary);
    assert.deepEqual(describeWorld(await db.loadWorld('partial')),describeWorld(primary));
    const world=await db.loadWorld('joined');
    assert.equal(world.sectors.length,2);
    assert.equal(world.sectors[0].floorHeight,-1);assert.equal(world.sectors[1].ceilingHeight,2.5);
    world.sectors.forEach(s=>s.checkWalls());
    const wall=world.walls[0];assert.equal(wall.into.into,wall);assert.equal(wall.into.line,wall.line);
    assert.ok(Math.abs(wall.line.planeTilt-Math.tan(Math.PI/36))<1e-8);validateVolumes(world);
    assert.deepEqual(world.textures[0].color,{r:10,g:20,b:30,a:255});
    puts.length=0;await db.saveWorld('joined','Joined',world);
    assert.equal(puts.length,0,'reload retains IDs and unchanged fingerprints');
    wall.setEnd(.2,.1,false,false);await db.saveWorld('joined','Joined',world);
    assert.ok(puts.length>0);world.sectors.forEach(s=>s.checkWalls());
    const isolated=await db.loadWorld('line');
    assert.equal(isolated.lines[0].r.o.x,2);
    const {lineID}=JSON.parse(await readFile(path+'.json','utf8'));
    const old=isolated.lines[0];isolated.lineSet.drop(old);
    const replacement=isolated.getLine();replacement.r.n.x=1;replacement.from=0;replacement.to=3;
    assert.equal(replacement.id,old.id);
    await db.saveWorld('line','Line',isolated);
    const manifest=await storage.get((await db.listWorlds()).find(w=>w.key==='line').object);
    assert.notEqual(storage.stored.get(manifest.lines[0]),lineID,'reused pool slot gets a new persistent identity');
    assert.equal((await storage.get(lineID)).r.o.x,2,'old external references keep their object');
    await db.deleteWorld('empty');
  } else {
    assert.equal(await db.loadWorld('empty'),null);
    const world=await db.loadWorld('joined');world.sectors.forEach(s=>s.checkWalls());
    assert.equal(world.walls[0].into.line,world.walls[0].line);
    const isolated=await db.loadWorld('line');assert.equal(isolated.lines[0].to,3);
    const {lineID}=JSON.parse(await readFile(path+'.json','utf8'));
    assert.equal((await storage.get(lineID)).r.o.x,2);
    const {topology}=JSON.parse(await readFile(path+'.json','utf8'));
    assert.deepEqual(describeWorld(await db.loadWorld('topology')),topology);
    const primary=decodeWorld(await readFile(path+'.partial','utf8'));
    assert.deepEqual(describeWorld(await db.loadWorld('partial')),describeWorld(primary));
  }
}
