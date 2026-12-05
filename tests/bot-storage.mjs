import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BotStorage} from '../flatland_client/bot-storage.mjs';
const [phase,path]=process.argv.slice(2);
if(!phase) {
  let revision=0;const requests=[];
  const client=new BotStorage(async m=>{
    if(m.op==='loadBots')return {version:1,revision,bots:[],tags:false};
    requests.push(m);assert.equal(m.revision,revision);return {revision:++revision};
  },'test');
  await client.load();await Promise.all([client.save({bots:[],tags:false}),client.save({bots:[],tags:true})]);
  assert.deepEqual(requests.map(r=>r.revision),[0,1]);
  let calls=0;client.request=async()=>{calls++;throw Object.assign(new Error('conflict'),{code:'BOT_CONFLICT'});};
  await assert.rejects(client.save({bots:[],tags:false}),/conflict/);
  await assert.rejects(client.save({bots:[],tags:false}),/conflict/);assert.equal(calls,1);
  const dir=await mkdtemp(join(tmpdir(),'flatland-bots-'));
  for(const phase of ['write','reload','verify']) {
    const result=spawnSync(process.execPath,['--import','sack.vfs/import',fileURLToPath(import.meta.url),phase,join(dir,'objects.os')],{encoding:'utf8',timeout:20000});
    assert.equal(result.status,0,result.stderr || result.stdout || String(result.error));
  }
  console.log('Bot storage passed: separate native objects, isolated writes, restart, geometry reconciliation, deletion, retries and stale-writer protection. '+dir);
} else {
  console.log=()=>{};
  const {ObjectStorage}=await import('sack.vfs/object-storage');
  const {ObjectWorldStore}=await import('../server/object-world-store.mjs');
  const {World}=await import('../flatland_client/flatland.classes.mjs');
  const storage=new ObjectStorage(path),db=new ObjectWorldStore(storage),puts=[];
  const put=storage.put.bind(storage);let failKind=null;
  storage.put=async(o,options)=>{if(o.kind===failKind){failKind=null;throw new Error('write failed');}const id=await put(o,options);puts.push({kind:o.kind,id});return id;};
  const state={tags:false,bots:[{id:'bot-a',designId:'design-a',pose:{x:0,y:0,yaw:0,sectorId:0},brain:'[]'},{id:'bot-b',designId:'design-b',pose:{x:1,y:1,yaw:1,sectorId:0},brain:'[]'}]};
  if(phase==='write') {
    const world=new World();world.createSquareSector(0,0);await db.saveWorld('test','Test',world);
    assert.deepEqual(await db.loadBots('test'),{version:1,revision:0,tags:false,bots:[],designs:[]});
    assert.equal((await db.saveBots('test',0,state)).revision,1);
    const manifest=await storage.get((await db.listWorlds())[0].object);
    const bot=await manifest.bots[0],brain=await bot.brain;
    const ids={bot:storage.stored.get(bot),brain:storage.stored.get(brain),design:storage.stored.get(await brain.design)};
    assert.ok(ids.bot && ids.brain && ids.bot!==ids.brain);
    puts.length=0;state.bots[0].pose.x=2;await db.saveBots('test',1,state);
    assert.deepEqual(puts.map(p=>p.kind),['bot','world']);assert.equal(puts[0].id,ids.bot);
    puts.length=0;state.bots[0].brain='[{pc:neuron}]';await db.saveBots('test',2,state);
    assert.deepEqual(puts.map(p=>p.kind),['brain-design','world']);assert.equal(puts[0].id,ids.design);
    puts.length=0;await db.saveBots('test',3,state);assert.equal(puts.length,0);
    await assert.rejects(db.saveBots('test',2,{bots:[],tags:false}),/another editor/);
    await assert.rejects(async()=>db.saveBots('test',3,{bots:[state.bots[0],state.bots[0]],tags:false}),/duplicate/);
    state.bots[0].pose.y=2;failKind='bot';await assert.rejects(db.saveBots('test',3,state),/write failed/);
    assert.equal((await db.saveBots('test',3,state)).revision,4);
    state.tags=true;failKind='world';await assert.rejects(db.saveBots('test',4,state),/write failed/);
    assert.equal((await db.saveBots('test',4,state)).revision,5);
    world.lines[0].r.o.x+=.1;await db.saveWorld('test','Test',world);
    assert.equal((await db.loadBots('test')).revision,5);
    state.designs=(await db.loadBots('test')).designs;
    await writeFile(path+'.json',JSON.stringify({ids,state}));
    await db.saveWorld('shared','Shared',world);
    const shared={tags:false,bots:[...state.bots,{...state.bots[0],id:'bot-c'}].map(b=>({...b,designId:'common',brain:'[]'}))};
    await db.saveBots('shared',0,shared);
    const sm=await storage.get((await db.listWorlds()).find(w=>w.key==='shared').object);
    const brains=await Promise.all(sm.bots.map(async b=>(await b).brain));
    assert.notEqual(brains[0],brains[1]);assert.notEqual(brains[1],brains[2]);
    assert.equal(await brains[0].design,await brains[1].design);
    shared.bots.forEach(b=>b.brain='[{pc:neuron}]');puts.length=0;
    await db.saveBots('shared',1,shared);assert.deepEqual(puts.map(p=>p.kind),['brain-design','world']);
    await assert.rejects(async()=>db.saveBots('shared',2,{...shared,bots:shared.bots.map((b,i)=>i===1?{...b,brain:'[]'}:b)}),/same circuit/);
    shared.bots[1]={...shared.bots[1],designId:'fork',brain:'[]'};puts.length=0;
    await db.saveBots('shared',2,shared);assert.deepEqual(puts.map(p=>p.kind),['brain-design','brain','world']);
    assert.notEqual(await brains[0].design,await brains[1].design);assert.equal(await brains[0].design,await brains[2].design);
    shared.designs=(await db.loadBots('shared')).designs;
    await writeFile(path+'.shared',JSON.stringify(shared));
    await db.saveWorld('named','Named',world);
    const named={tags:false,bots:shared.bots.slice(0,1),designs:[{id:'common',name:'Scout',circuit:shared.bots[0].brain}]};
    await db.saveBots('named',0,named);
    named.designs[0].name='Explorer';puts.length=0;
    await db.saveBots('named',1,named);assert.deepEqual(puts.map(p=>p.kind),['brain-design','world'],'rename leaves bodies and runtime brain records alone');
    await assert.rejects(async()=>db.saveBots('named',2,{...named,designs:[{...named.designs[0],name:'  '}]}),/name/);
    await assert.rejects(async()=>db.saveBots('named',2,{...named,designs:[]}),/match/);
    await db.saveBots('named',2,{bots:[],tags:false,designs:named.designs});
    await db.saveWorld('named','Named',world);
    await db.saveWorld('legacy','Legacy',world);
    const lm=await storage.get((await db.listWorlds()).find(w=>w.key==='legacy').object);
    const oldBrain={kind:'brain',version:1,circuit:'[]'};await storage.put(oldBrain);
    const oldBot={kind:'bot',version:1,id:'old-bot',pose:{x:0,y:0,yaw:0,sectorId:0},brain:oldBrain};await storage.put(oldBot);
    lm.bots=[oldBot];lm.botRevision=1;lm.botTags=false;await storage.put(lm);
  } else if(phase==='reload') {
    const {ids,state}=JSON.parse(await readFile(path+'.json','utf8'));
    // Geometry reconciliation happens before the first bot load in the server.
    const world=await db.loadWorld('test');await db.saveWorld('test','Test',world);
    const loaded=await db.loadBots('test');assert.deepEqual(loaded,{version:1,revision:5,...state});
    const manifest=await storage.get((await db.listWorlds())[0].object),bot=await manifest.bots[0];
    assert.equal(storage.stored.get(bot),ids.bot);assert.equal(storage.stored.get(await bot.brain),ids.brain);
    puts.length=0;await db.saveBots('test',5,state);assert.equal(puts.length,0);
    await db.saveBots('test',5,{bots:[],tags:false});
    assert.equal((await storage.get(ids.bot)).id,'bot-a','removed records keep external identity');
    await db.saveWorld('test','Test',world);
    const shared=JSON.parse(await readFile(path+'.shared','utf8'));
    assert.deepEqual(await db.loadBots('shared'),{version:1,revision:3,...shared});
    const legacy=await db.loadBots('legacy');assert.equal(legacy.bots[0].designId,'legacy:old-bot');
    await db.saveBots('legacy',1,legacy);
    const lm=await storage.get((await db.listWorlds()).find(w=>w.key==='legacy').object);
    assert.equal((await (await lm.bots[0]).brain).version,2);
    assert.equal((await (await (await lm.bots[0]).brain).design).circuit,'[]');
    const named=await db.loadBots('named');assert.equal(named.bots.length,0);assert.equal(named.designs[0].name,'Explorer');
    const design=named.designs[0];named.bots=[{id:'reused',pose:{x:0,y:0,yaw:0,sectorId:0},designId:design.id,brain:design.circuit}];puts.length=0;
    await db.saveBots('named',named.revision,named);assert.deepEqual(puts.map(p=>p.kind),['brain','bot','world'],'reuse does not copy the saved design');
  } else {
    const {state}=JSON.parse(await readFile(path+'.json','utf8'));
    assert.deepEqual(await db.loadBots('test'),{version:1,revision:6,bots:[],tags:false,designs:state.designs});
    await db.deleteWorld('test');await assert.rejects(db.loadBots('test'),/not stored/);
    assert.equal((await db.loadBots('legacy')).bots[0].brain,'[]');
    const sm=await storage.get((await db.listWorlds()).find(w=>w.key==='shared').object);
    const brains=await Promise.all(sm.bots.map(async b=>(await b).brain));
    assert.equal(await brains[0].design,await brains[2].design);assert.notEqual(await brains[0].design,await brains[1].design);
    const named=await db.loadBots('named');assert.equal(named.designs[0].name,'Explorer');assert.equal(named.bots[0].designId,named.designs[0].id);
  }
}
