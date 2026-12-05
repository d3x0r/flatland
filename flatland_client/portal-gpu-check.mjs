import {World} from './flatland.classes.mjs';
import {buildPortalScene,tracePlaneRay,renderPortalFrame} from './portal3d.mjs';
import {PortalGPU} from './portal-gpu.mjs';
import {renderPortalBots} from './bot-render.mjs';
import {portalDrawList,bodySectors} from './portal-mesh.mjs';
const result=document.getElementById('result'),canvas=document.getElementById('view');
const assert=(test,message)=>{if(!test)throw new Error(message);};
function fixture(polygons,joins=[]) {
  let count=0;const sectors=new Map();
  for(const [id,polygon] of polygons.entries()) {
    const segments=polygon.map(([x,y],i)=>{const [bx,by]=polygon[(i+1)%polygon.length],length=Math.hypot(bx-x,by-y),n={x:-(by-y)/length,y:(bx-x)/length};return {id:count,lineId:count++,sectorId:id,a:{x,y},b:{x:bx,y:by},av:{x:0,y:0},bv:{x:0,y:0},n,c:n.x*x+n.y*y,k:0,portal:null};});
    sectors.set(id,{id,floor:0,ceiling:3,segments});
  }
  for(const [a,ae,b,be] of joins){sectors.get(a).segments[ae].portal=b;sectors.get(b).segments[be].portal=a;}
  return {sectors,count,epsilon:1e-8,tilted:false};
}
const box=(x,y)=>[[x,y],[x+10,y],[x+10,y+10],[x,y+10]];
document.getElementById('run').onclick=async()=>{
  let gpu;const reports=[];
  try {
    gpu=new PortalGPU(canvas);
    const check=(name,scene,camera,options={})=>{
      gpu.render(scene,camera,{...options,debug:true});const pixels=gpu.readPixels(),focal=640/(2*Math.tan(Math.PI/5)),yaw=options.yaw||0,look=options.look||0;
      let count=0,mismatch=0;
      for(let y=9;y<400;y+=11)for(let x=9;x<640;x+=11) {
        const across=(x+.5-320)/focal,d={x:Math.cos(yaw)-Math.sin(yaw)*across,y:Math.sin(yaw)+Math.cos(yaw)*across,z:(200+look*400-y-.5)/focal};
        const hit=tracePlaneRay(scene,camera,d);if(!hit)continue;
        count++;if(pixels[((399-y)*640+x)*4]!==hit.sectorId+1)mismatch++;
      }
      assert(count>100 && mismatch/count<.01,`${name}: ${mismatch}/${count} sector mismatches`);
      reports.push(`${name}: ${count-mismatch}/${count} sampled pixels match CPU sector visibility`);
    };
    const w=new World();w.createSquareSector(0,0);w.walls[3].addConnectedSector(5);w.createSquareSector(0,0);
    w.setSectorHeights(0,0,4);w.setSectorHeights(1,.75,3);w.setSectorHeights(2,-10,20);
    let scene=buildPortalScene(w),camera={x:0,y:0,z:1.5,sectorId:0};
    check('Raised portal and overlapping unjoined sector',scene,camera);
    w.walls[3].line.planeTilt=.12;scene=buildPortalScene(w);
    check('Tilted opening',scene,camera,{look:.18,yaw:.2});
    check('Tilted opening from other side',scene,{x:7,y:0,z:1.6,sectorId:1},{yaw:Math.PI,look:-.1});
    const cycles=fixture([box(0,0),box(10,0),box(0,10),box(10,10)],[[0,1,1,3],[0,2,2,0],[1,2,3,0],[2,1,3,3]]);
    const cycleCamera={x:5,y:5,z:1.5,sectorId:0},cycleOptions={yaw:Math.PI/4};
    const jobs=portalDrawList(cycles,cycleCamera,cycleOptions);assert(jobs.filter(j=>j.sectorId===3).length>=2,'Both portal paths must survive');
    check('Two separate portal paths and cycle',cycles,cycleCamera,cycleOptions);
    check('Concave sector',fixture([[[0,0],[10,0],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10]]]),{x:1,y:8,z:1.5,sectorId:0},{yaw:-.8});
    check('Joined room overlapping a parent concavity',fixture([[[0,0],[10,0],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10]],[[3,3],[9,3],[9,10],[3,10]]],[[0,5,1,3]]),{x:1,y:8,z:1.5,sectorId:0});
    const entry=scene.sectors.get(0).segments.find(e=>e.portal===1);
    check('Camera close to opening',scene,{x:(entry.c+entry.k*1.5)/entry.n.x-.0001,y:0,z:1.5,sectorId:0});
    check('Camera pressed against solid wall',scene,{x:-4.99999,y:0,z:1.5,sectorId:0},{yaw:Math.PI});
    const edge=scene.sectors.get(1).segments.find(e=>e.portal===0),floor=scene.sectors.get(1).floor;
    const x=(edge.c+edge.k*(floor+.35))/edge.n.x;
    const bot={id:1,pose:{x:x+.03,y:0,yaw:0,sectorId:1},radius:.2};
    assert(bodySectors(scene,bot).has(0),'Straddling bot must also render in adjacent sector');
    for(const [name,eye] of [['straddling bot',camera],['reverse straddling bot',{x:7,y:0,z:1.6,sectorId:1}]]) {
      const options={yaw:eye.sectorId===1?Math.PI:0,bots:[bot]};
      gpu.render(scene,eye,{...options,debug:true});const actual=gpu.readPixels(),expected=new Uint8ClampedArray(640*400*4);
      renderPortalBots(scene,eye,expected,640,400,options);let visible=0,diff=0;
      for(let y=0;y<400;y++)for(let x=0;x<640;x++){const a=actual[((399-y)*640+x)*4+1]===255,b=expected[(y*640+x)*4+3]===255;if(b)visible++;if(a!==b)diff++;}
      assert(visible>50 && diff/visible<.08,`${name}: ${diff}/${visible} silhouette differences`);reports.push(`${name}: visible from both sectors (${diff}/${visible} faceted-edge differences)`);
    }
    const start=performance.now();for(let i=0;i<20;i++)gpu.render(scene,camera,{yaw:i*.001,bots:[bot]});gpu.gl.finish();
    const gpuMs=(performance.now()-start)/20;
    const cpuPixels=new Uint8ClampedArray(640*400*4),cpuStart=performance.now();for(let i=0;i<5;i++)renderPortalFrame(scene,camera,cpuPixels,640,400,{yaw:i*.001});
    reports.push(`Full-resolution timing (test browser): GPU ${gpuMs.toFixed(2)} ms/frame, CPU ${((performance.now()-cpuStart)/5).toFixed(2)} ms/frame`);
    result.textContent='PASS\n'+reports.join('\n');
  }catch(e){result.textContent='FAIL\n'+reports.join('\n')+'\n'+e.stack;}
  finally{gpu?.dispose();}
};
