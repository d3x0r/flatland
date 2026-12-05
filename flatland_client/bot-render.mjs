import {tracePlaneRay} from './portal3d.mjs';
import {bodySectors} from './portal-mesh.mjs';

const colors=[[112,229,207],[255,191,105],[172,184,255],[243,153,200],[184,239,131]];
export function botColor(bot){return colors[((bot.id || 1)-1)%colors.length];}

// The visibility cells retain sector identity: coincident, unjoined rooms must
// never share a clip path. Only current visibility shows moving bodies.
export function drawMapBots(ctx,bots,pixel,scale,cells=null) {
  for(const bot of bots) {
    if(bot.invalid)continue;
    ctx.save();
    if(cells) {
      const visible=cells.filter(c=>c.sectorId===bot.pose.sectorId);
      if(!visible.length){ctx.restore();continue;}
      ctx.beginPath();
      for(const cell of visible){cell.points.forEach((v,i)=>{const p=pixel(v);if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);});ctx.closePath();}
      ctx.clip();
    }
    const p=pixel(bot.pose),r=(bot.radius || .2)/scale;
    ctx.fillStyle=`rgb(${botColor(bot).join(',')})`;ctx.strokeStyle='#102126';ctx.lineWidth=1;
    ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill();ctx.stroke();
    ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x+Math.cos(bot.pose.yaw)*r,p.y+Math.sin(bot.pose.yaw)*r);ctx.stroke();ctx.restore();
  }
}

// Intersect a capped upright cylinder using ray distance in camera-forward
// units. Intersecting the XY and Z intervals handles sides and both caps.
export function bodyRayInterval(camera,d,bot,floor,ceiling) {
  const x=camera.x-bot.pose.x,y=camera.y-bot.pose.y,r=bot.radius || .2;
  const a=d.x*d.x+d.y*d.y,b=x*d.x+y*d.y,c=x*x+y*y-r*r,disc=b*b-a*c;
  if(disc<0 || a<1e-15)return null;
  const root=Math.sqrt(disc),near=(-b-root)/a,far=(-b+root)/a;
  return far>0?{near,far,bottom:floor,top:Math.min(ceiling,floor+.7)}:null;
}
export function bodyRayHit(camera,slope,interval) {
  let {near,far,bottom,top}=interval;
  if(Math.abs(slope)<1e-12){if(camera.z<bottom || camera.z>top)return null;}
  else {const a=(bottom-camera.z)/slope,b=(top-camera.z)/slope;near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));}
  return far>=Math.max(near,1e-8)?(near>1e-8?near:far):null;
}

export function renderPortalBots(scene,camera,pixels,width,height,{bots=[],yaw=0,look=0,fov=Math.PI/2.5}={}) {
  if(!bots.length)return;
  const focal=width/(2*Math.tan(fov/2)),horizon=height/2+look*height,cos=Math.cos(yaw),sin=Math.sin(yaw);
  const bodies=bots.filter(b=>!b.invalid && scene.sectors.has(b.pose.sectorId));
  const membership=new Map(bodies.map(bot=>[bot,bodySectors(scene,bot)]));
  const trace={};
  for(let x=0;x<width;x++) {
    const across=(x+.5-width/2)/focal,d={x:cos-sin*across,y:sin+cos*across,z:0};
    const candidates=[];
    for(const bot of bodies){const s=scene.sectors.get(bot.pose.sectorId),interval=bodyRayInterval(camera,d,bot,s.floor,s.ceiling);if(interval)candidates.push({bot,interval});}
    if(!candidates.length)continue;
    for(let y=0;y<height;y++) {
      d.z=(horizon-y-.5)/focal;let nearest=Infinity,chosen=null;
      for(const {bot,interval} of candidates) {
        const distance=bodyRayHit(camera,d.z,interval);if(distance===null || distance>=nearest)continue;
        const hit=tracePlaneRay(scene,camera,d,{maxDistance:distance,out:trace});
        if(hit?.kind==='travel' && membership.get(bot).has(hit.sectorId)){nearest=distance;chosen=bot;}
      }
      if(!chosen)continue;
      const z=camera.z+d.z*nearest,s=scene.sectors.get(chosen.pose.sectorId),top=Math.min(s.ceiling,s.floor+.7);
      const nx=(camera.x+d.x*nearest-chosen.pose.x)/(chosen.radius || .2),ny=(camera.y+d.y*nearest-chosen.pose.y)/(chosen.radius || .2);
      let shade=Math.abs(z-top)<1e-6?1:.65+.25*Math.max(0,-nx*.6-ny*.8);
      // A dark facing stripe makes turns readable on the simple cylinder.
      if(Math.abs(z-top)>1e-6 && nx*Math.cos(chosen.pose.yaw)+ny*Math.sin(chosen.pose.yaw)>.92)shade*=.45;
      shade*=.35+.65/(1+nearest*.045);const color=botColor(chosen),p=(y*width+x)*4;
      for(let k=0;k<3;k++)pixels[p+k]=color[k]*shade;pixels[p+3]=255;
    }
  }
}
