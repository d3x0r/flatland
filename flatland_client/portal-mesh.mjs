import {atHeight,portalOpening} from './portal3d.mjs';

export const CLIP_LIMIT=64;
export const evaluatePlane=(p,v)=>p[0]*v.x+p[1]*v.y+p[2]*v.z+p[3];
export function cameraNear(scene,camera) {
  const s=scene.sectors.get(camera.sectorId);if(!s)return .01;
  let clearance=Math.min(.02,camera.z-s.floor,s.ceiling-camera.z);
  for(const edge of s.segments) {
    const a=atHeight(edge.a,edge.av,camera.z),b=atHeight(edge.b,edge.bv,camera.z),dx=b.x-a.x,dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((camera.x-a.x)*dx+(camera.y-a.y)*dy)/(dx*dx+dy*dy)));
    clearance=Math.min(clearance,Math.hypot(camera.x-a.x-t*dx,camera.y-a.y-t*dy)/Math.hypot(1,edge.k));
  }
  return Math.max(1e-9,clearance*.5);
}
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
export function clipPolygon(points,distance) {
  const result=[];
  for(let i=0;i<points.length;i++) {
    const a=points[i],b=points[(i+1)%points.length],da=distance(a),db=distance(b);
    if(da>=0)result.push(a);
    if((da>=0)!==(db>=0)){const t=da/(da-db),p={};for(const k of Object.keys(a))p[k]=a[k]+(b[k]-a[k])*t;result.push(p);}
  }
  return result;
}
export function sectorPolygon(sector,z) {
  const edges=sector.segments;
  return edges.map((edge,i)=>{
    const next=edges[(i+1)%edges.length],a=atHeight(edge.a,edge.av,z),b=atHeight(edge.b,edge.bv,z);
    const c=atHeight(next.a,next.av,z),d=atHeight(next.b,next.bv,z);
    const end=Math.min(Math.hypot(a.x-c.x,a.y-c.y),Math.hypot(a.x-d.x,a.y-d.y))<Math.min(Math.hypot(b.x-c.x,b.y-c.y),Math.hypot(b.x-d.x,b.y-d.y));
    return {...(end?b:a),z};
  });
}
export function triangulate(polygon) {
  const points=polygon.slice(),triangles=[];
  const area=points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p.x*q.y-p.y*q.x;},0);
  if(area<0)points.reverse();
  const scale=Math.max(1,...points.map(p=>Math.abs(p.x)),...points.map(p=>Math.abs(p.y))),epsilon=1e-12*scale*scale;
  while(points.length>3) {
    let found=false;
    for(let i=0;i<points.length;i++) {
      const a=points[(i+points.length-1)%points.length],b=points[i],c=points[(i+1)%points.length],turn=cross(a,b,c);
      if(Math.abs(turn)<=epsilon){points.splice(i,1);found=true;break;}
      if(turn<0 || points.some(p=>p!==a&&p!==b&&p!==c&&cross(a,b,p)>=-epsilon&&cross(b,c,p)>=-epsilon&&cross(c,a,p)>=-epsilon))continue;
      triangles.push([a,b,c]);points.splice(i,1);found=true;break;
    }
    if(!found)throw new Error('Cannot triangulate sector boundary');
  }
  if(points.length===3)triangles.push(points);
  return triangles;
}
export function portalPolygon(scene,edge) {
  const opening=portalOpening(scene,edge);if(!opening)return [];
  const point=(p,v,z)=>({...atHeight(p,v,z),z});
  return [point(edge.a,edge.av,opening.floor),point(edge.b,edge.bv,opening.floor),point(edge.b,edge.bv,opening.ceiling),point(edge.a,edge.av,opening.ceiling)];
}
export function portalDrawList(scene,camera,{yaw=0,look=0,aspect=1.6,fov=Math.PI/2.5,near=.025,maxJobs=2048}={}) {
  const cos=Math.cos(yaw),sin=Math.sin(yaw),tan=Math.tan(fov/2),jobs=[];
  const nearPlane=[cos,sin,0,-cos*camera.x-sin*camera.y-near];
  const project=p=>{const x=p.x-camera.x,y=p.y-camera.y,depth=x*cos+y*sin;return {x:(-x*sin+y*cos)/(depth*tan),y:(p.z-camera.z)*aspect/(depth*tan)-2*look};};
  const root=[{x:-1,y:-1},{x:1,y:-1},{x:1,y:1},{x:-1,y:1}];
  const pending=[{sectorId:camera.sectorId,window:root,planes:[],path:new Set(),children:[]}];
  while(pending.length) {
    const job=pending.pop(),sector=scene.sectors.get(job.sectorId);if(!sector)continue;
    if(jobs.length>=maxJobs || job.window.length>CLIP_LIMIT || job.planes.length>CLIP_LIMIT)throw new Error('Portal clipping limit exceeded');
    jobs.push(job);
    for(const edge of sector.segments) {
      if(edge.portal===null || job.path.has(edge.id))continue;
      let polygon=portalPolygon(scene,edge);if(!polygon.length)continue;
      for(const plane of job.planes){polygon=clipPolygon(polygon,p=>evaluatePlane(plane,p)-scene.epsilon*4);if(polygon.length<3)break;}
      polygon=clipPolygon(polygon,p=>evaluatePlane(nearPlane,p));if(polygon.length<3)continue;
      let window=polygon.map(project);
      for(let i=0;i<job.window.length;i++){const a=job.window[i],b=job.window[(i+1)%job.window.length];window=clipPolygon(window,p=>cross(a,b,p));if(window.length<3)break;}
      if(window.length<3)continue;
      const area=window.reduce((sum,p,i)=>{const q=window[(i+1)%window.length];return sum+p.x*q.y-p.y*q.x;},0);
      if(Math.abs(area)<1e-12)continue;if(area<0)window.reverse();
      const side=Math.sign(edge.n.x*camera.x+edge.n.y*camera.y-edge.k*camera.z-edge.c);
      if(!side)continue;
      const plane=[-side*edge.n.x,-side*edge.n.y,side*edge.k,side*edge.c];
      // A ray cannot cross the same directed portal twice. Other paths to the
      // same sector remain independent, including nonconvex re-entry.
      const child={sectorId:edge.portal,window,planes:[...job.planes,plane],path:new Set([...job.path,edge.id]),children:[],opening:polygon};
      job.children.push(child);pending.push(child);
    }
  }
  return jobs;
}

// Interleaved position, normal, color, UV, material, line ID.
export const STRIDE=13;
function vertex(out,p,n,color,uv,kind,line=-1){out.push(p.x,p.y,p.z,...n,...color,...uv,kind,line);}
export function sectorMesh(scene,sector) {
  const out=[],tint=(sector.id*47)%55;
  for(const [z,kind,color] of [[sector.floor,0,[64+tint*.3,88+tint*.35,97+tint*.3]],[sector.ceiling,1,[111+tint*.3,117+tint*.2,123+tint*.2]]])
    for(const triangle of triangulate(sectorPolygon(sector,z)))for(const p of triangle)vertex(out,p,[0,0,1],color,[p.x,p.y],kind);
  for(const edge of sector.segments) {
    const opening=portalOpening(scene,edge),ranges=opening?[[sector.floor,opening.floor],[opening.ceiling,sector.ceiling]]:[[sector.floor,sector.ceiling]];
    const color=[160+tint,157+tint*.3,137-tint*.3],length=Math.hypot(edge.b.x-edge.a.x,edge.b.y-edge.a.y);
    for(const [bottom,top] of ranges)if(top>bottom) {
      const p=[{...atHeight(edge.a,edge.av,bottom),z:bottom},{...atHeight(edge.b,edge.bv,bottom),z:bottom},{...atHeight(edge.b,edge.bv,top),z:top},{...atHeight(edge.a,edge.av,top),z:top}];
      for(const i of [0,1,2,0,2,3])vertex(out,p[i],[edge.n.x,edge.n.y,-edge.k],color,[i===0||i===3?0:length,p[i].z],2,edge.lineId);
    }
  }
  return new Float32Array(out);
}

// A cylinder can straddle a tilted opening although its Z=0 position is still
// owned by the other sector. Make it available on both physical sides of that
// opening; portal windows and solid mesh depth still determine visible pixels.
export function bodySectors(scene,bot) {
  const home=scene.sectors.get(bot.pose.sectorId),seen=new Set();if(!home)return seen;
  const bottom=home.floor,top=Math.min(home.ceiling,bottom+.7),r=bot.radius || .2,pending=[home.id];
  while(pending.length) {
    const id=pending.pop();if(seen.has(id))continue;seen.add(id);
    for(const edge of scene.sectors.get(id).segments) {
      const opening=portalOpening(scene,edge);if(!opening || seen.has(edge.portal))continue;
      const lo=Math.max(bottom,opening.floor),hi=Math.min(top,opening.ceiling);if(hi<=lo)continue;
      const signed=z=>edge.n.x*bot.pose.x+edge.n.y*bot.pose.y-edge.c-edge.k*z;
      const z=Math.abs(edge.k)>1e-12?Math.max(lo,Math.min(hi,(edge.n.x*bot.pose.x+edge.n.y*bot.pose.y-edge.c)/edge.k)):(lo+hi)/2;
      if(Math.abs(signed(z))>r)continue;
      const a=atHeight(edge.a,edge.av,z),b=atHeight(edge.b,edge.bv,z),dx=b.x-a.x,dy=b.y-a.y;
      const t=Math.max(0,Math.min(1,((bot.pose.x-a.x)*dx+(bot.pose.y-a.y)*dy)/(dx*dx+dy*dy)));
      if(Math.hypot(bot.pose.x-a.x-dx*t,bot.pose.y-a.y-dy*t)<=r)pending.push(edge.portal);
    }
  }
  return seen;
}
export function bodyMesh(scene,bot,color) {
  const s=scene.sectors.get(bot.pose.sectorId);if(!s || bot.invalid)return new Float32Array();
  const out=[],bottom=s.floor,top=Math.min(s.ceiling,bottom+.7),r=bot.radius || .2,steps=24;
  for(let i=0;i<steps;i++) {
    const a=i*Math.PI*2/steps,b=(i+1)*Math.PI*2/steps;
    const p=(angle,z)=>({x:bot.pose.x+Math.cos(angle)*r,y:bot.pose.y+Math.sin(angle)*r,z});
    const n=[Math.cos((a+b)/2),Math.sin((a+b)/2),0],stripe=n[0]*Math.cos(bot.pose.yaw)+n[1]*Math.sin(bot.pose.yaw)>.92;
    for(const v of [p(a,bottom),p(b,bottom),p(b,top),p(a,bottom),p(b,top),p(a,top)])vertex(out,v,n,color.map(c=>c*(stripe?.45:1)),[0,0],3);
    for(const z of [bottom,top])for(const v of [{x:bot.pose.x,y:bot.pose.y,z},p(a,z),p(b,z)])vertex(out,v,[0,0,1],color,[0,0],3);
  }
  return new Float32Array(out);
}
