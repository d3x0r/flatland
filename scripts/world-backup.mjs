// Capture live editor worlds before maintenance; restore only while Flatland is stopped.
import fs from 'node:fs/promises';
import {JSOX} from '../node_modules/jsox/lib/jsox.mjs';
import {encodeWorld,decodeWorld,readWorldData} from '../server/world-codec.mjs';
const [mode,path] = process.argv.slice(2);
if(!path || !['capture','restore','verify'].includes(mode)) throw new Error('Usage: world-backup.mjs capture|restore|verify snapshot.json');
const log=console.log; console.log=()=>{};
function request(message,op) {
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket('ws://localhost:8191/','Flatland');
    const timer=setTimeout(()=>{ws.close();reject(new Error('World snapshot timed out'));},10000);
    const parser=JSOX.begin(msg=>{if(msg.op===op){clearTimeout(timer);ws.close();resolve(msg);}});
    ws.onopen=()=>ws.send(JSOX.stringify(message));
    ws.onmessage=event=>{try{parser.write(event.data);}catch(error){clearTimeout(timer);ws.close();reject(error);}};
    ws.onerror=()=>{clearTimeout(timer);reject(new Error('World snapshot connection failed'));};
  });
}
if(mode==='capture') {
  const list=await request({op:'worlds',key:''},'worlds');
  const worlds=[];
  for(const entry of list.worlds) {
    const {world}=await request({op:'world',world:{name:entry.name}},'world');
    world.restoreSectorOwners();
    const data=encodeWorld(world);
    decodeWorld(data).sectors.forEach(s=>s?.checkWalls());
    worlds.push({name:entry.name,data});
  }
  await fs.writeFile(path,JSON.stringify({captured:new Date().toISOString(),worlds}));
  log(`Captured ${worlds.length} worlds to ${path}`);
} else {
  const {ObjectStorage}=await import('sack.vfs/object-storage');
  const store=new ObjectStorage('store.os');
  const root=await store.getRoot();
  const {worlds}=JSON.parse(await fs.readFile(path,'utf8'));
  for(const world of worlds) {
    if(!await root.has(world.name)) throw new Error('World no longer exists: '+world.name);
    const file=await root.open(world.name);
    if(mode==='restore') await file.write(world.data);
    else {
      const data=await readWorldData(file);
      const loaded=decodeWorld(data);
      if(encodeWorld(loaded)!==encodeWorld(decodeWorld(world.data))) throw new Error('Stored snapshot differs: '+world.name);
      loaded.sectors.forEach(s=>s?.checkWalls());
    }
  }
  log(`${mode}: ${worlds.length} worlds`);
}
