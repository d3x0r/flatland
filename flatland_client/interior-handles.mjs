import {atHeight,tracePlaneRay} from './portal3d.mjs';

const focal=640/(2*Math.tan(Math.PI/5));
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});
export function projectInteriorPoint(camera,p,yaw=0,look=0) {
  const dx=p.x-camera.x,dy=p.y-camera.y,depth=dx*Math.cos(yaw)+dy*Math.sin(yaw);
  if(depth<=1e-5)return null;
  return {x:320+focal*(-dx*Math.sin(yaw)+dy*Math.cos(yaw))/depth,y:200+look*400-focal*(p.z-camera.z)/depth,depth};
}

// Only expose the selected wall's topology. Coincident unjoined surfaces are
// never candidates, and portal rays occlude handles just like rendered faces.
export function interiorHandles(scene,camera,selected,{yaw=0,look=0}={}) {
  if(!selected || !camera)return {points:[],segments:[]};
  let wall,sector;
  for(const s of scene.sectors.values()) {
    const found=s.segments.find(e=>e.id===selected.wid && e.lineId===selected.lineId);
    if(found){wall=found;sector=s;break;}
  }
  if(!wall)return {points:[],segments:[]};
  const points=[],segments=[],corners=[];
  const visible=p=>{
    const d={x:p.x-camera.x,y:p.y-camera.y,z:p.z-camera.z};
    const hit=tracePlaneRay(scene,camera,d,{maxDistance:1});
    return hit && hit.distance>=1-scene.epsilon*16 &&
      (hit.sectorId===sector.id || hit.wall?.lineId===wall.lineId || hit.wall?.portal===sector.id);
  };
  const base={wid:wall.id,lineId:wall.lineId};
  for(const end of [false,true])for(const level of ['floor','ceiling']) {
    const z=sector[level],p={...atHeight(end?wall.b:wall.a,end?wall.bv:wall.av,z),z};
    const handle={...base,kind:'corner',end,level,p},screen=projectInteriorPoint(camera,p,yaw,look);
    corners.push(handle);
    if(screen && screen.x>=-8 && screen.x<=648 && screen.y>=-8 && screen.y<=408 && visible(p))points.push({...handle,screen});
  }
  const edges=[
    {kind:'junction',end:false,a:corners[0].p,b:corners[1].p},
    {kind:'junction',end:true,a:corners[2].p,b:corners[3].p},
    {kind:'rim',level:'floor',a:corners[0].p,b:corners[2].p},
    {kind:'rim',level:'ceiling',a:corners[1].p,b:corners[3].p}
  ];
  for(const edge of edges)for(let i=0;i<32;i++) {
    const a=mix(edge.a,edge.b,i/32),b=mix(edge.a,edge.b,(i+1)/32);
    const sa=projectInteriorPoint(camera,a,yaw,look),sb=projectInteriorPoint(camera,b,yaw,look);
    if(!sa || !sb || Math.max(sa.x,sb.x)<0 || Math.min(sa.x,sb.x)>640 || Math.max(sa.y,sb.y)<0 || Math.min(sa.y,sb.y)>400)continue;
    if(visible(a)&&visible(b))segments.push({...base,kind:edge.kind,end:edge.end,level:edge.level,a,b,sa,sb});
  }
  return {points,segments};
}

export function pickInteriorHandle(handles,p) {
  let best=null,distance=10;
  for(const point of handles.points) {
    const d=Math.hypot(p.x-point.screen.x,p.y-point.screen.y);
    if(d<distance){best=point;distance=d;}
  }
  if(best)return best;
  distance=7;
  for(const edge of handles.segments) {
    const dx=edge.sb.x-edge.sa.x,dy=edge.sb.y-edge.sa.y,den=dx*dx+dy*dy;
    const t=den?Math.max(0,Math.min(1,((p.x-edge.sa.x)*dx+(p.y-edge.sa.y)*dy)/den)):0;
    const d=Math.hypot(p.x-edge.sa.x-t*dx,p.y-edge.sa.y-t*dy);
    // Perspective-correct interpolation along the world segment.
    const u=t*edge.sa.depth/((1-t)*edge.sb.depth+t*edge.sa.depth);
    if(d<distance){best={...edge,p:mix(edge.a,edge.b,u)};distance=d;}
  }
  return best;
}

export class HandleDrag {
  constructor(handle,camera,pointer,{yaw=0,look=0,height=false}={}) {
    this.handle=handle;this.camera={...camera};this.yaw=yaw;this.horizon=200+look*400;
    this.height=height && handle.kind!=='junction';this.start={...pointer};this.pointer={...pointer};
    this.sent={x:0,y:0,z:0};this.moved=false;
    this.scale=Math.max(.25,projectInteriorPoint(camera,handle.p,yaw,look).depth)/focal;
    this.horizontal=handle.kind!=='junction' && Math.abs(handle.p.z-camera.z)>.1 && Math.abs(pointer.y-this.horizon)>10;
  }
  move(pointer){this.pointer={...pointer};if(Math.hypot(pointer.x-this.start.x,pointer.y-this.start.y)>4)this.moved=true;}
  floorPoint(p) {
    const sign=Math.sign(this.start.y-this.horizon),y=this.horizon+sign*Math.max(10,sign*(p.y-this.horizon));
    const depth=(this.handle.p.z-this.camera.z)*focal/(this.horizon-y),across=(p.x-320)/focal;
    return {x:depth*(Math.cos(this.yaw)-Math.sin(this.yaw)*across),y:depth*(Math.sin(this.yaw)+Math.cos(this.yaw)*across)};
  }
  take() {
    if(!this.moved)return null;
    let x=0,y=0,z=0;
    if(this.height)z=(this.start.y-this.pointer.y)*this.scale;
    else if(this.horizontal) {
      const a=this.floorPoint(this.start),b=this.floorPoint(this.pointer);x=b.x-a.x;y=b.y-a.y;
    } else {
      const right=(this.pointer.x-this.start.x)*this.scale,forward=(this.start.y-this.pointer.y)*this.scale;
      x=-Math.sin(this.yaw)*right+Math.cos(this.yaw)*forward;y=Math.cos(this.yaw)*right+Math.sin(this.yaw)*forward;
    }
    const dx=x-this.sent.x,dy=y-this.sent.y,dz=z-this.sent.z,length=Math.hypot(dx,dy,dz);
    if(length<1e-9)return null;
    const fraction=Math.min(1,500/length);this.sent.x+=dx*fraction;this.sent.y+=dy*fraction;this.sent.z+=dz*fraction;
    const {wid,lineId,kind,end,level}=this.handle;
    return {op:'editHandle3D',wid,lineId,kind,end,level,dx:dx*fraction,dy:dy*fraction,dz:dz*fraction};
  }
}
