import {encodeWorld,decodeWorld} from './world-codec.mjs';
import {wallPlane,shiftPlane,rotatePlane,solveTilts,validateVolumes,planeGeometry,junctions} from '../flatland_client/wall-planes.mjs';

export function editInteriorWall(world,{wid,lineId,push=0,tilt=0,pivotZ=0,rotate=0,pivotX,pivotY}) {
  if(!world?.walls[wid] || world.walls[wid].line.id!==lineId)throw new Error('Select the wall again; its geometry has changed.');
  if(![push,tilt,pivotZ,rotate].every(Number.isFinite) || Math.abs(tilt)>45 || Math.abs(push)>1000 || Math.abs(rotate)>45 ||
    (rotate && (![pivotX,pivotY].every(Number.isFinite) || push || tilt)))throw new Error('Invalid wall adjustment.');
  const candidate=decodeWorld(encodeWorld(world)),wall=candidate.walls[wid];
  if(rotate) {
    rotatePlane(candidate,wall.line,rotate*Math.PI/180,{x:pivotX,y:pivotY});
    validateVolumes(candidate,world);commitGeometry(world,candidate);return;
  }
  const plane=wallPlane(wall.line),angle=Math.atan(plane.k)+tilt*Math.PI/180;
  if(Math.abs(angle)>80*Math.PI/180)throw new Error('Walls must remain less than 80° from vertical.');
  const target=Math.tan(angle),shift=push-(target-plane.k)*pivotZ;
  shiftPlane(candidate,wall.line,shift);
  solveTilts(candidate,wall.line,target);
  validateVolumes(candidate,world);
  commitGeometry(world,candidate);
}

function commitGeometry(world,candidate) {
  // Commit only after all sectors and all shared junctions have passed.
  for(const line of candidate.lines)if(line) {
    const live=world.lines[line.id];live.r.set(line.r);live.from=line.from;live.to=line.to;live.planeTilt=line.planeTilt;
  }
  for(const sector of world.sectors)if(sector) {
    sector.floorHeight=candidate.sectors[sector.id].floorHeight;
    sector.ceilingHeight=candidate.sectors[sector.id].ceilingHeight;sector.dirty=true;
  }
  world.on('topology');world.on('update');
}

// Handles identify topology, not coincident coordinates. A corner moves at
// one height while its opposite-height endpoint stays put; a junction edge
// translates at every height. Solve the resulting plane constraints globally.
export function editInteriorHandle(world,{wid,lineId,kind,end,level,dx=0,dy=0,dz=0}) {
  const source=world?.walls[wid];
  if(!source || source.line.id!==lineId)throw new Error('Select the wall again; its geometry has changed.');
  if(!['corner','junction','rim'].includes(kind) || (kind!=='rim' && typeof end!=='boolean') ||
    (kind!=='junction' && !['floor','ceiling'].includes(level)) ||
    ![dx,dy,dz].every(Number.isFinite) || Math.hypot(dx,dy,dz)>1000 ||
    (dz && (kind==='junction' || dx || dy)))throw new Error('Invalid intersection adjustment.');
  const candidate=decodeWorld(encodeWorld(world)),wall=candidate.walls[wid],sector=wall.sector;
  if(dz) {
    // Floors/ceilings are horizontal planes, so height edits move the whole
    // selected sector plane. Adjacent floors may still form portal steps.
    sector[level+'Height']+=dz;
  } else {
    const geometry=planeGeometry(candidate),groups=junctions(candidate),moving=new Map();
    for(const group of groups)if(group.members.some(([w,e])=>w===wall && (kind==='rim' || e===end))) {
      const [w,e]=group.members[0],edge=geometry.get(w.id),p=e?edge.b:edge.a,v=e?edge.bv:edge.av;
      const opposite=level==='floor'?sector.ceilingHeight:sector.floorHeight;
      const span=kind==='junction'?Infinity:sector[level+'Height']-opposite;
      moving.set(group,{p:{x:p.x+(kind==='junction'?dx:-opposite*dx/span),y:p.y+(kind==='junction'?dy:-opposite*dy/span)},
        v:{x:v.x+dx/span,y:v.y+dy/span}});
    }
    const endpoints=new Map();
    for(const group of groups) {
      const [w,e]=group.members[0],p=moving.get(group)?.p || (e?w.to:w.from);
      for(const [w,e] of group.members) {
        let ends=endpoints.get(w.line);if(!ends)endpoints.set(w.line,ends=[]);ends[e?1:0]=p;
      }
    }
    for(const [line,[a,b]] of endpoints) {
      const span=line.to-line.from;if(!span)throw new Error('The edit would collapse a wall.');
      line.r.n.x=(b.x-a.x)/span;line.r.n.y=(b.y-a.y)/span;
      line.r.o.x=a.x-line.r.n.x*line.from;line.r.o.y=a.y-line.r.n.y*line.from;
    }
    const fixed=[];
    for(const [group,{v}] of moving)for(const line of group.lines) {
      const {n}=wallPlane(line);fixed.push({line,value:n.x*v.x+n.y*v.y});
    }
    solveTilts(candidate,null,0,fixed);
    // Collinear virtual split points have no independent tangential slope.
    // Check the requested trajectory as well as general volume validity.
    const solved=planeGeometry(candidate);
    for(const [group,{p,v}] of moving)for(const [w,e] of group.members) {
      const edge=solved.get(w.id),actual=e?edge.bv:edge.av;
      if(Math.hypot(actual.x-v.x,actual.y-v.y)>1e-7)throw new Error('This straight split point cannot tilt independently; move its intersection edge instead.');
    }
  }
  validateVolumes(candidate,world);commitGeometry(world,candidate);
}

export function editSectorHeights(world,id,floor,ceiling) {
  const candidate=decodeWorld(encodeWorld(world));candidate.setSectorHeights(id,floor,ceiling);validateVolumes(candidate,world);
  world.setSectorHeights(id,floor,ceiling);
}

// Existing 2D operations reshape the Z=0 outline. Once a world has leaning
// planes, preflight those operations too, and reconcile their corner slopes.
// Keep live pool members (and their object-store identities) on commit.
export function editPlanarGeometry(world,action) {
  if(!world.lines.some(line=>line && Math.abs(line.planeTilt || 0)>1e-12))return action(world);
  const candidate=decodeWorld(encodeWorld(world));action(candidate);
  solveTilts(candidate);validateVolumes(candidate,world);
  const on=world.on,own=Object.hasOwn(world,'on');let result;
  world.on=function(event,data,...args) {
    if(typeof data!=='function' && (event==='update'||event==='topology'))return;
    return on.call(this,event,data,...args);
  };
  try {result=action(world);solveTilts(world);}
  finally {if(own)world.on=on;else delete world.on;}
  world.on('topology');world.on('update');return result;
}
