import assert from 'node:assert/strict';
import {idleSave} from '../server/idle-save.mjs';
import {gridSpacing,gridDragDelta} from '../flatland_client/grid.mjs';

let callbacks=new Map(), next=0;
const options={setTimer:fn=>{callbacks.set(++next,fn);return next;},clearTimer:id=>callbacks.delete(id),onError:()=>{}};
async function tick(){const pending=[...callbacks.values()];callbacks.clear();for(const fn of pending)fn();for(let i=0;i<20;i++)await Promise.resolve();}
let writes=0,value=0,stored;
const saver=idleSave(async()=>{writes++;stored=value;},options);
value=1;saver.changed();value=2;saver.changed();value=3;saver.changed();
assert.equal(callbacks.size,1);assert.equal(writes,0);
await tick();assert.equal(writes,1);assert.equal(stored,3);
value=4;saver.changed();await saver.flush();assert.equal(stored,4);assert.equal(callbacks.size,0);

let finish;
const busy=idleSave(async()=>{writes++;await new Promise(resolve=>finish=resolve);},options);
busy.changed();await tick();busy.changed();await tick();
assert.equal(writes,3,'writes never overlap');
finish();for(let i=0;i<20;i++)await Promise.resolve();
assert.equal(callbacks.size,1,'edits during a write still wait for idle');
await busy.cancel();assert.equal(callbacks.size,0);

let attempts=0;
const retry=idleSave(async()=>{if(++attempts===1)throw new Error('disk unavailable');},options);
retry.changed();await tick();assert.equal(attempts,1);assert.equal(callbacks.size,1);
await tick();assert.equal(attempts,2);assert.equal(callbacks.size,0);
retry.changed();await retry.cancel();await tick();assert.equal(attempts,2,'deleted world is never recreated');

assert.equal(gridSpacing(.05),1);
assert.equal(gridSpacing(.049),.1);
assert.equal(gridSpacing(.5),10);
for(const scale of [1e-9,.001,.024,.05,1,25,1e9]) {
  const pixels=gridSpacing(scale)/scale;
  assert.ok(pixels>=2-1e-9 && pixels<=20+1e-9);
}
const state={},point={x:0,y:0};
for(let i=0;i<20;i++) {
  const delta=gridDragDelta(state,point,.06,-.06,1,'wall');
  point.x+=delta.x; point.y+=delta.y;
}
assert.deepEqual(point,{x:1,y:-1});
point.x=10; // a second editor moves the same point
const delta=gridDragDelta(state,point,.4,0,1,'wall');
assert.equal(delta.x,1,'snap uses the live point instead of an old absolute target');
const fine=gridDragDelta(state,{x:.24,y:-.24},0,0,.1,'wall');
assert.ok(Math.abs(fine.x+.04)<1e-10 && Math.abs(fine.y-.04)<1e-10);
console.log('Idle saves, write serialization, retries, cancellation, decimal grid levels, and accumulated snapping passed.');
