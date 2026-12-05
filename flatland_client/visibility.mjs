const TAU=Math.PI*2;
const cross=(a,b)=>a.x*b.y-a.y*b.x;
const sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y});
const at=(p,d,t)=>({x:p.x+d.x*t,y:p.y+d.y*t});

export function buildVisibilityScene(world) {
  const sectors=new Map();
  const bounds={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
  let count=0;
  for(const sector of world.sectors) if(sector?.wall) {
    const segments=[], seen=new Set(), end=[true]; let wall=sector.wall;
    do {
      if(!wall || seen.has(wall)) throw new Error('Broken sector boundary');
      seen.add(wall);
      const a={x:wall.from.x,y:wall.from.y}, b={x:wall.to.x,y:wall.to.y};
      if(![a.x,a.y,b.x,b.y].every(Number.isFinite)) throw new Error('Invalid wall coordinates');
      for(const p of [a,b]) {
        bounds.minX=Math.min(bounds.minX,p.x);bounds.maxX=Math.max(bounds.maxX,p.x);
        bounds.minY=Math.min(bounds.minY,p.y);bounds.maxY=Math.max(bounds.maxY,p.y);
      }
      segments.push({id:wall.id,sectorId:sector.id,a,b,
        portal:wall.into?.into===wall ? wall.into.sector?.id ?? null : null});
      count++; wall=wall.next(end);
    } while(wall!==sector.wall);
    sectors.set(sector.id,{id:sector.id,segments});
  }
  for(const sector of sectors.values()) for(const edge of sector.segments)
    if(!sectors.has(edge.portal)) edge.portal=null;
  if(!count) Object.assign(bounds,{minX:-5,minY:-5,maxX:5,maxY:5});
  return {sectors,bounds,count,epsilon:Math.max(1,bounds.maxX-bounds.minX,bounds.maxY-bounds.minY)*1e-9};
}

// Strict interior test: placement on a boundary has no unambiguous sector.
export function insideSector(scene,id,p) {
  const sector=scene.sectors.get(id); if(!sector) return false;
  let inside=false;
  for(const {a,b} of sector.segments) {
    const e=sub(b,a), q=sub(p,a), length=Math.hypot(e.x,e.y);
    if(length && Math.abs(cross(e,q))/length<=scene.epsilon &&
      q.x*e.x+q.y*e.y>=-scene.epsilon && q.x*e.x+q.y*e.y<=length*length+scene.epsilon) return false;
    if((a.y>p.y)!==(b.y>p.y) && p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}

function intersection(origin,direction,edge) {
  const e=sub(edge.b,edge.a), denominator=cross(direction,e);
  if(Math.abs(denominator)<Math.hypot(e.x,e.y)*1e-12) return null;
  const q=sub(edge.a,origin);
  return {t:cross(q,e)/denominator,u:cross(q,direction)/denominator};
}

// Follow a ray in topological order. Walls in an overlapping, unconnected
// sector never enter the intersection search. Distances strictly increase,
// so portal cycles cannot recurse indefinitely.
export function traceVisibilityRay(scene,observer,direction,maxDistance=Infinity) {
  let sectorId=observer.sectorId, distance=0, entry=null;
  const slices=[];
  for(let steps=0;steps<=scene.count;steps++) {
    const sector=scene.sectors.get(sectorId); if(!sector) break;
    let nearest=Infinity, hits=[];
    for(const edge of sector.segments) {
      const hit=intersection(observer,direction,edge);
      if(!hit || hit.t<=distance+scene.epsilon || hit.u<-1e-10 || hit.u>1+1e-10) continue;
      if(hit.t<nearest-scene.epsilon) {nearest=hit.t;hits=[edge];}
      else if(Math.abs(hit.t-nearest)<=scene.epsilon) hits.push(edge);
    }
    if(!hits.length) break;
    // A ray touching a solid corner cannot slip through an adjoining portal.
    const exit=hits.find(edge=>edge.portal===null) || hits[0];
    const blocked=exit.portal===null || hits.some(edge=>edge.portal!==exit.portal);
    slices.push({sectorId,entry,exit,near:distance,far:nearest,blocked});
    if(nearest>=maxDistance-scene.epsilon) {
      const t=Math.min(maxDistance,Math.max(0,nearest-scene.epsilon*8));
      return {slices,point:{...at(observer,direction,t),sectorId},blocked:false};
    }
    if(blocked) return {slices,point:{...at(observer,direction,Math.max(0,nearest-scene.epsilon*8)),sectorId},blocked:true};
    distance=nearest;entry=exit;sectorId=exit.portal;
  }
  return {slices,point:{...at(observer,direction,distance),sectorId},blocked:true};
}

// Keep a strict interior point at contact. A fixed retreat along the ray can
// still lie on the boundary at a grazing angle; search the traversed interior
// interval instead, with a small clearance measured perpendicular to walls.
function interiorContact(scene,observer,direction,length,slices) {
  const inset={...scene,epsilon:scene.epsilon*4};
  for(let i=slices.length-1;i>=0;i--) {
    const slice=slices[i],point=t=>({...at(observer,direction,t),sectorId:slice.sectorId});
    let hi=Math.min(length,slice.far),lo=slice.near;
    if(hi<lo)continue;
    const end=point(hi);
    if(insideSector(scene,slice.sectorId,end))return end;
    if(!insideSector(inset,slice.sectorId,point(lo)))lo=(lo+hi)/2;
    if(!insideSector(inset,slice.sectorId,point(lo)))continue;
    for(let j=0;j<60 && hi-lo>scene.epsilon*.1;j++) {
      const mid=(lo+hi)/2;
      if(insideSector(inset,slice.sectorId,point(mid)))lo=mid;else hi=mid;
    }
    return point(lo);
  }
  return observer;
}

export function moveObserver(scene,observer,target) {
  if(!observer || !insideSector(scene,observer.sectorId,observer)) return observer;
  let current=observer,destination=target;
  for(let attempt=0;attempt<4;attempt++) {
    const delta=sub(destination,current),length=Math.hypot(delta.x,delta.y);
    if(!Number.isFinite(length) || length<=scene.epsilon)return current;
    const direction={x:delta.x/length,y:delta.y/length};
    const trace=traceVisibilityRay(scene,current,direction,length);
    const next=insideSector(scene,trace.point.sectorId,trace.point) ? trace.point
      : interiorContact(scene,current,direction,length,trace.slices);
    const last=trace.slices.at(-1);
    // A corner shared by different portals is ambiguous; don't slide along an
    // imaginary solid wall there or discover a sector by coordinate overlap.
    if(!last?.blocked || last.exit.portal!==null || last.far>length+scene.epsilon || next.sectorId!==last.sectorId)return next;
    const edge=sub(last.exit.b,last.exit.a),length2=edge.x*edge.x+edge.y*edge.y;
    if(!length2)return next;
    const remaining=sub(destination,next),along=(remaining.x*edge.x+remaining.y*edge.y)/length2;
    // This is the perpendicular projection of the target onto a parallel line
    // just inside the wall. Sweep the slide too, to respect corners and joins.
    destination=at(next,edge,along);current=next;
  }
  return current;
}

export function computeVisibility(scene,observer) {
  const result={cells:[],walls:[],portals:[],sectors:new Set()};
  if(!insideSector(scene,observer.sectorId,observer)) return result;
  // Endpoint angles partition rays into intervals with the same ordered wall
  // crossings. Sample each interval, then intersect its two boundary rays with
  // those walls. This yields clipped cells, not a fan that fills hidden rooms.
  const reachable=new Set(), pending=[observer.sectorId], angles=[0,TAU];
  while(pending.length) {
    const id=pending.pop(); if(reachable.has(id)) continue;reachable.add(id);
    for(const edge of scene.sectors.get(id).segments) {
      for(const p of [edge.a,edge.b]) angles.push((Math.atan2(p.y-observer.y,p.x-observer.x)+TAU)%TAU);
      if(edge.portal!==null) pending.push(edge.portal);
    }
  }
  angles.sort((a,b)=>a-b);
  const unique=angles.filter((a,i)=>!i || a-angles[i-1]>1e-12);
  for(let i=1;i<unique.length;i++) {
    const lo=unique[i-1],hi=unique[i],mid=(lo+hi)/2;
    const left={x:Math.cos(lo),y:Math.sin(lo)},right={x:Math.cos(hi),y:Math.sin(hi)};
    const {slices}=traceVisibilityRay(scene,observer,{x:Math.cos(mid),y:Math.sin(mid)});
    for(const slice of slices) {
      const point=(edge,d)=>{
        if(!edge) return {x:observer.x,y:observer.y};
        const hit=intersection(observer,d,edge);
        return hit && Number.isFinite(hit.t) ? at(observer,d,Math.max(0,hit.t)) : null;
      };
      const nearLeft=point(slice.entry,left),nearRight=point(slice.entry,right);
      const farLeft=point(slice.exit,left),farRight=point(slice.exit,right);
      if(!nearLeft || !nearRight || !farLeft || !farRight) continue;
      result.sectors.add(slice.sectorId);
      result.cells.push({sectorId:slice.sectorId,points:[nearLeft,farLeft,farRight,nearRight]});
      (slice.blocked ? result.walls : result.portals).push({sectorId:slice.sectorId,wallId:slice.exit.id,a:farLeft,b:farRight});
    }
  }
  return result;
}

// Immutable observations: hidden geometry keeps its last observed shape. A
// stationary view is stamped when it is left, rather than fading while seen.
export class VisibilityMemory {
  constructor(duration=6000) {this.duration=duration;this.history=[];this.current=null;}
  observe(view,now) {
    if(this.current) {
      const frame={view:this.current,time:now,sampledAt:now},last=this.history.at(-1);
      if(last && now-last.sampledAt<40) {frame.sampledAt=last.sampledAt;this.history[this.history.length-1]=frame;}
      else this.history.push(frame);
    }
    this.current=view;
    this.frames(now);
    const limit=Math.ceil(this.duration/40)+2;
    if(this.history.length>limit) this.history.splice(0,this.history.length-limit);
  }
  frames(now) {
    this.history=this.history.filter(frame=>now-frame.time<this.duration);
    return this.history.map(frame=>({...frame,alpha:Math.max(0,1-(now-frame.time)/this.duration)}));
  }
  clear() {this.history=[];this.current=null;}
}
