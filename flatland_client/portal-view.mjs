import {buildPortalScene,moveCamera,renderPortalFrame,insideVolume,pickInteriorWall,atHeight} from './portal3d.mjs';
import {WallDrag} from './wall-drag.mjs';
import {interiorHandles,pickInteriorHandle,HandleDrag} from './interior-handles.mjs';
import {drawMapBots,renderPortalBots} from './bot-render.mjs';
import {PortalGPU} from './portal-gpu.mjs';

export class PortalViewer {
  constructor({popups,parent,getWorld,sectorId,send,onClose,getBots=()=>[]}) {
    this.getBots=getBots;
    this.getWorld=getWorld;this.send=send;this.placing=true;this.camera=null;this.yaw=0;this.look=0;this.keys=new Set();
    this.popup=new popups.create('3D interior editor',parent);
    const content=this.popup.divContent;
    content.dataset.interiorEditor='true';
    content.style.cssText+=';background:#0a1019;color:#dae7ed;padding:10px;font:14px system-ui;';
    content.addEventListener('keydown',event=>event.stopPropagation());
    content.addEventListener('keyup',event=>event.stopPropagation());
    const controls=document.createElement('div');controls.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px';
    const button=(name,action)=>{const b=document.createElement('button');b.textContent=name;b.onclick=action;return b;};
    const label=(text,input)=>{const l=document.createElement('label');l.append(document.createTextNode(text+' '),input);return l;};
    this.sectors=document.createElement('select');this.sectors.setAttribute('aria-label','3D sector');
    this.floor=document.createElement('input');this.ceiling=document.createElement('input');
    for(const [input,name] of [[this.floor,'Sector floor height'],[this.ceiling,'Sector ceiling height']]) {
      input.type='number';input.step='0.25';input.style.width='65px';input.setAttribute('aria-label',name);
    }
    this.apply=button('Save heights',()=>{
      const floor=Number(this.floor.value),ceiling=Number(this.ceiling.value);
      if(!this.floor.value.trim() || !this.ceiling.value.trim() || !Number.isFinite(floor) || !Number.isFinite(ceiling) || floor>=ceiling) {
        this.status.textContent='Enter finite heights with the ceiling above the floor.';return;
      }
      this.send({op:'setSectorHeights',id:Number(this.sectors.value),floorHeight:floor,ceilingHeight:ceiling});
      this.status.textContent='Saving sector heights…';
    });
    const place=button('Place viewer',()=>{this.placing=true;this.keys.clear();this.fit();this.draw();});
    const level=button('Level view',()=>{this.look=0;this.draw();});
    const close=button('Close',()=>{this.dispose();onClose?.();});
    this.followFloor=document.createElement('input');this.followFloor.type='checkbox';this.followFloor.checked=true;
    controls.append(label('Sector',this.sectors),label('Floor',this.floor),label('Ceiling',this.ceiling),this.apply,label('Follow floor',this.followFloor),place,level,close);
    this.resolution=document.createElement('select');this.resolution.setAttribute('aria-label','3D rendering resolution');
    for(const [value,text] of [['gpu','GPU (640 × 400)'],[640,'CPU (640 × 400)'],[320,'CPU fast (320 × 200)']]){const option=document.createElement('option');option.value=value;option.textContent=text;this.resolution.append(option);}
    this.resolution.onchange=()=>{this.baseFrame=null;this.draw();};controls.append(label('Rendering',this.resolution));
    content.append(controls);
    const edits=document.createElement('div');edits.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px';
    this.selection=document.createElement('span');
    this.pushStep=document.createElement('input');this.pushStep.type='number';this.pushStep.value='.25';this.pushStep.step='.05';this.pushStep.min='.001';this.pushStep.style.width='60px';this.pushStep.setAttribute('aria-label','Wall push distance');
    this.tiltStep=document.createElement('input');this.tiltStep.type='number';this.tiltStep.value='5';this.tiltStep.step='1';this.tiltStep.min='.1';this.tiltStep.max='45';this.tiltStep.style.width='50px';this.tiltStep.setAttribute('aria-label','Wall tilt degrees');
    this.editButtons=[button('Push away',()=>this.edit(1,0)),button('Pull nearer',()=>this.edit(-1,0)),button('Tilt away',()=>this.edit(0,1)),button('Tilt nearer',()=>this.edit(0,-1))];
    this.showHandles=document.createElement('input');this.showHandles.type='checkbox';this.showHandles.checked=true;this.showHandles.onchange=()=>this.draw();
    edits.append(this.selection,label('Intersection handles',this.showHandles),label('Push',this.pushStep),...this.editButtons.slice(0,2),label('Tilt °',this.tiltStep),...this.editButtons.slice(2));content.append(edits);
    const help=document.createElement('div');help.style.cssText='margin-bottom:8px;width:min(960px,85vw,104vh);color:#afc6d0';
    help.textContent='Select a wall, then drag its cyan edges or round corners. Corner and floor/ceiling-edge drags move horizontally, keeping the opposite height fixed. Shift-drag those handles raises/lowers this sector’s whole floor/ceiling. Upright edges move sideways/forward. Drag the wall face to push; Shift-drag its face left/right to rotate around the vertical axis through the grab. Right-drag looks.';content.append(help);
    this.canvas=document.createElement('canvas');this.canvas.width=640;this.canvas.height=400;this.canvas.tabIndex=0;
    this.canvas.setAttribute('aria-label','3D portal world view');
    this.canvas.style.cssText='display:block;width:min(960px,85vw,104vh);height:auto;touch-action:none;cursor:crosshair';
    content.append(this.canvas);this.ctx=this.canvas.getContext('2d');
    this.renderCanvas=document.createElement('canvas');this.renderCtx=this.renderCanvas.getContext('2d');
    this.gpuCanvas=document.createElement('canvas');this.gpuCanvas.width=640;this.gpuCanvas.height=400;
    try{this.gpu=new PortalGPU(this.gpuCanvas);}catch(error){this.gpuError=error.message || 'WebGL 2 unavailable';}
    this.status=document.createElement('div');this.status.setAttribute('role','status');this.status.style.cssText='margin-top:8px;max-width:960px';content.append(this.status);
    this.sectors.onchange=()=>{this.fields();if(this.placing)this.draw();};
    this.updateWorld();
    if(sectorId!==undefined && this.scene.sectors.has(sectorId)) this.sectors.value=String(sectorId);
    this.fields();this.fit();this.draw();
    const pixel=event=>{const r=this.canvas.getBoundingClientRect();return {x:(event.clientX-r.left)*640/r.width,y:(event.clientY-r.top)*400/r.height};};
    this.canvas.onpointerdown=event=>{
      if(event.button!==0 && event.button!==2)return;event.preventDefault();event.stopPropagation();this.canvas.focus();
      const p=pixel(event);
      if(this.placing) {
        if(event.button!==0)return;
        const point={x:p.x*this.scale-this.offset.x,y:p.y*this.scale-this.offset.y},id=Number(this.sectors.value);
        const sector=this.scene.sectors.get(id);
        if(!sector){this.status.textContent='Choose a sector.';return;}
        if(!insideVolume(this.scene,{...point,sectorId:id,z:sector.floor+Math.min(1.6,(sector.ceiling-sector.floor)/2)})) {this.status.textContent='Click inside the selected sector, away from its boundary.';return;}
        this.camera={...point,z:sector.floor+Math.min(1.6,(sector.ceiling-sector.floor)/2),sectorId:id};
        this.placing=false;this.look=0;this.draw();
      } else {
        const handle=event.button===0 && this.showHandles.checked ? pickInteriorHandle(interiorHandles(this.scene,this.camera,this.selected,{yaw:this.yaw,look:this.look}),p):null;
        const hit=event.button===0?pickInteriorWall(this.scene,this.camera,p.x,p.y,640,400,{yaw:this.yaw,look:this.look,includePortals:event.altKey,selectedLineId:this.selected?.lineId}):null;
        this.drag={...p,start:p,moved:false,hit,button:event.button};
        if(handle) {
          this.drag.wall=new HandleDrag(handle,this.camera,p,{yaw:this.yaw,look:this.look,height:event.shiftKey});
          this.keys.clear();
        }else if(hit && hit.wall.lineId===this.selected?.lineId) {
          this.drag.wall=new WallDrag(hit,this.camera,p,event.shiftKey);
          this.selected={wid:hit.wall.id,lineId:hit.wall.lineId,pivotZ:hit.z};
          this.keys.clear();
        }
        this.canvas.setPointerCapture(event.pointerId);
      }
    };
    this.canvas.oncontextmenu=event=>event.preventDefault();
    this.canvas.onpointermove=event=>{
      if(!this.drag)return;const p=pixel(event);
      if(Math.hypot(p.x-this.drag.start.x,p.y-this.drag.start.y)>4)this.drag.moved=true;
      if(this.drag.wall) {
        this.drag.wall.move(p);
        if(!this.editFrame)this.editFrame=requestAnimationFrame(()=>{this.editFrame=0;this.flushWallDrag();});
      }else if(this.drag.moved){this.yaw+=(p.x-this.drag.x)*.007;this.look=Math.max(-.8,Math.min(.8,this.look-(p.y-this.drag.y)/400));}
      Object.assign(this.drag,p);this.draw();
    };
    this.canvas.onpointerup=event=>{
      if(this.drag?.wall){this.drag.wall.move(pixel(event));this.flushWallDrag();}
      if(this.drag && !this.drag.moved && !this.drag.wall && this.drag.button===0) {
        const hit=this.drag.hit;
        this.selected=hit?{wid:hit.wall.id,lineId:hit.wall.lineId,pivotZ:hit.z}:null;this.selectedInfo();this.draw();
      }
      this.cancelDrag();
    };
    this.canvas.onpointercancel=this.canvas.onlostpointercapture=()=>this.cancelDrag();
    this.canvas.onkeydown=event=>{
      const key=event.key.toLowerCase();
      if(key==='escape'){this.keys.clear();this.cancelDrag();if(this.selected){this.selected=null;this.selectedInfo();}else{this.placing=true;this.fit();}this.draw();return;}
      if(this.drag?.wall)return;
      if(['w','a','s','d','q','e','arrowup','arrowdown','arrowleft','arrowright','shift'].includes(key)) {
        event.preventDefault();this.keys.add(key);this.animate();
      }
    };
    this.canvas.onkeyup=event=>this.keys.delete(event.key.toLowerCase());
    this.canvas.onblur=()=>{this.keys.clear();this.cancelDrag();};
    this.windowBlur=()=>{this.keys.clear();this.cancelDrag();};window.addEventListener('blur',this.windowBlur);
    this.popup.show();
  }
  flushWallDrag() {
    if(!this.drag?.wall)return;
    const gesture=this.drag.wall;let message;
    while(this.drag?.wall===gesture && (message=gesture.take()))this.send(message);
  }
  cancelDrag(){cancelAnimationFrame(this.editFrame);this.editFrame=0;this.drag=null;}
  fields() {
    const sector=this.scene?.sectors.get(Number(this.sectors.value));
    this.apply.disabled=!sector;
    if(!sector) return;
    if(document.activeElement!==this.floor) this.floor.value=sector.floor;
    if(document.activeElement!==this.ceiling) this.ceiling.value=sector.ceiling;
  }
  selectedInfo() {
    const wall=this.selected && this.getWorld().walls[this.selected.wid];
    if(!wall || wall.line.id!==this.selected.lineId){this.selected=null;if(this.drag?.wall)this.cancelDrag();}
    for(const button of this.editButtons)button.disabled=!this.selected;
    this.selection.textContent=this.selected ? `Wall ${wall.id}${wall.into?' · joined':''} · tilt ${(Math.atan(wall.line.planeTilt || 0)*180/Math.PI).toFixed(1)}°` : 'Click a wall to select it. Alt-click selects an open portal.';
  }
  edit(push,tilt) {
    if(!this.selected || !this.camera)return;
    const distance=Number(this.pushStep.value),degrees=Number(this.tiltStep.value);
    if(!Number.isFinite(distance)||distance<=0||!Number.isFinite(degrees)||degrees<=0||degrees>45){this.status.textContent='Use a positive push distance and a tilt step from 0–45°.';return;}
    const wall=this.getWorld().walls[this.selected.wid];if(!wall)return;
    const r=wall.line.r,length=Math.hypot(r.n.x,r.n.y),n={x:-r.n.y/length,y:r.n.x/length};
    const side=n.x*(this.camera.x-r.o.x)+n.y*(this.camera.y-r.o.y)-(wall.line.planeTilt || 0)*this.camera.z;
    const away=side>=0?-1:1;
    this.send({op:'editWall3D',...this.selected,push:push*distance*away,tilt:tilt*degrees*away});
    this.canvas.focus();
    this.status.textContent='Applying wall edit…';
  }
  fit() {
    const b=this.scene.bounds;this.scale=Math.max((b.maxX-b.minX)/550,(b.maxY-b.minY)/310,.001);
    this.offset={x:320*this.scale-(b.minX+b.maxX)/2,y:200*this.scale-(b.minY+b.maxY)/2};
  }
  updateWorld() {
    if(this.disposed)return;
    try {
      const previousFloor=this.camera && this.scene?.sectors.get(this.camera.sectorId)?.floor;
      this.scene=buildPortalScene(this.getWorld());
      this.baseFrame=null;
      const selected=this.sectors.value;this.sectors.replaceChildren();
      for(const sector of this.scene.sectors.values()) {
        const option=document.createElement('option');option.value=String(sector.id);option.textContent='Sector '+sector.id;this.sectors.append(option);
      }
      if(selected!=='' && this.scene.sectors.has(Number(selected)))this.sectors.value=selected;
      if(this.camera) {
        const sector=this.scene.sectors.get(this.camera.sectorId);
        if(sector && this.followFloor.checked && Number.isFinite(previousFloor))this.camera.z+=sector.floor-previousFloor;
        if(sector)this.clampHeight();
        if(!insideVolume(this.scene,this.camera)) {this.camera=null;this.placing=true;this.keys.clear();this.cancelDrag();}
      }
      this.fields();this.selectedInfo();if(this.offset)this.draw();
    } catch(error){this.keys.clear();this.status.textContent='Cannot view this geometry: '+error.message;}
  }
  clampHeight() {
    const s=this.scene.sectors.get(this.camera.sectorId),margin=Math.min(.05,(s.ceiling-s.floor)*.1);
    this.camera.z=Math.max(s.floor+margin,Math.min(s.ceiling-margin,this.camera.z));
  }
  animate() {
    if(this.frame || this.disposed || this.placing || this.drag?.wall || ![...this.keys].some(key=>key!=='shift'))return;
    this.lastTime=performance.now();
    const tick=now=>{
      this.frame=0;if(this.disposed || this.placing || this.drag?.wall || ![...this.keys].some(key=>key!=='shift'))return;
      const dt=Math.min(.05,(now-this.lastTime)/1000);this.lastTime=now;
      const down=key=>Number(this.keys.has(key));
      const speed=(this.keys.has('shift')?7:3)*dt;
      this.yaw+=(down('arrowright')-down('arrowleft'))*dt*1.8;
      const forward=down('w')+down('arrowup')-down('s')-down('arrowdown'),side=down('d')-down('a');
      const length=Math.max(1,Math.hypot(forward,side));
      this.camera=moveCamera(this.scene,this.camera,{x:this.camera.x+(Math.cos(this.yaw)*forward-Math.sin(this.yaw)*side)*speed/length,
        y:this.camera.y+(Math.sin(this.yaw)*forward+Math.cos(this.yaw)*side)*speed/length,z:this.camera.z+(down('e')-down('q'))*speed},{followFloor:this.followFloor.checked});
      this.draw();this.frame=requestAnimationFrame(tick);
    };
    this.frame=requestAnimationFrame(tick);
  }
  draw() {
    if(this.disposed || !this.offset)return;
    const ctx=this.ctx;
    if(this.placing) {
      ctx.fillStyle='#0a1019';ctx.fillRect(0,0,640,400);
      for(const sector of this.scene.sectors.values()) {
        ctx.strokeStyle=sector.id===Number(this.sectors.value)?'#9ae6e5':'#3c5365';ctx.lineWidth=sector.id===Number(this.sectors.value)?2:1;
        for(const edge of sector.segments) {
          const z=sector.floor+Math.min(1.6,(sector.ceiling-sector.floor)/2),a=atHeight(edge.a,edge.av,z),b=atHeight(edge.b,edge.bv,z);
          ctx.setLineDash(edge.portal===null?[]:[4,3]);ctx.beginPath();
          ctx.moveTo((a.x+this.offset.x)/this.scale,(a.y+this.offset.y)/this.scale);
          ctx.lineTo((b.x+this.offset.x)/this.scale,(b.y+this.offset.y)/this.scale);ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      drawMapBots(ctx,this.getBots(),p=>({x:(p.x+this.offset.x)/this.scale,y:(p.y+this.offset.y)/this.scale}),this.scale);
      this.status.textContent=this.scene.sectors.size ? 'Choose a sector and click inside it to enter. The height controls edit the selected sector.' : 'This world has no sectors.';
    } else {
      const options={yaw:this.yaw,look:this.look,selectedLineId:this.selected?.lineId};
      let gpuFrame=false;
      if(this.resolution.value==='gpu' && this.gpu) {
        try{this.gpu.render(this.scene,this.camera,{...options,bots:this.getBots()});ctx.drawImage(this.gpuCanvas,0,0,640,400);gpuFrame=true;this.gpuError=null;}
        catch(error){this.gpuError=error.message;}
      }
      if(!gpuFrame) {
      const width=Number(this.resolution.value) || 640,height=width*5/8;
      const key=[width,this.camera.x,this.camera.y,this.camera.z,this.camera.sectorId,this.yaw,this.look,this.selected?.lineId].join(':');
      if(!this.baseFrame || this.frameKey!==key) {
        if(this.renderCanvas.width!==width){this.renderCanvas.width=width;this.renderCanvas.height=height;}
        this.frameImage=this.renderCtx.createImageData(width,height);
        const start=performance.now();
        renderPortalFrame(this.scene,this.camera,this.frameImage.data,width,height,options);
        this.renderMs=performance.now()-start;this.baseFrame=this.frameImage.data.slice();this.frameKey=key;
      }else this.frameImage.data.set(this.baseFrame);
      renderPortalBots(this.scene,this.camera,this.frameImage.data,width,height,{...options,bots:this.getBots()});
      this.renderCtx.putImageData(this.frameImage,0,0);ctx.imageSmoothingEnabled=false;ctx.drawImage(this.renderCanvas,0,0,640,400);
      }
      if(this.showHandles.checked) {
        const handles=interiorHandles(this.scene,this.camera,this.selected,{yaw:this.yaw,look:this.look});
        ctx.strokeStyle='#5ff4f2';ctx.fillStyle='#092f3d';ctx.lineWidth=2;
        ctx.beginPath();for(const e of handles.segments){ctx.moveTo(e.sa.x,e.sa.y);ctx.lineTo(e.sb.x,e.sb.y);}ctx.stroke();
        for(const p of handles.points){ctx.beginPath();ctx.arc(p.screen.x,p.screen.y,5,0,Math.PI*2);ctx.fill();ctx.stroke();}
      }
      ctx.strokeStyle='#ffffff99';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(315,200);ctx.lineTo(325,200);ctx.moveTo(320,195);ctx.lineTo(320,205);ctx.stroke();
      this.status.textContent=`${gpuFrame?'GPU':this.resolution.value==='gpu'?'CPU fallback ('+this.gpuError+')':'CPU'} · In sector ${this.camera.sectorId} · elevation ${this.camera.z.toFixed(2)} · ${this.followFloor.checked?'following floor':'free flight'} · WASD move · Q/E rise/lower · right-drag to look · Esc ${this.selected?'deselects wall':'places viewer'}`;
    }
  }
  updateBots(){if(!this.botFrame && !this.disposed)this.botFrame=requestAnimationFrame(()=>{this.botFrame=0;if(!this.frame)this.draw();});}
  dispose(){this.disposed=true;this.keys.clear();this.cancelDrag();cancelAnimationFrame(this.frame);cancelAnimationFrame(this.botFrame);this.gpu?.dispose();window.removeEventListener('blur',this.windowBlur);this.popup.remove();}
}
