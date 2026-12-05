import assert from 'node:assert/strict';
import {BotDesigns} from '../flatland_client/bot-designs.mjs';
import {BotBody} from '../flatland_client/bot-world.mjs';
import {External,Exporter} from '../node_modules/@d3x0r/brainboard/body/brain/neuron.mjs';
const a=new BotBody(1,{x:0,y:0,yaw:0,sectorId:0}),b=new BotBody(2,{x:2,y:0,yaw:0,sectorId:0});
a.designId='shared';a.ready=true;
const applied=[],bots=[a,b],designs=new BotDesigns(()=>bots,(bot,circuit)=>applied.push({bot,circuit}),()=> 'private');
designs.ready(a,'[{pc:neuron,p:{t:.3,a:1}}]');designs.copy(a,b);
designs.rename('shared','Scout');assert.equal(designs.name(b.designId),'Scout');assert.equal(applied.length,0,'rename does not rebuild brains');
assert.throws(()=>designs.rename('shared','  '),/name/);
assert.equal(a.designId,b.designId);assert.notEqual(a.brain,b.brain);assert.notEqual(a.stem,b.stem);
for(const bot of bots){const input=new External(bot.brain,()=>bot.inputs['Lidar 0°']),output=new Exporter(bot.brain,v=>bot.outputs.Forward=v);output.attach(input);bot.ready=true;}
a.inputs['Lidar 0°']=.2;b.inputs['Lidar 0°']=.8;a.think();b.think();
assert.equal(a.outputs.Forward,.2);assert.equal(b.outputs.Forward,.8);a.think();assert.notEqual(a.brain.cycle,b.brain.cycle);
assert.equal(designs.edit(a,'[{p:{a:1,t:.3},pc:neuron}]',true),false,'reserialization does not detach a bot');
designs.edit(a,'[{pc:neuron,p:{t:.5,a:1}}]');assert.equal(applied.length,1);assert.equal(applied[0].bot,b);assert.equal(a.savedBoard,b.savedBoard);
designs.edit(b,'[{pc:neuron,p:{t:.7,a:1}}]',true);assert.equal(b.designId,'private');assert.equal(a.designId,'shared');assert.equal(applied.length,1);
assert.equal(designs.name('private'),'Scout (copy)');
designs.edit(a,'[]');assert.notEqual(a.savedBoard,b.savedBoard);assert.equal(applied.length,1,'private bot no longer receives shared changes');
// A board can normalize the loaded representation. That alone must neither
// trigger repeated reloads nor fork a private design on a selection click.
designs.ready(b,'[{pc:neuron,p:{t:.7,a:1},r:false}]',b.savedBoard);
assert.equal(applied.length,1);
assert.equal(designs.edit(b,'[{pc:neuron,p:{t:.7,a:1},r:false}]',true),false);
const restored=new BotDesigns(()=>[],()=>{});restored.restore(designs.records());
assert.equal(restored.name('shared'),'Scout');assert.equal(restored.members(a).length,0);
const c=new BotBody(3,{x:3,y:0,yaw:0,sectorId:0});restored.assign('shared',c);
assert.equal(c.savedBoard,a.savedBoard);assert.equal(c.designId,a.designId);assert.notEqual(c.brain,a.brain);
assert.throws(()=>restored.assign('missing',c),/available/);
designs.rename('shared','x'.repeat(80));designs.assign('shared',b);
designs.edit(b,'[{pc:neuron,p:{t:.9}}]',true);
assert.equal(designs.name('private').length,80);assert.ok(designs.name('private').endsWith(' (copy)'));
assert.ok(designs.newName('x'.repeat(80)).length<=80);
console.log('Brain designs passed: independent brain state, shared updates, deferred copy-on-write and stable serialization.');
