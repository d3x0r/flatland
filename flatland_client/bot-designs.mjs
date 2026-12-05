import {JSOX} from '../node_modules/jsox/lib/jsox.mjs';

export function circuitKey(circuit) {
  return JSON.stringify(JSOX.parse(circuit),(key,value)=>{
    if(typeof value==='number' && !Number.isFinite(value))return {$number:String(value)};
    if(value && typeof value==='object' && !Array.isArray(value))return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]));
    return value;
  });
}

// Circuit descriptions may be shared; Brain/Neuron instances never are.
export class BotDesigns {
  constructor(bots,apply,newId=()=>crypto.randomUUID()){this.bots=bots;this.apply=apply;this.newId=newId;this.designs=new Map();}
  members(bot){return this.bots().filter(b=>b.designId===bot.designId);}
  name(id){return this.designs.get(id)?.name || 'Loading design';}
  newName(base='Brain design') {
    const used=new Set([...this.designs.values()].map(d=>d.name));let name=base.slice(0,80),n=2;
    while(used.has(name)){const suffix=' '+n++;name=base.slice(0,80-suffix.length)+suffix;}
    return name;
  }
  restore(designs=[]) {for(const d of designs)this.designs.set(d.id,{name:d.name,circuit:d.circuit,key:circuitKey(d.circuit)});}
  records(){return [...this.designs].map(([id,d])=>({id,name:d.name,circuit:d.circuit}));}
  assign(id,bot) {
    const design=this.designs.get(id);if(!design)throw new Error('Choose an available brain design.');
    bot.designId=id;bot.savedBoard=design.circuit;
  }
  rename(id,name) {
    name=name.trim();if(!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name))throw new Error('Use a design name of 1–80 characters.');
    const design=this.designs.get(id);if(!design)throw new Error('Wait for the design to load.');
    design.name=name;
  }
  ready(bot,circuit,loaded=circuit) {
    bot.boardKey=circuitKey(circuit);
    if(!this.designs.has(bot.designId))this.designs.set(bot.designId,{name:this.newName(),circuit:loaded,key:circuitKey(loaded)});
    bot.savedBoard=this.designs.get(bot.designId).circuit;
    // An edit may have arrived while this bot's iframe was still loading.
    if(circuitKey(loaded)!==this.designs.get(bot.designId).key)this.apply(bot,bot.savedBoard);
  }
  copy(source,target) {
    if(!source.ready || !source.savedBoard)throw new Error('Wait for the source Brainboard to load.');
    target.designId=source.designId;target.savedBoard=source.savedBoard;
  }
  edit(bot,circuit,onlyThisBot=false) {
    const key=circuitKey(circuit),previous=this.designs.get(bot.designId);
    if(bot.boardKey===key || previous?.key===key)return false;
    bot.boardKey=key;
    let name=previous?.name || this.newName();
    if(onlyThisBot && this.members(bot).length>1){bot.designId=this.newId();name=this.newName(name.slice(0,73)+' (copy)');}
    this.designs.set(bot.designId,{name,circuit,key});
    for(const member of this.members(bot)) {
      member.savedBoard=circuit;
      if(member!==bot)this.apply(member,circuit);
    }
    return true;
  }
}
