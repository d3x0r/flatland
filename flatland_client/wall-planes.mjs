const dot=(a,b)=>a.x*b.x+a.y*b.y;
const cross=(a,b)=>a.x*b.y-a.y*b.x;
const sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y});
export const atHeight=(p,v,z)=>({x:p.x+v.x*z,y:p.y+v.y*z});

export function wallPlane(line) {
  const length=Math.hypot(line.r.n.x,line.r.n.y);
  if(!length) throw new Error('A wall has zero direction.');
  const n={x:-line.r.n.y/length,y:line.r.n.x/length};
  return {n,c:dot(n,line.r.o),k:line.planeTilt || 0};
}

export function junctions(world) {
  const seen=new Set(),groups=[];
  for(const first of world.walls) if(first) for(const end of [false,true]) {
    if(seen.has(first.id+':'+end))continue;
    const queue=[[first,end]],members=[],lines=new Set();
    while(queue.length) {
      const [wall,end]=queue.pop(),key=wall.id+':'+end;
      if(seen.has(key))continue;seen.add(key);members.push([wall,end]);lines.add(wall.line);
      const other=end?wall.end:wall.start;
      if(other)queue.push([other,end?wall.end_at_end:wall.start_at_end]);
      if(wall.into)queue.push([wall.into,end]);
    }
    groups.push({members,lines:[...lines]});
  }
  return groups;
}

function basis(lines) {
  let pair=[0,-1],best=1e-9;
  for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++) {
    const d=Math.abs(cross(wallPlane(lines[i]).n,wallPlane(lines[j]).n));
    if(d>best){best=d;pair=[i,j];}
  }
  return pair;
}
function solvePair(a,b,ka,kb) {
  const d=cross(a,b);return {x:(ka*b.y-a.y*kb)/d,y:(a.x*kb-ka*b.x)/d};
}

// Move the selected supporting plane and its connected collinear fragments.
// A virtual split point has no unique intersection of two supporting lines;
// treating each half as a separate wall.move() would collapse that endpoint.
export function shiftPlane(world,selected,shift) {
  if(Math.abs(shift)<1e-12)return;
  const groups=junctions(world),plane=wallPlane(selected),moving=new Set([selected]);
  let changed;
  do {
    changed=false;
    for(const group of groups)if(group.lines.some(line=>moving.has(line)))for(const line of group.lines) {
      const p=wallPlane(line),alignment=dot(p.n,plane.n);
      if(!moving.has(line) && Math.abs(Math.abs(alignment)-1)<1e-9 && Math.abs(p.c-alignment*plane.c)<1e-7){moving.add(line);changed=true;}
    }
  }while(changed);
  const endpoints=new Map();
  for(const group of groups) {
    const [wall,end]=group.members[0],point=end?wall.to:wall.from;
    const move=group.lines.some(line=>moving.has(line));
    const p={x:point.x+(move?plane.n.x*shift:0),y:point.y+(move?plane.n.y*shift:0)};
    for(const [wall,end] of group.members) {
      let ends=endpoints.get(wall.line);if(!ends)endpoints.set(wall.line,ends=[]);
      ends[end?1:0]=p;
    }
  }
  for(const [line,[a,b]] of endpoints) {
    const span=line.to-line.from;
    if(!span)throw new Error('The edit would collapse a wall.');
    line.r.n.x=(b.x-a.x)/span;line.r.n.y=(b.y-a.y)/span;
    line.r.o.x=a.x-line.r.n.x*line.from;line.r.o.y=a.y-line.r.n.y*line.from;
  }
}

// Rotate about a vertical world-space axis. Shared topology supplies one
// endpoint per junction, including virtual splits in the same supporting
// plane. Neighbours reshape to meet those endpoints; no disconnected room
// is selected merely because its coordinates coincide.
export function rotatePlane(world,selected,angle,pivot) {
  const groups=junctions(world),plane=wallPlane(selected),moving=new Set([selected]);
  let changed;
  do {
    changed=false;
    for(const group of groups)if(group.lines.some(line=>moving.has(line)))for(const line of group.lines) {
      const p=wallPlane(line),alignment=dot(p.n,plane.n);
      if(!moving.has(line) && Math.abs(Math.abs(alignment)-1)<1e-9 &&
        Math.abs(p.c-alignment*plane.c)<1e-7 && Math.abs(p.k-alignment*plane.k)<1e-9) {
        moving.add(line);changed=true;
      }
    }
  }while(changed);
  const fixed=[...moving].map(line=>({line,value:wallPlane(line).k}));
  const endpoints=new Map(),c=Math.cos(angle),s=Math.sin(angle);
  for(const group of groups) {
    const [wall,end]=group.members[0],point=end?wall.to:wall.from;
    const x=point.x-pivot.x,y=point.y-pivot.y;
    const p=group.lines.some(line=>moving.has(line))?
      {x:pivot.x+c*x-s*y,y:pivot.y+s*x+c*y}:{x:point.x,y:point.y};
    for(const [wall,end] of group.members) {
      let ends=endpoints.get(wall.line);if(!ends)endpoints.set(wall.line,ends=[]);
      ends[end?1:0]=p;
    }
  }
  for(const [line,[a,b]] of endpoints) {
    const span=line.to-line.from;
    if(!span)throw new Error('The edit would collapse a wall.');
    line.r.n.x=(b.x-a.x)/span;line.r.n.y=(b.y-a.y)/span;
    line.r.o.x=a.x-line.r.n.x*line.from;line.r.o.y=a.y-line.r.n.y*line.from;
  }
  // Yaw preserves the selected planes' inclination. Existing leaning
  // neighbours may need their slopes reconciled at multi-wall junctions.
  solveTilts(world,null,0,fixed);
}

// Project the old slopes onto the junction constraints, with the selected
// plane fixed to the requested tilt. Redundant rows are removed by orthogonal
// projection. Two-wall corners need no propagation; multi-sector vertices do.
export function solveTilts(world,selected=null,target=0,fixed=[]) {
  const lines=world.lines.filter(Boolean),index=new Map(lines.map((line,i)=>[line,i]));
  const old=lines.map(line=>line.planeTilt || 0),rows=[];
  for(const group of junctions(world)) {
    const [ai,bi]=basis(group.lines),a=group.lines[ai],pa=wallPlane(a);
    for(const line of group.lines) {
      if(line===a || line===group.lines[bi])continue;
      const row=new Array(lines.length).fill(0),p=wallPlane(line);row[index.get(line)]=1;
      if(bi<0)row[index.get(a)]-=dot(p.n,pa.n);
      else {
        const b=group.lines[bi],pb=wallPlane(b);
        row[index.get(a)]-=dot(p.n,solvePair(pa.n,pb.n,1,0));
        row[index.get(b)]-=dot(p.n,solvePair(pa.n,pb.n,0,1));
      }
      rows.push({row,rhs:-row.reduce((sum,x,i)=>sum+x*old[i],0)});
    }
  }
  if(selected){const row=new Array(lines.length).fill(0);row[index.get(selected)]=1;rows.push({row,rhs:target-old[index.get(selected)]});}
  for(const {line,value} of fixed) {
    const row=new Array(lines.length).fill(0);row[index.get(line)]=1;
    rows.push({row,rhs:value-old[index.get(line)]});
  }
  const orthogonal=[];
  for(const constraint of rows) {
    const row=constraint.row;let rhs=constraint.rhs;
    for(let pass=0;pass<2;pass++)for(const q of orthogonal) {
      const amount=row.reduce((sum,x,i)=>sum+x*q.row[i],0);
      for(let i=0;i<row.length;i++)row[i]-=amount*q.row[i];rhs-=amount*q.rhs;
    }
    const length=Math.hypot(...row);
    if(length<1e-9){if(Math.abs(rhs)>1e-7)throw new Error('This junction cannot support that tilt.');continue;}
    orthogonal.push({row:row.map(x=>x/length),rhs:rhs/length});
  }
  const result=old.map((value,i)=>value+orthogonal.reduce((sum,q)=>sum+q.row[i]*q.rhs,0));
  if(result.some(k=>!Number.isFinite(k)||Math.abs(k)>Math.tan(80*Math.PI/180))) throw new Error('The tilt would make a wall nearly horizontal.');
  lines.forEach((line,i)=>line.planeTilt=Math.abs(result[i])<1e-12?0:result[i]);
}

export function planeGeometry(world) {
  const points=new Map(),edges=new Map();
  for(const group of junctions(world)) {
    const [wall,end]=group.members[0],source=end?wall.to:wall.from,p={x:source.x,y:source.y};
    const [ai,bi]=basis(group.lines),a=wallPlane(group.lines[ai]);
    const v=bi<0 ? {x:a.n.x*a.k,y:a.n.y*a.k} : solvePair(a.n,wallPlane(group.lines[bi]).n,a.k,wallPlane(group.lines[bi]).k);
    for(const line of group.lines) {
      const plane=wallPlane(line);
      if(Math.abs(dot(plane.n,p)-plane.c)>1e-6 || Math.abs(dot(plane.n,v)-plane.k)>1e-7)throw new Error('Wall planes do not meet at a shared corner.');
    }
    for(const [wall,end] of group.members) {
      const actual=end?wall.to:wall.from;
      if(Math.hypot(actual.x-p.x,actual.y-p.y)>1e-6)throw new Error('Wall endpoints do not form a closed boundary.');
      points.set(wall.id+':'+end,{p,v});
    }
  }
  for(const wall of world.walls)if(wall) {
    const a=points.get(wall.id+':false'),b=points.get(wall.id+':true');
    edges.set(wall.id,{...wallPlane(wall.line),lineId:wall.line.id,a:a.p,b:b.p,av:a.v,bv:b.v});
  }
  return edges;
}

function roots(fn,lo,hi,result) {
  const c=fn(lo),plus=fn(lo+1),minus=fn(lo-1),a=(plus+minus)/2-c,b=(plus-minus)/2;
  const add=t=>{const z=lo+t;if(z>lo && z<hi && Number.isFinite(z))result.push(z);};
  if(Math.abs(a)<1e-10){if(Math.abs(b)>1e-10)add(-c/b);return;}
  const d=b*b-4*a*c;if(d<0)return;
  add((-b-Math.sqrt(d))/(2*a));add((-b+Math.sqrt(d))/(2*a));
}
const orientation=(a,b,c)=>cross(sub(b,a),sub(c,a));
function intersects(a,b,c,d) {
  const s=[orientation(a,b,c),orientation(a,b,d),orientation(c,d,a),orientation(c,d,b)];
  if(s[0]*s[1]>1e-12 || s[2]*s[3]>1e-12)return false;
  return Math.max(Math.min(a.x,b.x),Math.min(c.x,d.x))<=Math.min(Math.max(a.x,b.x),Math.max(c.x,d.x))+1e-8 &&
    Math.max(Math.min(a.y,b.y),Math.min(c.y,d.y))<=Math.min(Math.max(a.y,b.y),Math.max(c.y,d.y))+1e-8;
}

export function validateVolumes(world,reference=null) {
  const edges=planeGeometry(world);
  const oldEdges=reference?planeGeometry(reference):null;
  for(const sector of world.sectors)if(sector) {
    const vertices=[],end=[true];let wall=sector.wall;const seen=new Set();
    do {
      if(!wall || seen.has(wall.id))throw new Error('Broken sector boundary.');seen.add(wall.id);
      const edge=edges.get(wall.id);vertices.push(end[0]?{p:edge.a,v:edge.av}:{p:edge.b,v:edge.bv});wall=wall.next(end);
    }while(wall!==sector.wall);
    const lo=sector.floorHeight,hi=sector.ceilingHeight;
    if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo>=hi)throw new Error('Invalid sector heights.');
    const polygon=z=>vertices.map(({p,v})=>atHeight(p,v,z));
    const area=z=>{const p=polygon(z);return p.reduce((sum,a,i)=>sum+cross(a,p[(i+1)%p.length]),0);};
    const levels=[lo,hi];roots(area,lo,hi,levels);
    // Every topology change must pass a collinearity event. Test its roots as
    // well as intervals between them, rather than sampling a few heights.
    for(let i=0;i<vertices.length;i++)for(let j=i+1;j<vertices.length;j++)for(let k=j+1;k<vertices.length;k++)
      roots(z=>orientation(...[i,j,k].map(n=>atHeight(vertices[n].p,vertices[n].v,z))),lo,hi,levels);
    levels.sort((a,b)=>a-b);const samples=[...levels];for(let i=1;i<levels.length;i++)samples.push((levels[i-1]+levels[i])/2);
    let sign=0;
    if(oldEdges && reference.sectors[sector.id]) {
      const old=reference.sectors[sector.id],end=[true],points=[];let wall=old.wall;
      do{const edge=oldEdges.get(wall.id);points.push(atHeight(end[0]?edge.a:edge.b,end[0]?edge.av:edge.bv,old.floorHeight));wall=wall.next(end);}while(wall!==old.wall);
      sign=Math.sign(points.reduce((sum,p,i)=>sum+cross(p,points[(i+1)%points.length]),0));
    }
    for(const z of samples) {
      const p=polygon(z),a=area(z);
      if(Math.abs(a)<1e-8 || (sign && Math.sign(a)!==sign))throw new Error('The edit would collapse or invert a sector.');sign=Math.sign(a);
      for(let i=0;i<p.length;i++) {
        const next=(i+1)%p.length;
        if(Math.hypot(p[i].x-p[next].x,p[i].y-p[next].y)<1e-7)throw new Error('The edit would collapse a wall.');
        for(let j=i+1;j<p.length;j++)if(j!==next && (j+1)%p.length!==i && intersects(p[i],p[next],p[j],p[(j+1)%p.length]))
          throw new Error('The edit would make a sector cross itself.');
      }
    }
  }
  return edges;
}
