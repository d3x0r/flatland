import assert from 'node:assert/strict';
import {World} from '../flatland_client/flatland.classes.mjs';
import {BotWorld} from '../flatland_client/bot-world.mjs';
import {External,Exporter,Neuron} from '../node_modules/@d3x0r/brainboard/body/brain/neuron.mjs';
import {BrainStem,ref,Brain} from '../node_modules/@d3x0r/brainboard/body/brain/brain.mjs';
const log=console.log;console.log=()=>{};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
function drive(bot,name,input='Bias',gain=1) {
  const source=new External(bot.brain,()=>bot.inputs[input]),out=new Exporter(bot.brain,n=>bot.outputs[name]=n);
  out.attach(source).gain=gain;bot.ready=true;return out;
}
try {
  const w=new World();w.createSquareSector(0,0);const sim=new BotWorld(w),a=sim.add({x:0,y:0,yaw:0,sectorId:0});
  near(a.scan[3].distance,5);near(a.inputs['Lidar 0°'],1-5/8);
  drive(a,'Forward');sim.step(.1);near(a.pose.x,.2);
  a.brain.clear();drive(a,'Reverse');sim.step(.1);near(a.pose.x,0);
  a.brain.clear();drive(a,'Turn right');sim.step(.1);near(a.pose.yaw,.25);
  a.brain.clear();drive(a,'Forward');a.pose.yaw=0;
  for(let i=0;i<600;i++)sim.step();assert.ok(a.pose.x<=4.8 && a.pose.x>4.7,'disc stops before wall');assert.ok(sim.fits(a.pose,a.radius,a));assert.equal(a.inputs.Bump,1);
  assert.throws(()=>sim.add({x:4.9,y:0,yaw:0,sectorId:0}));
  w.walls[3].addConnectedSector(5);sim.updateWorld(w);a.pose={x:0,y:0,yaw:0,sectorId:0};sim.sense();near(a.scan[3].distance,8);
  for(let i=0;i<240;i++)sim.step();assert.equal(a.pose.sectorId,1,'body follows a joined portal');assert.ok(sim.fits(a.pose,a.radius,a));
  w.createSquareSector(0,0);sim.updateWorld(w);
  const hidden=sim.add({x:0,y:0,yaw:0,sectorId:2});a.pose={x:0,y:0,yaw:0,sectorId:0};sim.sense();
  assert.equal(sim.ray(a).target,null,'coincident disconnected bot cannot be sensed');
  const target=sim.add({x:3,y:0,yaw:0,sectorId:0});sim.sense();assert.equal(sim.ray(a).target,target.id);near(sim.ray(a).distance,2.8);
  a.brain.clear();drive(a,'Fire','Target ahead');sim.step();assert.equal(a.shots,0,'weapon disabled by default');
  sim.weapons=true;sim.step();assert.equal(a.hits,1);assert.ok(target.tagged>0);assert.equal(hidden.tagged,0);
  sim.step();assert.equal(a.shots,1,'cooldown limits firing');
  a.brain.clear();drive(a,'Forward');for(let i=0;i<300;i++)sim.step();assert.ok(a.pose.x<=target.pose.x-.4+1e-5,'bodies collide');
  // Disconnecting a motor clears its previous activation on the next step.
  a.brain.clear();sim.step();assert.equal(a.outputs.Forward,0);
  const brain=new Brain(),state={sensor:1,motor:0};
  const input=new External(brain,()=>state.sensor),neuron=new Neuron(brain),output=new Exporter(brain,v=>state.motor=v);
  neuron.threshold=.3;neuron.algorithm=Neuron.algo.analog;neuron.attach(input).gain=.8;output.attach(neuron);brain.step();near(state.motor,.5);
  state.sensor=0;brain.step();near(state.motor,0,'actuator returns to zero below threshold');
  const parent=new BrainStem('parent'),child=new BrainStem('child');parent.addModule(child);assert.equal(parent.first_module(),child);assert.equal(parent.next_module(),null);
  child.addInput('sensor',new ref(state,'sensor'));assert.equal(child.Inputs.list[0].scalar,1);
  const saved=JSON.stringify(w);sim.step();assert.equal(JSON.stringify(w),saved,'simulation never changes world geometry');
  log('Bot world passed: BrainStem ports, real perceptrons, zeroed motors, lidar, circular bodies, portal crossings, overlap isolation, tagging and cooldown.');
}finally{console.log=log;}
