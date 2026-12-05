import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const [mode,path]=process.argv.slice(2);
if(!mode) {
  const dir=await mkdtemp(join(tmpdir(),'flatland-save-test-'));
  for(const phase of ['write','read']) {
    const result=spawnSync(process.execPath,['--import','sack.vfs/import',fileURLToPath(import.meta.url),phase,join(dir,'test.os')],{encoding:'utf8',timeout:20000});
    assert.equal(result.status,0,result.stderr || result.stdout);
  }
  console.log('Native idle save survived a fresh process; empty worlds also persisted. Test store: '+dir);
} else {
  console.log=()=>{};
  const {sack}=await import('sack.vfs');
  const {ObjectStorage}=await import('sack.vfs/object-storage');
  const {World,Vector,classes}=await import('../flatland_client/flatland.classes.mjs');
  const {idleSave}=await import('../server/idle-save.mjs');
  const {encodeWorld,decodeWorld,readWorldData}=await import('../server/world-codec.mjs');
  const {editInteriorWall}=await import('../server/interior-edits.mjs');
  const {validateVolumes}=await import('../flatland_client/wall-planes.mjs');
  const JSOX=sack.JSOX; classes.setEncoders(JSOX); classes.setDecoders(JSOX);
  const store=new ObjectStorage(path), root=await store.getRoot();
  if(mode==='write') {
    const file=await root.create('edited'), empty=await root.create('empty');
    const world=new World(); world.createSquareSector(0,0);
    await file.write(encodeWorld(world));
    let done;
    const written=new Promise(resolve=>done=resolve);
    const saver=idleSave(async()=>{await file.write(encodeWorld(world));done();},{delay:20});
    world.on('update',()=>saver.changed());
    world.walls[0].move(.25,.25,false);world.on('update');
    await written;
    const joined=await root.create('joined');
    const complex=new World(); complex.createSquareSector(0,0);
    complex.walls[0].addConnectedSector(3);
    complex.walls[0].splitAt(new Vector(-5,0));
    complex.setSectorHeights(0,-2,6);
    editInteriorWall(complex,{wid:0,lineId:complex.walls[0].line.id,tilt:5,pivotZ:1.5});
    await joined.write(encodeWorld(complex));
    await empty.write(encodeWorld(new World()));
    // The directory layer stores newly allocated file IDs on its own idle timer.
    await new Promise(resolve=>setTimeout(resolve,250));
  } else {
    const data=await readWorldData(await root.open('edited'));
    const world=decodeWorld(data);
    assert.equal(world.walls[0].line.r.o.x,-4.75);
    assert.equal(world.walls[0].line.r.o.y,.25);
    world.sectors.forEach(s=>s.checkWalls());
    const emptyData=await readWorldData(await root.open('empty'));
    const empty=decodeWorld(emptyData);
    assert.equal(empty.sectors.length,0);
    const joined=decodeWorld(await readWorldData(await root.open('joined')));
    assert.equal(joined.sectors.length,2);
    assert.equal(joined.sectors[0].floorHeight,-2);assert.equal(joined.sectors[0].ceilingHeight,6);
    joined.sectors.forEach(s=>s.checkWalls());
    const wall=joined.walls[0];
    assert.equal(wall.into.into,wall);
    assert.equal(wall.into.line,wall.line);
    assert.ok(Math.abs(wall.line.planeTilt-Math.tan(Math.PI/36))<1e-8);validateVolumes(joined);
    wall.setEnd(.2,.1,false,false);
    joined.sectors.forEach(s=>s.checkWalls());
  }
}
