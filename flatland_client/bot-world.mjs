import {Brain,BrainStem,ref} from '../node_modules/@d3x0r/brainboard/body/brain/brain.mjs';
import {buildVisibilityScene,insideSector,traceVisibilityRay} from './visibility.mjs';

export const LIDAR_ANGLES=[-90,-60,-30,0,30,60,90];
export const INPUT_NAMES=['Bias',...LIDAR_ANGLES.map(a=>'Lidar '+a+'°'),'Target ahead','Bump','Tagged'];
export const OUTPUT_NAMES=['Forward','Reverse','Turn left','Turn right','Fire'];
const clamp=v=>Number.isFinite(v)?Math.max(0,Math.min(1,v)):0;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function closest(p,a,b) {
  const x=b.x-a.x,y=b.y-a.y,length=x*x+y*y,t=length?Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/length)):0;
  return {x:a.x+t*x,y:a.y+t*y};
}

export class BotBody {
  constructor(id,pose) {
    this.id=id;this.name='Bot '+id;this.pose={...pose};this.spawn={...pose};this.radius=.2;this.range=8;
    this.inputs=Object.fromEntries(INPUT_NAMES.map(name=>[name,0]));this.inputs.Bias=1;
    this.outputs=Object.fromEntries(OUTPUT_NAMES.map(name=>[name,0]));
    this.brain=new Brain();this.brain.addModule(this.getInterface());
    this.scan=[];this.bump=0;this.tagged=0;this.cooldown=0;this.hits=0;this.shots=0;this.invalid=false;this.ready=false;
  }
  getInterface() {
    if(this.stem)return this.stem;
    this.stem=new BrainStem('Body');
    for(const name of INPUT_NAMES)this.stem.addInput(name,new ref(this.inputs,name),1);
    for(const name of OUTPUT_NAMES)this.stem.addOutput(name,new ref(this.outputs,name),1);
    return this.stem;
  }
  think() {
    for(const name of OUTPUT_NAMES)this.outputs[name]=0;
    if(this.ready && !this.invalid)this.brain.step();
    for(const name of OUTPUT_NAMES)this.outputs[name]=clamp(this.outputs[name]);
  }
}

// A planar world consumer: all queries retain sector identity and follow only
// paired portals. No global point-in-polygon search can jump between overlaps.
export class BotWorld {
  constructor(world){this.bots=[];this.nextId=1;this.time=0;this.beams=[];this.weapons=false;this.updateWorld(world);}
  updateWorld(world) {
    this.scene=buildVisibilityScene(world);
    for(const bot of this.bots)bot.invalid=!this.fits(bot.pose,bot.radius,bot);
    this.sense();
  }
  nearbyWalls(p,radius) {
    const result=[],seen=new Set(),queue=[p.sectorId];
    while(queue.length) {
      const id=queue.pop();if(seen.has(id))continue;seen.add(id);
      for(const edge of this.scene.sectors.get(id)?.segments || []) {
        if(distance(p,closest(p,edge.a,edge.b))>radius+this.scene.epsilon)continue;
        if(edge.portal===null)result.push(edge);else queue.push(edge.portal);
      }
    }
    return result;
  }
  connectedPoint(a,b) {
    const length=distance(a,b);if(length<this.scene.epsilon)return a.sectorId===b.sectorId;
    const trace=traceVisibilityRay(this.scene,a,{x:(b.x-a.x)/length,y:(b.y-a.y)/length},length);
    return !trace.blocked && trace.point.sectorId===b.sectorId;
  }
  fits(p,radius,ignore=null) {
    if(!insideSector(this.scene,p.sectorId,p))return false;
    if(this.nearbyWalls(p,radius).some(e=>distance(p,closest(p,e.a,e.b))<radius+this.scene.epsilon*8))return false;
    return !this.bots.some(b=>b!==ignore && !b.invalid && distance(p,b.pose)<radius+b.radius && this.connectedPoint(p,b.pose));
  }
  add(pose) {
    if(this.bots.length>=24)throw new Error('This demo supports up to 24 bots.');
    if(![pose.x,pose.y,pose.yaw].every(Number.isFinite) || !this.fits(pose,.2))throw new Error('Place the body inside this sector with room around its edges.');
    const bot=new BotBody(this.nextId++,pose);this.bots.push(bot);this.sense();return bot;
  }
  remove(id){this.bots=this.bots.filter(b=>b.id!==id);this.sense();}
  ray(bot,angle=0,range=bot.range) {
    const p=bot.pose,yaw=p.yaw+angle,d={x:Math.cos(yaw),y:Math.sin(yaw)};
    const trace=traceVisibilityRay(this.scene,p,d,range),last=trace.slices.at(-1);
    let length=last?Math.min(range,last.far):0,target=null;
    for(const other of this.bots)if(other!==bot && !other.invalid) {
      const x=other.pose.x-p.x,y=other.pose.y-p.y,along=x*d.x+y*d.y;
      const discriminant=other.radius**2-(x*x+y*y-along*along);if(discriminant<0)continue;
      const t=along-Math.sqrt(discriminant);
      if(t<=this.scene.epsilon || t>=length)continue;
      if(!trace.slices.some(s=>s.sectorId===other.pose.sectorId && t>=s.near-this.scene.epsilon && t<=s.far+this.scene.epsilon))continue;
      target=other;length=t;
    }
    return {distance:length,target:target?.id ?? null,x:p.x+d.x*length,y:p.y+d.y*length,
      proximity:clamp(1-length/range)};
  }
  sense() {
    for(const bot of this.bots) {
      if(bot.invalid){bot.scan=[];continue;}
      bot.scan=LIDAR_ANGLES.map(a=>this.ray(bot,a*Math.PI/180));
      LIDAR_ANGLES.forEach((a,i)=>bot.inputs['Lidar '+a+'°']=bot.scan[i].proximity);
      bot.inputs['Target ahead']=bot.scan[3].target===null?0:1;
      bot.inputs.Bump=bot.bump>0?1:0;bot.inputs.Tagged=bot.tagged>0?1:0;
    }
  }
  move(bot,dx,dy) {
    const length=Math.hypot(dx,dy);if(!length)return;
    const steps=Math.ceil(length/(bot.radius/3)),step={x:dx/steps,y:dy/steps};
    for(let i=0;i<steps;i++) {
      const p=bot.pose,tryStep=v=>{
        const length=Math.hypot(v.x,v.y);if(!length)return false;
        const trace=traceVisibilityRay(this.scene,p,{x:v.x/length,y:v.y/length},length);
        const next={...p,...trace.point};
        if(trace.blocked || !this.fits(next,bot.radius,bot))return false;
        bot.pose=next;return true;
      };
      if(tryStep(step))continue;
      bot.bump=.15;
      // Full-speed tangent motion, accepted only if the entire disc fits.
      let moved=false;
      for(const wall of this.nearbyWalls(p,bot.radius+Math.hypot(step.x,step.y)+this.scene.epsilon)) {
        const x=wall.b.x-wall.a.x,y=wall.b.y-wall.a.y,len=Math.hypot(x,y),dot=(x*step.x+y*step.y)/len;
        if(Math.abs(dot)<1e-10)continue;
        const amount=Math.sign(dot)*Math.hypot(step.x,step.y)/len;
        if(tryStep({x:x*amount,y:y*amount})){moved=true;break;}
      }
      if(!moved)break;
    }
  }
  step(dt=1/60) {
    if(!Number.isFinite(dt)||dt<=0||dt>.1)throw new Error('Use a fixed simulation step of at most 0.1 seconds.');
    this.time+=dt;this.beams=this.beams.filter(b=>b.until>this.time);
    this.sense();for(const bot of this.bots)bot.think();
    for(const bot of this.bots) {
      bot.bump=Math.max(0,bot.bump-dt);bot.tagged=Math.max(0,bot.tagged-dt);bot.cooldown=Math.max(0,bot.cooldown-dt);
      if(bot.invalid)continue;
      bot.pose.yaw=(bot.pose.yaw+(bot.outputs['Turn right']-bot.outputs['Turn left'])*2.5*dt)%(Math.PI*2);
      const speed=(bot.outputs.Forward-bot.outputs.Reverse)*2;
      this.move(bot,Math.cos(bot.pose.yaw)*speed*dt,Math.sin(bot.pose.yaw)*speed*dt);
    }
    for(const bot of this.bots)if(!bot.invalid && this.weapons && bot.outputs.Fire>.5 && bot.cooldown===0) {
      const hit=this.ray(bot,0,12);bot.shots++;bot.cooldown=.4;
      this.beams.push({a:{...bot.pose},b:hit,until:this.time+.12});
      if(hit.target!==null){const target=this.bots.find(b=>b.id===hit.target);target.tagged=1;bot.hits++;}
    }
    this.sense();
  }
}
