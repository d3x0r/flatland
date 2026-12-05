// Run against stopped databases (or copies), never open a live native volume
// from a second writer process.
import assert from 'node:assert/strict';
import {ObjectStorage} from 'sack.vfs/object-storage';
import {ObjectWorldStore,describeWorld} from '../server/object-world-store.mjs';
import {readWorldData,decodeWorld} from '../server/world-codec.mjs';
const [snapshotPath='store.os',objectPath='objects.os']=process.argv.slice(2);
const log=console.log;console.log=()=>{};
const snapshots=new ObjectStorage(snapshotPath), root=await snapshots.getRoot();
const objects=new ObjectWorldStore(new ObjectStorage(objectPath));
const catalog=await objects.listWorlds();
for(const file of root.files) {
  const primary=decodeWorld(await readWorldData(file));
  assert.equal(catalog.find(item=>item.key===file.id)?.name,file.name);
  const parallel=await objects.loadWorld(file.id);
  assert.ok(parallel,'No object world for '+file.name);
  assert.deepEqual(describeWorld(parallel),describeWorld(primary),file.name);
  parallel.sectors.forEach(sector=>sector?.checkWalls());
  log(`Matched ${file.name}: ${parallel.lines.filter(Boolean).length} lines, ${parallel.walls.filter(Boolean).length} walls, ${parallel.sectors.filter(Boolean).length} sectors`);
}
assert.equal(catalog.length,root.files.length,'Parallel catalog has stale worlds');
log('Every primary world matches its independently loaded object graph.');
