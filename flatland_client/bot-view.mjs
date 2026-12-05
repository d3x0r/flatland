import {BotWorld,BotBody} from './bot-world.mjs';
import {BotStorage} from './bot-storage.mjs';
import {BotDesigns} from './bot-designs.mjs';

const colors=['#70e5cf','#ffbf69','#acb8ff','#f399c8','#b8ef83'];
export class BotViewer {
  constructor({popups,parent,getWorld,worldName,sectorId,request,onClose,onBodies=()=>{}}) {
    this.onBodies=onBodies;
    this.getWorld=getWorld;this.sim=new BotWorld(getWorld());this.frames=new Map();this.selected=null;this.placing=false;this.running=false;
    this.storageKey=worldName?'flatland:bots:v1:'+worldName:null;
    this.storage=new BotStorage(request,worldName);this.loaded=false;
    this.designs=new BotDesigns(()=>this.sim.bots,(bot,circuit)=>{
      this.frames.get(bot.id)?.contentWindow.botBoard?.applyDesign(circuit).catch(e=>this.notice(e.message));
    });
    this.popup=new popups.create('Bot lab',parent);const content=this.popup.divContent;
    content.dataset.interiorEditor='true';content.style.cssText+=';background:#102126;color:#def1ed;padding:10px;font:14px system-ui;max-width:95vw';
    content.addEventListener('keydown',e=>e.stopPropagation());content.addEventListener('keyup',e=>e.stopPropagation());
    const controls=document.createElement('div');controls.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px';
    const button=(text,fn)=>{const b=document.createElement('button');b.textContent=text;b.onclick=()=>this.guard(fn);return b;};
    const label=(text,input)=>{const l=document.createElement('label');l.append(document.createTextNode(text+' '),input);return l;};
    this.sectors=document.createElement('select');this.sectors.setAttribute('aria-label','Bot placement sector');
    this.heading=document.createElement('input');this.heading.type='number';this.heading.value=0;this.heading.step=15;this.heading.style.width='60px';this.heading.setAttribute('aria-label','Bot heading degrees');
    this.placementDesign=document.createElement('select');this.placementDesign.setAttribute('aria-label','Brain design for placement');
    const fresh=document.createElement('option');fresh.value='';fresh.textContent='New design (avoid walls)';this.placementDesign.append(fresh);
    this.botSelect=document.createElement('select');this.botSelect.setAttribute('aria-label','Selected bot');this.botSelect.onchange=()=>this.select(Number(this.botSelect.value));
    this.run=button('Run',()=>{this.running=!this.running;this.run.textContent=this.running?'Pause':'Run';this.save();});
    this.tags=document.createElement('input');this.tags.type='checkbox';this.tags.onchange=()=>{this.sim.weapons=this.tags.checked;this.changed();};
    controls.append(label('Sector',this.sectors),label('Heading °',this.heading),label('Brain design',this.placementDesign),button('Place bot',()=>{this.copySource=null;this.placing=true;this.status.textContent='Click inside the chosen sector to place a bot.';}),
      label('Bot',this.botSelect),this.run,button('Step',()=>{this.running=false;this.run.textContent='Run';this.sim.step();this.draw();this.save();}),
      button('Duplicate bot',()=>this.duplicate()),button('Cancel placement',()=>{this.placing=false;this.copySource=null;}),button('Brainboard',()=>this.showBrain()),label('Enable tags',this.tags),button('Save bots',()=>this.save(true)),
      button('Remove bot',()=>this.remove()),button('Close',()=>{this.dispose();onClose?.();}));
    content.append(controls);
    const designControls=document.createElement('div');designControls.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0';
    this.designName=document.createElement('input');this.designName.maxLength=80;this.designName.setAttribute('aria-label','Selected bot brain design name');
    this.renameButton=button('Rename shared design',()=>{
      const bot=this.sim.bots.find(b=>b.id===this.selected);if(!bot)throw new Error('Select a bot first.');
      this.designs.rename(bot.designId,this.designName.value);this.updateDesignLabels();this.changed();
    });
    this.membership=document.createElement('span');
    designControls.append(label('Selected design',this.designName),this.renameButton,this.membership);content.append(designControls);
    this.replacementDesign=document.createElement('select');this.replacementDesign.setAttribute('aria-label','Replacement brain design');
    this.switchButton=button('Switch brain design',()=>this.switchDesign());
    designControls.append(label('Switch to',this.replacementDesign),this.switchButton);
    this.designList=document.createElement('div');this.designList.setAttribute('aria-label','Brain designs and sharing');this.designList.style.cssText='font:13px system-ui;max-width:1000px;max-height:150px;overflow:auto;margin:6px 0';content.append(this.designList);
    const help=document.createElement('p');help.style.margin='4px 0 8px';help.textContent='Place bodies in a sector, wire their Brainboards, then Run. Seven lidar rays feed proximity (0 clear → 1 near). This lab uses the 2D world outline. Each bot and brain saves as a separate server object referenced by this world.';content.append(help);
    this.canvas=document.createElement('canvas');this.canvas.width=800;this.canvas.height=440;this.canvas.style.cssText='display:block;width:min(800px,90vw);height:auto;cursor:crosshair;touch-action:none';this.canvas.setAttribute('aria-label','Bot simulation map');content.append(this.canvas);this.ctx=this.canvas.getContext('2d');
    this.status=document.createElement('div');this.status.setAttribute('role','status');content.append(this.status);
    this.telemetry=document.createElement('div');this.telemetry.style.cssText='font:12px monospace;max-width:800px;margin-top:6px';content.append(this.telemetry);
    this.brainPopup=new popups.create('Bot Brainboard',parent);this.brainPopup.divContent.style.cssText+=';background:#152021;padding:6px';
    this.brainPopup.divContent.append(button('Close board',()=>this.brainPopup.hide()));this.brainPopup.hide();
    this.canvas.onpointerdown=e=>{
      if(!this.loaded || this.storage.blocked)return;
      if(e.button!==0)return;e.preventDefault();const r=this.canvas.getBoundingClientRect();
      const p={x:((e.clientX-r.left)*800/r.width-400)*this.scale+this.center.x,y:((e.clientY-r.top)*440/r.height-220)*this.scale+this.center.y,sectorId:Number(this.sectors.value)};
      this.guard(()=>{
        if(this.placing) {
          const angle=Number(this.heading.value);if(!Number.isFinite(angle))throw new Error('Enter a finite heading.');
          if(this.copySource && (!this.sim.bots.includes(this.copySource) || !this.copySource.ready))throw new Error('Source bot is no longer available. Cancel placement and select another bot.');
          const designId=this.copySource?.designId || this.placementDesign.value;
          if(designId && !this.designs.designs.has(designId))throw new Error('Choose an available brain design.');
          const bot=this.sim.add({...p,yaw:angle*Math.PI/180});
          if(this.copySource)this.designs.copy(this.copySource,bot);
          else if(designId)this.designs.assign(designId,bot);
          this.makeBoard(bot,bot.savedBoard);this.placing=false;this.copySource=null;this.refreshBots();this.select(bot.id);this.changed();
          this.notice('Placed '+bot.name+'. Its runtime brain state is independent.');
        } else {
          const bot=this.sim.bots.filter(b=>b.pose.sectorId===p.sectorId).sort((a,b)=>Math.hypot(a.pose.x-p.x,a.pose.y-p.y)-Math.hypot(b.pose.x-p.x,b.pose.y-p.y))[0];
          if(bot && Math.hypot(bot.pose.x-p.x,bot.pose.y-p.y)<Math.max(bot.radius*2,this.scale*12))this.select(bot.id);
        }
      });
    };
    this.updateWorld();if(this.sim.scene.sectors.has(sectorId))this.sectors.value=sectorId;
    this.loadControls=[...controls.querySelectorAll('button,input,select'),this.designName,this.renameButton,this.replacementDesign,this.switchButton].filter(e=>e.textContent!=='Close');
    this.loadControls.forEach(e=>e.disabled=true);
    void this.restore();this.refreshBots();this.draw();this.popup.show();
    this.lastTime=performance.now();this.accumulator=0;this.lastSave=this.lastTime;
    this.tick=now=>{
      if(this.disposed)return;
      const elapsed=Math.min(.1,(now-this.lastTime)/1000);this.lastTime=now;
      if(this.running) {
        this.accumulator+=elapsed;
        while(this.accumulator>=1/60){this.sim.step();this.accumulator-=1/60;}
      }else this.accumulator=0;
      if(this.running && (!this.lastBodies || now-this.lastBodies>33)){this.onBodies(this.sim.bots);this.lastBodies=now;}
      if(this.running && (!this.lastDraw || now-this.lastDraw>66)){this.draw();if(this.brainPopup.divContent.getClientRects().length)this.frames.get(this.selected)?.contentWindow.botBoard?.draw();this.lastDraw=now;}
      if(this.running && now-this.lastSave>5000){this.save();this.lastSave=now;}
      this.frame=requestAnimationFrame(this.tick);
    };
    this.frame=requestAnimationFrame(this.tick);
    this.onHide=()=>{if(document.hidden){this.running=false;this.run.textContent='Run';this.save();}};
    this.onExit=()=>this.save();document.addEventListener('visibilitychange',this.onHide);window.addEventListener('pagehide',this.onExit);
  }
  notice(text){this.noticeUntil=performance.now()+5000;this.status.textContent=text;}
  guard(fn){try{return fn();}catch(error){this.notice(error.message);}}
  makeBoard(bot,saved=null) {
    bot.storageId ||= crypto.randomUUID();
    bot.designId ||= crypto.randomUUID();bot.savedBoard=saved || bot.savedBoard;
    const frame=document.createElement('iframe');frame.title=bot.name+' Brainboard';frame.style.cssText='display:none;width:min(1040px,92vw);height:min(720px,82vh);border:0';
    frame.onload=()=>{
      if(this.disposed || !this.sim.bots.includes(bot))return;
      if(!frame.contentWindow.attachBot){this.notice('Brainboard did not load. Check the linked @d3x0r/brainboard/body integration.');return;}
      frame.contentWindow.attachBot(bot,{
        changed:()=>this.editBrain(bot),
        ready:(circuit,loaded)=>{this.designs.ready(bot,circuit,loaded);this.changed();this.updateDesignLabels();},
        save:()=>{this.editBrain(bot);return this.save(true);},error:e=>this.notice(e.message)
      },bot.savedBoard);
      this.draw();
    };
    this.frames.set(bot.id,frame);frame.src='/bot-brain.html';this.brainPopup.divContent.append(frame);
  }
  refreshBots() {
    this.botSelect.replaceChildren();
    for(const b of this.sim.bots){const o=document.createElement('option');o.value=b.id;o.textContent=b.name+' — '+this.designs.name(b.designId);this.botSelect.append(o);}
    if(this.sim.bots.some(b=>b.id===this.selected))this.botSelect.value=this.selected;
  }
  select(id) {
    this.selected=this.sim.bots.some(b=>b.id===id)?id:null;this.botSelect.value=this.selected ?? '';
    for(const [bid,f] of this.frames)f.style.display=bid===this.selected?'block':'none';this.updateDesignLabels();this.draw();
  }
  showBrain(){if(!this.selected)throw new Error('Place or select a bot first.');this.select(this.selected);this.brainPopup.show();}
  async switchDesign() {
    const bot=this.sim.bots.find(b=>b.id===this.selected),id=this.replacementDesign.value;
    if(!bot?.ready || bot.switching){this.notice('Wait for the selected Brainboard to load.');return;}
    if(this.storage.blocked){this.notice('Reopen Bot lab to load the saved version before changing designs.');return;}
    if(id===bot.designId){this.notice(bot.name+' already uses '+this.designs.name(id)+'.');return;}
    const board=this.frames.get(bot.id)?.contentWindow.botBoard;
    if(!board?.replaceDesign){this.notice('Wait for the selected Brainboard to load.');return;}
    let previous=bot.designId;
    bot.switching=true;
    try {
      this.editBrain(bot);
      previous=bot.designId;
      this.designs.assign(id,bot);this.updateDesignLabels();
      await board.replaceDesign(bot.savedBoard);
      this.notice(bot.name+' now uses '+this.designs.name(id)+'. Brain values restarted; body stays in place.');
      this.changed();
    } catch(error) {
      this.designs.assign(previous,bot);
      try{await board.replaceDesign(bot.savedBoard);}catch(restoreError){this.notice('Could not restore Brainboard: '+restoreError.message);return;}
      this.notice('Could not switch design: '+error.message);
    } finally {bot.switching=false;if(!this.disposed)this.updateDesignLabels();}
  }
  duplicate() {
    const source=this.sim.bots.find(b=>b.id===this.selected);
    if(!source?.ready)throw new Error('Select a bot with a loaded Brainboard first.');
    this.editBrain(source);this.copySource=source;this.placing=true;
    this.heading.value=source.pose.yaw*180/Math.PI;this.sectors.value=source.pose.sectorId;
    this.placementDesign.value=source.designId;
    this.notice('Click inside the chosen sector to place a copy with the shared brain design.');
  }
  editBrain(bot) {
    if(this.disposed || !bot.ready)return;
    const board=this.frames.get(bot.id)?.contentWindow.botBoard,circuit=board?.save();
    if(circuit && this.designs.edit(bot,circuit,board.onlyThisBot())){this.updateDesignLabels();this.changed();}
  }
  updateDesignLabels(){
    const chosen=this.placementDesign.value,replacement=this.replacementDesign.value;
    this.placementDesign.replaceChildren();
    const fresh=document.createElement('option');fresh.value='';fresh.textContent='New design (avoid walls)';this.placementDesign.append(fresh);
    this.designList.replaceChildren();
    this.replacementDesign.replaceChildren();
    for(const [id,design] of this.designs.designs) {
      const members=this.sim.bots.filter(b=>b.designId===id);
      const option=document.createElement('option');option.value=id;option.textContent=design.name+' — '+(members.map(b=>b.name).join(', ') || 'unused');this.placementDesign.append(option);
      this.replacementDesign.append(option.cloneNode(true));
      const row=document.createElement('div'),title=document.createElement('strong');title.textContent=design.name+': ';row.append(title);
      if(!members.length)row.append(document.createTextNode('No bots — available for placement'));
      for(const bot of members){const button=document.createElement('button');button.textContent=bot.name;button.style.marginRight='4px';button.title='Open '+bot.name+' Brainboard';button.setAttribute('aria-pressed',String(bot.id===this.selected));if(bot.id===this.selected)button.style.outline='2px solid #70e5cf';button.onclick=()=>{this.select(bot.id);this.showBrain();};row.append(button);}
      this.designList.append(row);
    }
    if(this.designs.designs.has(chosen))this.placementDesign.value=chosen;
    const selected=this.sim.bots.find(b=>b.id===this.selected),design=this.designs.designs.get(selected?.designId);
    this.designName.disabled=this.renameButton.disabled=!this.loaded || !design;
    this.replacementDesign.value=this.replacementBot===selected?.id && this.designs.designs.has(replacement)?replacement:(selected?.designId || '');
    this.replacementBot=selected?.id;
    this.replacementDesign.disabled=this.switchButton.disabled=!this.loaded || !selected?.ready || !!selected?.switching;
    if(document.activeElement!==this.designName)this.designName.value=design?.name || '';
    this.membership.textContent=selected?'Used by: '+this.designs.members(selected).map(b=>b.name).join(', '):'Select a bot to name its design.';
    for(const bot of this.sim.bots)this.frames.get(bot.id)?.contentWindow.botBoard?.sharing(this.designs.name(bot.designId),this.designs.members(bot).map(b=>b.name));
    this.refreshBots();
  }
  remove() {
    if(!this.selected)return;
    const f=this.frames.get(this.selected);f?.contentWindow.botBoard?.dispose();f?.remove();this.frames.delete(this.selected);this.sim.remove(this.selected);
    this.select(this.sim.bots[0]?.id);this.refreshBots();this.save();
    this.updateDesignLabels();
  }
  changed(){if(this.disposed)return;this.onBodies(this.sim.bots);this.draw();clearTimeout(this.saveTimer);this.saveTimer=setTimeout(()=>this.save(),400);}
  async save(notice=false) {
    if(!this.loaded)return;
    this.onBodies(this.sim.bots);
    try {
      // Never replace a saved circuit with a partial/unloaded board.
      if(this.sim.bots.some(b=>!b.ready)){if(notice)this.notice('Wait for all Brainboards to load before saving.');return;}
      const bots=this.sim.bots.map(b=>({id:b.storageId,pose:{...b.pose},designId:b.designId,brain:b.savedBoard}));
      await this.storage.save({bots,tags:this.tags.checked,designs:this.designs.records()});
      this.saveError=null;
      if(notice || this.migrating){this.notice(this.migrating?'Imported browser bots into server object storage.':'Saved bot and brain objects on the server.');this.migrating=false;}
    }catch(e){this.running=false;this.run.textContent='Run';this.saveError='Could not save bots: '+e.message;this.notice(this.saveError);}
  }
  async restore() {
    try {
      let saved=await this.storage.load();if(this.disposed)return;
      // Only seed a world that has never stored bots. An explicitly saved empty
      // collection must not resurrect deleted bots from an old browser copy.
      if(saved.revision===0 && this.storageKey) {
        let backup=null;
        try{backup=localStorage.getItem(this.storageKey);}catch{} // Storage may be disabled; the server still works.
        const old=JSON.parse(backup || 'null');
        if(old?.bots?.length){saved=old;this.migrating=true;}
      }
      if(saved.version!==1 || !Array.isArray(saved.bots) || saved.bots.length>24)throw new Error('Unsupported bot save.');
      this.designs.restore(saved.designs);
      for(const record of saved.bots) {
        const p=record.pose;
        if(!p || ![p.x,p.y,p.yaw].every(Number.isFinite) || !Number.isInteger(p.sectorId) || (record.brain!==null && typeof record.brain!=='string'))throw new Error('Invalid saved bot.');
      }
      for(const record of saved.bots) {
        const bot=new BotBody(this.sim.nextId++,record.pose);bot.storageId=record.id || crypto.randomUUID();bot.designId=record.designId || crypto.randomUUID();bot.savedBoard=record.brain;bot.invalid=!this.sim.fits(bot.pose,bot.radius);this.sim.bots.push(bot);this.makeBoard(bot,record.brain);
      }
      this.sim.sense();this.tags.checked=this.sim.weapons=!!saved.tags;this.select(this.sim.bots[0]?.id);
      this.loaded=true;this.loadControls.forEach(e=>e.disabled=false);this.updateDesignLabels();
      this.onBodies(this.sim.bots);this.draw();
    }catch(e){this.loadError='Could not load bots: '+e.message;this.notice(this.loadError);}
  }
  updateWorld() {
    if(this.disposed)return;
    try {
      this.sim.updateWorld(this.getWorld());const chosen=this.sectors.value;this.sectors.replaceChildren();
      for(const s of this.sim.scene.sectors.values()){const o=document.createElement('option');o.value=s.id;o.textContent='Sector '+s.id;this.sectors.append(o);}
      if(chosen!=='' && this.sim.scene.sectors.has(Number(chosen)))this.sectors.value=chosen;
      const b=this.sim.scene.bounds;this.scale=Math.max((b.maxX-b.minX)/730,(b.maxY-b.minY)/370,.005);this.center={x:(b.minX+b.maxX)/2,y:(b.minY+b.maxY)/2};this.draw();
    }catch(e){this.running=false;this.status.textContent='Cannot simulate this world: '+e.message;}
  }
  draw() {
    if(!this.center)return;const ctx=this.ctx,to=p=>({x:400+(p.x-this.center.x)/this.scale,y:220+(p.y-this.center.y)/this.scale});
    ctx.fillStyle='#0c171e';ctx.fillRect(0,0,800,440);
    const selected=this.sim.bots.find(b=>b.id===this.selected);
    for(const sector of this.sim.scene.sectors.values())for(const edge of sector.segments) {
      const a=to(edge.a),b=to(edge.b);ctx.strokeStyle=sector.id===Number(this.sectors.value)?'#d8eeed':'#516775';ctx.lineWidth=1.5;ctx.setLineDash(edge.portal===null?[]:[4,5]);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
    }
    ctx.setLineDash([]);
    if(selected) {
      const a=to(selected.pose);ctx.lineWidth=1;
      for(const ray of selected.scan){const b=to(ray);ctx.strokeStyle=ray.target===null?'#70e5cf60':'#ffbd69';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.fillStyle=ctx.strokeStyle;ctx.fillRect(b.x-2,b.y-2,4,4);}
    }
    for(const beam of this.sim.beams){const a=to(beam.a),b=to(beam.b);ctx.strokeStyle='#ff7682';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}
    for(const bot of this.sim.bots) {
      const p=to(bot.pose),r=Math.max(5,bot.radius/this.scale);ctx.strokeStyle=bot.id===this.selected?'#fff':colors[(bot.id-1)%colors.length];ctx.fillStyle=bot.invalid?'#d54a64':bot.tagged>0?'#fff':colors[(bot.id-1)%colors.length];ctx.lineWidth=bot.id===this.selected?3:1;
      ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.strokeStyle='#14252b';ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x+Math.cos(bot.pose.yaw)*r*1.5,p.y+Math.sin(bot.pose.yaw)*r*1.5);ctx.stroke();ctx.fillStyle='#fff';ctx.font='12px system-ui';ctx.fillText(bot.name+' / S'+bot.pose.sectorId,p.x+r+4,p.y-4);
    }
    if(this.loadError || this.saveError)this.status.textContent=this.loadError || this.saveError;
    else if(!this.loaded)this.status.textContent='Loading bots and brains from server object storage…';
    else if(performance.now()<this.noticeUntil){} // Leave save/error feedback readable.
    else if(this.placing)this.status.textContent='Click inside sector '+this.sectors.value+' to place a body. Heading 0° points right.';
    else if(selected && !selected.ready)this.status.textContent=selected.name+' · waiting for Brainboard to load.';
    else if(selected?.invalid)this.status.textContent=selected.name+' no longer fits the edited world. Remove it and place a new body.';
    else this.status.textContent=`${this.running?'Running':'Paused'} · ${this.sim.bots.length} bots · ${this.sim.time.toFixed(1)} s · ${selected?selected.name+' in sector '+selected.pose.sectorId+' · '+selected.hits+' tags / '+selected.shots+' shots':'Place a bot to begin.'}`;
    this.telemetry.textContent=selected?Object.entries(selected.outputs).map(([k,v])=>k+' '+v.toFixed(2)).join('   ')+'   |   Lidar '+selected.scan.map(r=>r.distance.toFixed(1)).join(' / ')+' units':'';
  }
  dispose() {
    if(this.disposed)return;this.save();this.disposed=true;clearTimeout(this.saveTimer);cancelAnimationFrame(this.frame);
    document.removeEventListener('visibilitychange',this.onHide);window.removeEventListener('pagehide',this.onExit);
    for(const f of this.frames.values()){f.contentWindow.botBoard?.dispose();f.remove();}this.frames.clear();this.brainPopup.remove();this.popup.remove();
  }
}
