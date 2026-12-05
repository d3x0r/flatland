import {buildVisibilityScene,insideSector,traceVisibilityRay} from './visibility.mjs';
import {wallPlane,planeGeometry,atHeight} from './wall-planes.mjs';
export {atHeight};

export function buildPortalScene(world) {
  const scene=buildVisibilityScene(world);
  scene.tilted=world.lines.some(line=>line && Math.abs(line.planeTilt || 0)>1e-12);
  const geometry=scene.tilted?planeGeometry(world):null;
  for(const sector of scene.sectors.values()) {
    const source=world.sectors[sector.id];
    sector.floor=source.floorHeight ?? 0;sector.ceiling=source.ceilingHeight ?? 3;
    for(const edge of sector.segments) {
      const line=world.walls[edge.id].line;
      Object.assign(edge,geometry?.get(edge.id) || {...wallPlane(line),lineId:line.id,av:{x:0,y:0},bv:{x:0,y:0}});
      if(scene.tilted)for(const z of [sector.floor,sector.ceiling])for(const p of [atHeight(edge.a,edge.av,z),atHeight(edge.b,edge.bv,z)]) {
        scene.bounds.minX=Math.min(scene.bounds.minX,p.x);scene.bounds.maxX=Math.max(scene.bounds.maxX,p.x);
        scene.bounds.minY=Math.min(scene.bounds.minY,p.y);scene.bounds.maxY=Math.max(scene.bounds.maxY,p.y);
      }
    }
    if(!Number.isFinite(sector.floor) || !Number.isFinite(sector.ceiling) || sector.floor>=sector.ceiling)
      throw new Error('Invalid heights in sector '+sector.id);
  }
  return scene;
}

export function portalOpening(scene,edge) {
  if(edge.portal===null) return null;
  const a=scene.sectors.get(edge.sectorId),b=scene.sectors.get(edge.portal);
  if(!a || !b) return null;
  const floor=Math.max(a.floor,b.floor),ceiling=Math.min(a.ceiling,b.ceiling);
  return ceiling>floor ? {floor,ceiling} : null;
}

// A column has one horizontal ray, and a vertical slope for each pixel. Each
// pixel tests only the sectors crossed along that ray, in portal order. A floor
// or ceiling stops it before the next wall. No global mesh/depth buffer can
// accidentally admit an overlapping room outside that portal path.
export function traceHeightRay(scene,camera,direction,slope,slices=null,out={},selectedLineId=null) {
  if(scene.tilted)return tracePlaneRay(scene,camera,{...direction,z:slope},{out,selectedLineId});
  let touched=false;
  slices ??= traceVisibilityRay(scene,camera,direction).slices;
  for(const slice of slices) {
    const sector=scene.sectors.get(slice.sectorId);
    const height=slope<0 ? sector.floor : sector.ceiling;
    const planeTime=slope ? (height-camera.z)/slope : Infinity;
    let distance=slice.far,kind='wall',z=camera.z+slope*distance;
    if(planeTime>=slice.near-scene.epsilon && planeTime<=slice.far+scene.epsilon && planeTime>scene.epsilon) {
      distance=planeTime;kind=slope<0?'floor':'ceiling';z=height;
    } else {
      const opening=slice.blocked ? null : portalOpening(scene,slice.exit);
      if(opening && z>opening.floor+scene.epsilon && z<opening.ceiling-scene.epsilon) {if(slice.exit.lineId===selectedLineId)touched=true;continue;}
    }
    Object.assign(out,{kind,sectorId:slice.sectorId,wall:slice.exit,distance,touched,
      x:camera.x+direction.x*distance,y:camera.y+direction.y*distance,z});
    return out;
  }
  return null;
}

export function moveCamera(scene,camera,target,{followFloor=false}={}) {
  if(!insideVolume(scene,camera))return camera;
  let d={x:target.x-camera.x,y:target.y-camera.y,z:(target.z ?? camera.z)-camera.z};
  let remaining=Math.hypot(d.x,d.y,d.z),current=camera;
  if(!Number.isFinite(remaining) || remaining<scene.epsilon)return camera;
  d=scale3(d,1/remaining);
  let contacts=[];
  for(let attempt=0;attempt<(followFloor?scene.count+8:8) && remaining>scene.epsilon;attempt++) {
    const hit=tracePlaneRay(scene,current,d,{maxDistance:remaining,includePortals:followFloor});
    if(!hit)return current;
    if(followFloor && hit.kind==='wall' && !hit.blocked && hit.distance<remaining-scene.epsilon) {
      const denominator=hit.wall.n.x*d.x+hit.wall.n.y*d.y-hit.wall.k*d.z;
      const inset=scene.epsilon*8*Math.hypot(1,hit.wall.k)/Math.max(Math.abs(denominator),1e-15);
      const step=hit.distance+inset;
      const entry={x:current.x+d.x*step,y:current.y+d.y*step,z:current.z+d.z*step,sectorId:hit.wall.portal};
      if(step<=remaining && insideVolume(scene,entry)) {
        const from=scene.sectors.get(hit.sectorId),to=scene.sectors.get(entry.sectorId);
        const margin=Math.min(.05,(to.ceiling-to.floor)*.1);
        const z=Math.max(to.floor+margin,Math.min(to.ceiling-margin,entry.z+to.floor-from.floor));
        // Cross the actual opening first, then follow the floor inside the new
        // room. Its other portals are closed during this height correction;
        // slanted walls still constrain the rise/fall without teleportation.
        const room={...scene,sectors:new Map([[to.id,to]])};
        current=moveCamera(room,entry,{...entry,z});remaining-=step;contacts=[];continue;
      }
    }
    const normal=hit.kind==='wall' && hit.wall ? {x:hit.wall.n.x,y:hit.wall.n.y,z:-hit.wall.k}
      : hit.kind==='floor' || hit.kind==='ceiling' ? {x:0,y:0,z:1} : null;
    const contact=cameraContact(scene,current,d,hit,remaining,normal);
    current=contact.point;remaining-=contact.distance;
    if(hit.kind==='travel' || !hit.blocked || !normal || current.sectorId!==hit.sectorId)return current;
    if(hit.kind==='wall') {
      const opening=portalOpening(scene,hit.wall);
      if(opening && hit.z>opening.floor+scene.epsilon && hit.z<opening.ceiling-scene.epsilon)return current; // ambiguous portal corner
    }
    contacts=contacts.filter(contact=>touchesContact(scene,current,contact));
    contacts.push({...hit,normal});
    // Retain simultaneous contacts so projecting against a second wall cannot
    // steer back through the first. Two planes allow motion along their crease.
    const constraints=[];
    for(const contact of contacts) {
      let n=scale3(contact.normal,1/Math.hypot(contact.normal.x,contact.normal.y,contact.normal.z));
      for(const q of constraints)n=sub3(n,scale3(q,dot3(n,q)));
      const norm=Math.hypot(n.x,n.y,n.z);if(norm>1e-10)constraints.push(scale3(n,1/norm));
    }
    let parallel={...d};for(const q of constraints)parallel=sub3(parallel,scale3(q,dot3(parallel,q)));
    const speed=Math.hypot(parallel.x,parallel.y,parallel.z);
    if(speed<1e-10)return current; // head-on or fully constrained corner
    // Direction comes from the projection; speed stays unchanged. Spend only
    // the untravelled distance of this frame, rather than adding a full step.
    d=scale3(parallel,1/speed);
  }
  return current;
}

const dot3=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
const scale3=(p,s)=>({x:p.x*s,y:p.y*s,z:p.z*s});
const sub3=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});

function touchesContact(scene,point,contact) {
  if(point.sectorId!==contact.sectorId)return false;
  const s=scene.sectors.get(point.sectorId),tolerance=scene.epsilon*32;
  if(contact.kind==='floor' || contact.kind==='ceiling')return Math.abs(point.z-s[contact.kind])<=tolerance;
  const edge=contact.wall;
  if(Math.abs(edge.n.x*point.x+edge.n.y*point.y-edge.c-edge.k*point.z)>tolerance*Math.hypot(1,edge.k))return false;
  const opening=portalOpening(scene,edge);
  if(opening && point.z>opening.floor+scene.epsilon && point.z<opening.ceiling-scene.epsilon)return false;
  const a=atHeight(edge.a,edge.av,point.z),b=atHeight(edge.b,edge.bv,point.z),dx=b.x-a.x,dy=b.y-a.y;
  const length=Math.hypot(dx,dy),along=(point.x-a.x)*dx+(point.y-a.y)*dy;
  return along>=-tolerance*length && along<=length*length+tolerance*length;
}

function cameraContact(scene,camera,d,hit,length,normal) {
  const point=t=>({...camera,x:camera.x+d.x*t,y:camera.y+d.y*t,z:camera.z+d.z*t,sectorId:hit.sectorId});
  if(hit.kind==='travel' && insideVolume(scene,point(length)))return {point:point(length),distance:length};
  const retreat=normal ? scene.epsilon*8*Math.hypot(normal.x,normal.y,normal.z)/Math.max(Math.abs(dot3(normal,d)),1e-15) : scene.epsilon*8;
  let lo=hit.entryDistance || 0,hi=Math.min(hit.distance,length);
  const t=hi-retreat;
  if(t>=lo && insideVolume(scene,point(t)))return {point:point(t),distance:t};
  // Grazing hits or a very short portal interval can put a ray-relative retreat
  // behind the entry wall. Find a safe point inside the actual hit sector.
  const inset={...scene,epsilon:scene.epsilon*4};
  if(!insideVolume(inset,point(lo)))lo=(lo+hi)/2;
  if(!insideVolume(inset,point(lo)))return {point:camera,distance:0};
  for(let i=0;i<60 && hi-lo>scene.epsilon*.1;i++) {
    const mid=(lo+hi)/2;if(insideVolume(inset,point(mid)))lo=mid;else hi=mid;
  }
  return {point:point(lo),distance:lo};
}

export function insideVolume(scene,camera) {
  const s=scene.sectors.get(camera.sectorId);if(!s || camera.z<=s.floor+scene.epsilon || camera.z>=s.ceiling-scene.epsilon)return false;
  if(!scene.tilted)return insideSector(scene,camera.sectorId,camera);
  const sections={...scene,sectors:new Map([[s.id,{segments:s.segments.map(e=>({a:atHeight(e.a,e.av,camera.z),b:atHeight(e.b,e.bv,camera.z)}))}]])};
  return insideSector(sections,s.id,camera);
}

export function tracePlaneRay(scene,camera,d,{maxDistance=Infinity,includePortals=false,out={},selectedLineId=null,stopAtLineId=null}={}) {
  let id=camera.sectorId,after=0,touched=false;
  for(let step=0;step<=scene.count+1;step++) {
    const s=scene.sectors.get(id);if(!s)return null;
    let distance=Infinity,wall=null,kind=null,blocked=true;
    if(Math.abs(d.z)>1e-12) {
      const t=((d.z>0?s.ceiling:s.floor)-camera.z)/d.z;
      if(t>after+scene.epsilon){distance=t;kind=d.z>0?'ceiling':'floor';}
    }
    for(const edge of s.segments) {
      const denominator=edge.n.x*d.x+edge.n.y*d.y-edge.k*d.z;
      if(Math.abs(denominator)<1e-12)continue;
      const t=(edge.c+edge.k*camera.z-edge.n.x*camera.x-edge.n.y*camera.y)/denominator;
      if(t<=after+scene.epsilon || t>distance+scene.epsilon)continue;
      const z=camera.z+d.z*t;if(z<s.floor-scene.epsilon || z>s.ceiling+scene.epsilon)continue;
      const a=atHeight(edge.a,edge.av,z),b=atHeight(edge.b,edge.bv,z),dx=b.x-a.x,dy=b.y-a.y;
      const u=((camera.x+d.x*t-a.x)*dx+(camera.y+d.y*t-a.y)*dy)/(dx*dx+dy*dy);
      if(u<-1e-9 || u>1+1e-9)continue;
      const opening=portalOpening(scene,edge),solid=!opening || z<=opening.floor+scene.epsilon || z>=opening.ceiling-scene.epsilon;
      if(Math.abs(t-distance)<=scene.epsilon && blocked)continue;
      const corner=wall && Math.abs(t-distance)<=scene.epsilon && wall.portal!==edge.portal;
      distance=t;wall=edge;kind='wall';blocked=solid || corner;
    }
    if(!Number.isFinite(distance))return null;
    if(distance>maxDistance+scene.epsilon)return Object.assign(out,{kind:'travel',sectorId:id,distance:maxDistance,entryDistance:after,touched});
    if(distance>=maxDistance-scene.epsilon)return Object.assign(out,{kind,wall,blocked,sectorId:id,distance:Math.min(distance,maxDistance),entryDistance:after,touched,x:camera.x+d.x*distance,y:camera.y+d.y*distance,z:camera.z+d.z*distance});
    if(kind==='wall' && !blocked && !includePortals && wall.lineId!==stopAtLineId) {
      if(wall.lineId===selectedLineId)touched=true;
      after=distance;id=wall.portal;continue;
    }
    return Object.assign(out,{kind,sectorId:id,wall,blocked,distance,entryDistance:after,touched,x:camera.x+d.x*distance,y:camera.y+d.y*distance,z:camera.z+d.z*distance});
  }
  return null;
}

export function pickInteriorWall(scene,camera,x,y,width,height,{yaw=0,look=0,includePortals=false,selectedLineId=null}={}) {
  const focal=width/(2*Math.tan(Math.PI/5)),across=(x-width/2)/focal;
  const d={x:Math.cos(yaw)-Math.sin(yaw)*across,y:Math.sin(yaw)+Math.cos(yaw)*across,z:(height/2+look*height-y)/focal};
  const hit=tracePlaneRay(scene,camera,d,{includePortals,stopAtLineId:selectedLineId});return hit?.kind==='wall'?hit:null;
}

export function renderPortalFrame(scene,camera,pixels,width,height,{yaw=0,look=0,fov=Math.PI/2.5,selectedLineId=null}={}) {
  const focal=width/(2*Math.tan(fov/2)),horizon=height/2+look*height;
  const forward={x:Math.cos(yaw),y:Math.sin(yaw)},right={x:-forward.y,y:forward.x};
  const hit={};
  for(let x=0;x<width;x++) {
    const across=(x+.5-width/2)/focal;
    const direction={x:forward.x+right.x*across,y:forward.y+right.y*across};
    const slices=scene.tilted?null:traceVisibilityRay(scene,camera,direction).slices;
    for(let y=0;y<height;y++) {
      const pixel=(y*width+x)*4;
      const h=traceHeightRay(scene,camera,direction,(horizon-y-.5)/focal,slices,hit,selectedLineId);
      let r=9,g=14,b=22;
      if(h) {
        const tint=(h.sectorId*47)%55;
        let shade=1;
        if(h.kind==='wall') {
          const edge=h.wall,eX=edge.b.x-edge.a.x,eY=edge.b.y-edge.a.y,len=Math.hypot(eX,eY);
          const along=((h.x-edge.a.x)*eX+(h.y-edge.a.y)*eY)/len;
          const row=Math.floor(h.z*2),u=along+(row%2)*.5;
          const mortar=(u-Math.floor(u)<.035 || h.z*2-Math.floor(h.z*2)<.035);
          shade=(.68+.32*Math.abs(eX)/len)*(mortar?.55:1);
          r=160+tint;g=157+tint*.3;b=137-tint*.3;
        } else {
          const tile=(Math.floor(h.x)+Math.floor(h.y))&1;
          shade=tile?.84:1;
          if(h.kind==='floor') {r=64+tint*.3;g=88+tint*.35;b=97+tint*.3;}
          else {r=111+tint*.3;g=117+tint*.2;b=123+tint*.2;}
          const grid=Math.min(h.x-Math.floor(h.x),h.y-Math.floor(h.y))<.018;
          if(grid) shade*=.6;
        }
        shade*=.25+.75/(1+h.distance*.045);
        r*=shade;g*=shade;b*=shade;
        if(h.touched || (h.kind==='wall' && h.wall.lineId===selectedLineId)){r=r*.6+75;g=g*.6+40;b*=.5;}
      }
      pixels[pixel]=r;pixels[pixel+1]=g;pixels[pixel+2]=b;pixels[pixel+3]=255;
    }
  }
}
