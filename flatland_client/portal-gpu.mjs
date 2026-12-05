import {portalDrawList,sectorMesh,bodyMesh,bodySectors,cameraNear,STRIDE,CLIP_LIMIT} from './portal-mesh.mjs';
import {botColor} from './bot-render.mjs';

const vertexSource=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
layout(location=3) in vec2 uv;
layout(location=4) in float material;
layout(location=5) in float lineId;
uniform vec3 camera;
uniform vec4 projection; // cos(yaw), sin(yaw), tan(fov/2), aspect
uniform float look;
uniform float nearDistance;
uniform int portalPass; // 1: portal depth, 2: clear depth inside its stencil
out vec3 worldPosition;out vec3 surfaceNormal;out vec3 surfaceColor;out vec2 textureUV;
flat out int kind;flat out int wallLine;
void main(){
 vec3 p=position-camera;
 float depth=dot(p.xy,projection.xy),side=dot(p.xy,vec2(-projection.y,projection.x));
 gl_Position=vec4(side/projection.z,p.z*projection.w/projection.z-2.0*look*depth,depth-2.0*nearDistance,depth);
 if(portalPass==1)gl_Position.z=max(gl_Position.z,-gl_Position.w);
 if(portalPass==2)gl_Position.z=gl_Position.w;
 worldPosition=position;surfaceNormal=normal;surfaceColor=color/255.0;textureUV=uv;kind=int(material);wallLine=int(lineId);
}`;
const fragmentSource=`#version 300 es
precision highp float;
in vec3 worldPosition;in vec3 surfaceNormal;in vec3 surfaceColor;in vec2 textureUV;
flat in int kind;flat in int wallLine;
uniform vec4 planes[${CLIP_LIMIT}];uniform int planeCount;
uniform vec3 windowEdges[${CLIP_LIMIT}];uniform int edgeCount;
uniform vec2 viewport;uniform vec3 camera;uniform vec4 projection;
uniform int selectedLine;uniform int sectorId;uniform bool debug;
out vec4 result;
void main(){
 vec2 screen=gl_FragCoord.xy/viewport*2.0-1.0;
 for(int i=0;i<${CLIP_LIMIT};i++){if(i>=edgeCount)break;if(dot(windowEdges[i],vec3(screen,1)) < -0.000001)discard;}
 for(int i=0;i<${CLIP_LIMIT};i++){if(i>=planeCount)break;if(dot(planes[i],vec4(worldPosition,1)) < -0.00001)discard;}
 if(debug){result=vec4(float(sectorId+1)/255.0,kind==3?1.0:0.0,0,1);return;}
 float shade=1.0;
 if(kind==2){vec2 t=textureUV;float row=floor(t.y*2.0);float u=t.x+mod(row,2.0)*0.5;bool mortar=fract(u)<.035 || fract(t.y*2.0)<.035;shade=(.68+.32*abs(surfaceNormal.y))*(mortar?.55:1.0);}
 else if(kind<2){shade=mod(floor(textureUV.x)+floor(textureUV.y),2.0)>.5?.84:1.0;if(min(fract(textureUV.x),fract(textureUV.y))<.018)shade*=.6;}
 else shade=surfaceNormal.z>.5?1.0:.65+.25*max(0.0,dot(surfaceNormal.xy,vec2(-.6,-.8)));
 float depth=dot(worldPosition.xy-camera.xy,projection.xy);shade*=.25+.75/(1.0+depth*.045);
 vec3 rgb=surfaceColor*shade;
 if(kind==2 && wallLine==selectedLine)rgb=rgb*vec3(.6,.6,.5)+vec3(75.0,40.0,0)/255.0;
 result=vec4(rgb,1);
}`;

export class PortalGPU {
  constructor(canvas) {
    this.canvas=canvas;
    this.gl=canvas.getContext('webgl2',{alpha:false,antialias:false,stencil:true,preserveDrawingBuffer:true});
    if(!this.gl || typeof this.gl.createShader!=='function')throw new Error('WebGL 2 is unavailable');
    if(this.gl.getParameter(this.gl.STENCIL_BITS)<8)throw new Error('GPU stencil buffer is unavailable');
    this.meshes=new Map();this.lost=false;
    this.onLost=e=>{e.preventDefault();this.lost=true;};
    this.onRestore=()=>{try{this.meshes.clear();this.scene=null;this.init();this.lost=false;}catch(e){this.error=e.message;}};
    canvas.addEventListener('webglcontextlost',this.onLost);canvas.addEventListener('webglcontextrestored',this.onRestore);
    this.init();
  }
  init() {
    const gl=this.gl;
    const shader=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(s);gl.deleteShader(s);throw new Error(error);}return s;};
    const vs=shader(gl.VERTEX_SHADER,vertexSource),fs=shader(gl.FRAGMENT_SHADER,fragmentSource),program=gl.createProgram();
    gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
    this.program=program;this.uniforms={};
    for(const name of ['camera','projection','look','nearDistance','portalPass','planes','planeCount','windowEdges','edgeCount','viewport','selectedLine','sectorId','debug'])this.uniforms[name]=gl.getUniformLocation(program,name);
    this.vao=gl.createVertexArray();this.dynamic=gl.createBuffer();this.openings=gl.createBuffer();
    gl.disable(gl.CULL_FACE);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
  }
  bind(buffer) {
    const gl=this.gl;gl.bindVertexArray(this.vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    let offset=0;for(const [i,size] of [3,3,3,2,1,1].entries()){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,size,gl.FLOAT,false,STRIDE*4,offset*4);offset+=size;}
  }
  updateScene(scene) {
    const gl=this.gl;for(const mesh of this.meshes.values())gl.deleteBuffer(mesh.buffer);this.meshes.clear();
    for(const sector of scene.sectors.values()) {
      const vertices=sectorMesh(scene,sector),buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
      this.meshes.set(sector.id,{buffer,count:vertices.length/STRIDE});
    }
    this.scene=scene;
  }
  render(scene,camera,{yaw=0,look=0,fov=Math.PI/2.5,bots=[],selectedLineId=null,debug=false}={}) {
    if(this.lost || this.gl.isContextLost())throw new Error('GPU context is temporarily unavailable');
    const gl=this.gl,u=this.uniforms,width=this.canvas.width,height=this.canvas.height,start=performance.now();
    if(this.scene!==scene)this.updateScene(scene);
    const jobs=portalDrawList(scene,camera,{yaw,look,fov,aspect:width/height,near:1e-7});
    const bodies=bots.filter(b=>!b.invalid).map(bot=>({vertices:bodyMesh(scene,bot,botColor(bot)),sectors:bodySectors(scene,bot)}));
    const all=new Float32Array(bodies.reduce((sum,b)=>sum+b.vertices.length,0));let offset=0;
    for(const body of bodies){body.first=offset/STRIDE;body.count=body.vertices.length/STRIDE;all.set(body.vertices,offset);offset+=body.vertices.length;}
    gl.bindBuffer(gl.ARRAY_BUFFER,this.dynamic);gl.bufferData(gl.ARRAY_BUFFER,all,gl.DYNAMIC_DRAW);
    const openings=[];
    for(const job of jobs)if(job.opening){job.first=openings.length/STRIDE;for(let i=1;i<job.opening.length-1;i++)for(const p of [job.opening[0],job.opening[i],job.opening[i+1]])openings.push(p.x,p.y,p.z,0,0,1,0,0,0,0,0,0,-1);job.count=openings.length/STRIDE-job.first;}
    gl.bindBuffer(gl.ARRAY_BUFFER,this.openings);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(openings),gl.DYNAMIC_DRAW);
    gl.viewport(0,0,width,height);gl.clearColor(9/255,14/255,22/255,1);gl.stencilMask(255);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT|gl.STENCIL_BUFFER_BIT);gl.useProgram(this.program);gl.enable(gl.STENCIL_TEST);
    gl.uniform3f(u.camera,camera.x,camera.y,camera.z);gl.uniform4f(u.projection,Math.cos(yaw),Math.sin(yaw),Math.tan(fov/2),width/height);gl.uniform1f(u.look,look);
    gl.uniform1f(u.nearDistance,cameraNear(scene,camera));
    gl.uniform2f(u.viewport,width,height);gl.uniform1i(u.selectedLine,selectedLineId ?? -1);gl.uniform1i(u.debug,debug?1:0);
    let calls=0;
    const clip=job=>{
      const edges=job.window.map((a,i)=>{const b=job.window[(i+1)%job.window.length];return [a.y-b.y,b.x-a.x,a.x*b.y-a.y*b.x];});
      gl.uniform1i(u.planeCount,job.planes.length);if(job.planes.length)gl.uniform4fv(u.planes,new Float32Array(job.planes.flat()));
      gl.uniform1i(u.edgeCount,edges.length);gl.uniform3fv(u.windowEdges,new Float32Array(edges.flat()));gl.uniform1i(u.sectorId,job.sectorId);
    };
    const opening=(job,pass)=>{gl.uniform1i(u.portalPass,pass);this.bind(this.openings);gl.drawArrays(gl.TRIANGLES,job.first,job.count);calls++;};
    const draw=(job,level)=>{
      clip(job);gl.uniform1i(u.portalPass,0);gl.stencilFunc(gl.EQUAL,level,255);gl.stencilOp(gl.KEEP,gl.KEEP,gl.KEEP);
      const mesh=this.meshes.get(job.sectorId);this.bind(mesh.buffer);gl.drawArrays(gl.TRIANGLES,0,mesh.count);calls++;
      this.bind(this.dynamic);for(const body of bodies)if(body.sectors.has(job.sectorId)){gl.drawArrays(gl.TRIANGLES,body.first,body.count);calls++;}
      for(const child of job.children) {
        clip(child);gl.colorMask(false,false,false,false);gl.depthMask(false);gl.stencilFunc(gl.EQUAL,level,255);gl.stencilOp(gl.KEEP,gl.KEEP,gl.INCR);
        opening(child,1);
        // Replace geometry beyond this opening, rather than letting an
        // overlapping parent's far wall incorrectly occlude the child room.
        gl.stencilFunc(gl.EQUAL,level+1,255);gl.stencilOp(gl.KEEP,gl.KEEP,gl.KEEP);gl.depthMask(true);gl.depthFunc(gl.ALWAYS);opening(child,2);
        gl.colorMask(true,true,true,true);gl.depthFunc(gl.LEQUAL);draw(child,level+1);
        clip(child);gl.colorMask(false,false,false,false);gl.depthFunc(gl.ALWAYS);opening(child,1);
        // Restore the portal's depth to keep farther sibling openings from
        // replacing the first sector entered along the same screen ray.
        gl.depthMask(false);gl.stencilOp(gl.KEEP,gl.KEEP,gl.DECR);opening(child,1);
        gl.depthMask(true);gl.colorMask(true,true,true,true);gl.depthFunc(gl.LEQUAL);gl.stencilFunc(gl.EQUAL,level,255);gl.stencilOp(gl.KEEP,gl.KEEP,gl.KEEP);
      }
    };
    if(jobs.length)draw(jobs[0],0);gl.disable(gl.STENCIL_TEST);
    this.stats={jobs:jobs.length,calls,submitMs:performance.now()-start};
    return this.stats;
  }
  readPixels(){const gl=this.gl,pixels=new Uint8Array(this.canvas.width*this.canvas.height*4);gl.readPixels(0,0,this.canvas.width,this.canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;}
  dispose(){const gl=this.gl;for(const m of this.meshes.values())gl.deleteBuffer(m.buffer);gl.deleteBuffer(this.dynamic);gl.deleteBuffer(this.openings);gl.deleteVertexArray(this.vao);gl.deleteProgram(this.program);this.canvas.removeEventListener('webglcontextlost',this.onLost);this.canvas.removeEventListener('webglcontextrestored',this.onRestore);}
}
