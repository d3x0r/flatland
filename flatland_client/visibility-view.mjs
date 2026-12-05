import {buildVisibilityScene,insideSector,computeVisibility,moveObserver,VisibilityMemory} from './visibility.mjs';
import {drawMapBots} from './bot-render.mjs';

export class VisibilityViewer {
  constructor({popups,parent,getWorld,sectorId,onClose,getBots=()=>[]}) {
    this.getBots=getBots;
    this.getWorld=getWorld;this.memory=new VisibilityMemory();this.observer=null;this.lastValidObserver=null;this.placing=true;
    this.popup=new popups.create('Line of sight',parent);
    const content=this.popup.divContent;
    content.style.cssText+=';background:#080f17;color:#d6e9ef;padding:10px;font:14px system-ui;';
    const controls=document.createElement('div');
    controls.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px';
    const label=document.createElement('label');label.textContent='Place in ';
    this.sectors=document.createElement('select');this.sectors.setAttribute('aria-label','Observer sector');label.append(this.sectors);
    const button=(text,fn)=>{const b=document.createElement('button');b.textContent=text;b.onclick=fn;return b;};
    this.place=button('Place observer',()=>{this.placing=true;this.message();this.draw();});
    const reset=button('Clear memory',()=>{this.memory.history=[];this.draw();});
    const fit=button('Fit map',()=>{this.fit();this.draw();});
    const fadeLabel=document.createElement('label');fadeLabel.textContent='Fade ';
    const fade=document.createElement('input');fade.type='range';fade.min=1;fade.max=15;fade.value=6;
    fade.setAttribute('aria-label','Memory fade seconds');fade.style.width='80px';
    const seconds=document.createElement('span');seconds.textContent='6s';
    fade.oninput=()=>{this.memory.duration=Number(fade.value)*1000;seconds.textContent=fade.value+'s';this.draw();};
    fadeLabel.append(fade,seconds);
    const close=button('Close',()=>{this.dispose();onClose?.();});
    controls.append(label,this.place,reset,fit,fadeLabel,close);content.append(controls);
    this.canvas=document.createElement('canvas');this.canvas.width=800;this.canvas.height=560;
    this.canvas.style.cssText='display:block;width:min(800px,85vw,92vh);height:auto;touch-action:none;cursor:crosshair';
    this.canvas.tabIndex=0;this.canvas.setAttribute('aria-label','Line of sight world view');content.append(this.canvas);
    this.ctx=this.canvas.getContext('2d');
    this.status=document.createElement('div');this.status.setAttribute('role','status');this.status.style.cssText='margin-top:8px;max-width:800px';content.append(this.status);
    this.sectors.onchange=()=>{this.placing=true;this.message();this.draw();};
    this.updateWorld();
    if(sectorId!==undefined && this.scene.sectors.has(sectorId)) this.sectors.value=String(sectorId);
    this.fit();this.message();this.draw();
    const pixel=event=>{
      const rect=this.canvas.getBoundingClientRect();
      return {x:(event.clientX-rect.left)*this.canvas.width/rect.width,y:(event.clientY-rect.top)*this.canvas.height/rect.height};
    };
    const world=p=>({x:p.x*this.scale-this.offset.x,y:p.y*this.scale-this.offset.y});
    this.canvas.oncontextmenu=event=>event.preventDefault();
    this.canvas.onpointerdown=event=>{
      if(event.button!==0 && event.button!==2) return;
      event.preventDefault();event.stopPropagation();this.canvas.focus();
      this.drag={button:event.button,pixel:pixel(event)};this.canvas.setPointerCapture(event.pointerId);
      if(event.button===0) this.visit(world(this.drag.pixel));
    };
    this.canvas.onpointermove=event=>{
      if(!this.drag) return;
      const p=pixel(event);
      if(this.drag.button===2) {
        this.offset.x+=(p.x-this.drag.pixel.x)*this.scale;this.offset.y+=(p.y-this.drag.pixel.y)*this.scale;this.draw();
      } else this.visit(world(p));
      this.drag.pixel=p;
    };
    this.canvas.onpointerup=this.canvas.onpointercancel=()=>{this.drag=null;};
    this.canvas.onlostpointercapture=()=>{this.drag=null;};
    this.canvas.addEventListener('wheel',event=>{
      event.preventDefault();const p=pixel(event),before=world(p);
      this.scale=Math.max(1e-7,Math.min(1e7,this.scale*Math.exp(Math.sign(event.deltaY)*.12)));
      this.offset={x:p.x*this.scale-before.x,y:p.y*this.scale-before.y};this.draw();
    },{passive:false});
    this.canvas.onkeydown=event=>{
      // Keep editor modifiers and dragging modes out of this viewer.
      event.stopPropagation();
      if(event.key==='Escape') {this.drag=null;this.placing=true;this.message();this.draw();return;}
      const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const d=directions[event.key];
      if(d && this.observer && !this.placing) {event.preventDefault();this.visit({x:this.observer.x+d[0]*this.scale*12,y:this.observer.y+d[1]*this.scale*12});}
    };
    this.canvas.onkeyup=event=>event.stopPropagation();
    this.popup.show();
  }
  fit() {
    const b=this.scene.bounds;
    this.scale=Math.max((b.maxX-b.minX)/700,(b.maxY-b.minY)/460,.001);
    this.offset={x:this.canvas.width*this.scale/2-(b.minX+b.maxX)/2,y:this.canvas.height*this.scale/2-(b.minY+b.maxY)/2};
  }
  updateWorld() {
    if(this.disposed) return;
    try {
      this.scene=buildVisibilityScene(this.getWorld());
      const selected=this.sectors.value;this.sectors.replaceChildren();
      for(const sector of this.scene.sectors.values()) {
        const option=document.createElement('option');option.value=String(sector.id);option.textContent='Sector '+sector.id;this.sectors.append(option);
      }
      if(selected!=='' && this.scene.sectors.has(Number(selected))) this.sectors.value=selected;
      if(this.observer) {
        if(insideSector(this.scene,this.observer.sectorId,this.observer)) this.observe();
        else {this.observer=null;this.lastValidObserver=null;this.memory.clear();this.placing=true;}
      }
      this.message();if(this.offset) this.draw();
    } catch(error) {this.observer=null;this.memory.clear();this.status.textContent='Cannot view this geometry: '+error.message;}
  }
  visit(point) {
    if(this.placing) {
      const sectorId=Number(this.sectors.value);
      if(!insideSector(this.scene,sectorId,point)) {this.status.textContent='Pick a point inside the selected sector, away from its walls.';return;}
      this.observer={...point,sectorId};this.lastValidObserver=null;this.placing=false;this.memory.clear();
    } else {
      if(!this.observer || !insideSector(this.scene,this.observer.sectorId,this.observer)) {
        if(this.lastValidObserver && insideSector(this.scene,this.lastValidObserver.sectorId,this.lastValidObserver))this.observer={...this.lastValidObserver};
        else {this.observer=null;this.placing=true;this.memory.clear();this.message();this.draw();return;}
      }
      const next=moveObserver(this.scene,this.observer,point);
      this.observer=next;
    }
    this.observe();this.message();this.draw();
  }
  observe() {
    let view=computeVisibility(this.scene,this.observer);
    if(!view.sectors.size && this.lastValidObserver && insideSector(this.scene,this.lastValidObserver.sectorId,this.lastValidObserver)) {
      this.observer={...this.lastValidObserver};view=computeVisibility(this.scene,this.observer);
    }
    if(!view.sectors.size){this.observer=null;this.placing=true;this.memory.clear();return;}
    this.lastValidObserver={...this.observer};this.memory.observe(view,performance.now());
  }
  message() {
    if(!this.scene?.sectors.size) {this.status.textContent='This world has no sectors to view.';return;}
    this.status.textContent=this.placing
      ? 'Placement map: choose a sector and click inside it. Overlapping sectors are selected explicitly.'
      : `Sector ${this.observer?.sectorId} · ${this.memory.current?.sectors.size || 0} visible sectors · Drag or use arrow keys to move. Right-drag pans; wheel zooms.`;
    this.place.textContent=this.placing ? 'Pick a point…' : 'Place observer';
  }
  draw() {
    if(this.disposed || !this.offset) return;
    const ctx=this.ctx,now=performance.now();
    ctx.globalCompositeOperation='source-over';ctx.fillStyle='#080f17';ctx.fillRect(0,0,this.canvas.width,this.canvas.height);
    const pixel=p=>({x:(p.x+this.offset.x)/this.scale,y:(p.y+this.offset.y)/this.scale});
    const line=edge=>{const a=pixel(edge.a),b=pixel(edge.b);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();};
    const fills=view=>{
      ctx.beginPath();
      for(const cell of view.cells) {
        cell.points.forEach((point,i)=>{const p=pixel(point);if(!i)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});ctx.closePath();
      }
      ctx.fill(); // one compound path avoids antialias seams between wedges
    };
    if(this.placing) {
      for(const sector of this.scene.sectors.values()) {
        const chosen=sector.id===Number(this.sectors.value);
        // Segment orientation can differ; use the model's boundary traversal
        // only for strokes here, so the placement map does not assume winding.
        ctx.strokeStyle=chosen ? '#91e4e5' : '#354a59';ctx.lineWidth=chosen?2:1;
        for(const edge of sector.segments) {ctx.setLineDash(edge.portal===null?[]:[5,4]);line(edge);}
      }
      ctx.setLineDash([]);
    } else {
      const frames=this.memory.frames(now);
      const shade=(rgb,amount)=>`rgb(${rgb.map((v,i)=>Math.round([8,15,23][i]+(v-[8,15,23][i])*amount)).join(',')})`;
      // Lighten takes the most recent/luminous observation at each pixel;
      // overlapping samples cannot accumulate into a permanently bright trail.
      ctx.globalCompositeOperation='lighten';
      for(const {view,alpha} of frames) {ctx.fillStyle=shade([26,40,52],alpha);fills(view);}
      ctx.lineWidth=1.5;
      for(const {view,alpha} of frames) {ctx.strokeStyle=shade([87,111,129],alpha);view.walls.forEach(line);}
      ctx.globalCompositeOperation='source-over';
      const current=this.memory.current;
      if(current) {
        ctx.fillStyle='#163d43';fills(current);
        ctx.strokeStyle='#327b82';ctx.lineWidth=1;ctx.setLineDash([3,5]);current.portals.forEach(line);ctx.setLineDash([]);
        ctx.strokeStyle='#a8eff0';ctx.lineWidth=2;current.walls.forEach(line);
      }
    }
    drawMapBots(ctx,this.getBots(),pixel,this.scale,this.placing?null:(this.memory.current?.cells || []));
    if(this.observer) {
      const p=pixel(this.observer);ctx.fillStyle='#ffe69a';ctx.strokeStyle='#fff7dd';ctx.lineWidth=1;
      ctx.beginPath();ctx.arc(p.x,p.y,5,0,Math.PI*2);ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.arc(p.x,p.y,10,0,Math.PI*2);ctx.stroke();
    }
    if(!this.placing && this.memory.history.length && !this.frame) this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw();});
  }
  updateBots(){if(!this.frame && !this.disposed)this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw();});}
  dispose() {this.disposed=true;cancelAnimationFrame(this.frame);this.memory.clear();this.popup.remove();}
}
