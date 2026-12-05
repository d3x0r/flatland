import {World} from '../flatland_client/flatland.classes.mjs';
import {validateBots} from './bot-records.mjs';

const CATALOG = 'flatland-object-worlds-v1';
const pools = {names:'nameSet', textures:'textureSet', lines:'lineSet', walls:'wallSet', sectors:'sectorSet'};
const links = {names:[], textures:['name'], lines:[], walls:['line','start','end','into','peelMate','sector'], sectors:['wall','name','texture']};
const vector = v => ({x:v.x,y:v.y,z:v.z});
const ray = r => ({o:vector(r.o),n:vector(r.n)});
const copy = value => value == null ? value : structuredClone(value);

// Plain records let ObjectStorage own cross-file references without invoking
// Flatland's whole-world JSOX reviver (which needs an active World to allocate).
function describe(kind,object,ref) {
  const data = {kind,id:object.id};
  switch(kind) {
    case 'names': return {...data,name:object.name,flags:copy(object.flags)};
    case 'textures': return {...data,name:ref(object.name),color:copy(object.color),flags:copy(object.flags)};
    case 'lines': return {...data,r:ray(object.r),from:object.from,to:object.to,planeTilt:object.planeTilt};
    case 'walls': return {...data,line:ref(object.line),start:ref(object.start),end:ref(object.end),
      into:ref(object.into),peelMate:ref(object.peelMate),sector:ref(object.sector),
      start_at_end:object.start_at_end,end_at_end:object.end_at_end};
    case 'sectors': return {...data,r:ray(object.r),wall:ref(object.wall),name:ref(object.name),texture:ref(object.texture),floorHeight:object.floorHeight,ceilingHeight:object.ceilingHeight};
    default: throw new Error('Unknown geometry kind: '+kind);
  }
}

// A storage-independent view for migration checks and tooling. References are
// pool addresses here; on disk they are actual ObjectStorage references.
export function describeWorld(world) {
  const refs=new Map();
  for(const kind of Object.keys(pools)) for(const object of world[kind])
    if(object) refs.set(object,{kind,id:object.id});
  const ref=value=>value && typeof value==='object' ? refs.get(value) : value;
  return Object.fromEntries([['name',world.name],...Object.keys(pools).map(kind=>
    [kind,Array.from(world[kind],object=>object ? describe(kind,object,ref) : null)])]);
}

export class ObjectWorldStore {
  #catalog;
  #mirrors = new Map();
  #tracked = new Map();
  #tail = Promise.resolve();
  constructor(storage) { this.storage=storage; }
  trackWorld(key,world) {
    // Capture identity immediately, before the idle timer or any async reads.
    // A deleted/recreated pool slot must not inherit the old record's ID.
    const sources=new Map();
    for(const kind of Object.keys(pools)) for(const object of world[kind])
      if(object) sources.set(kind+':'+object.id,object);
    const mirror=this.#mirrors.get(key);
    if(mirror) for(const [id,entry] of mirror.entries) {entry.source=sources.get(id) || null;entry.bound=true;}
    else this.#tracked.set(key,sources);
  }
  #enqueue(work) {
    const result=this.#tail.then(work);
    this.#tail=result.catch(()=>{});
    return result;
  }
  async #open() {
    if(!this.#catalog) {
      const catalog=await this.storage.get(CATALOG);
      if(catalog && catalog.version!==1) throw new Error('Unsupported object-world catalog');
      this.#catalog=catalog || {version:1,worlds:[]};
    }
    return this.#catalog;
  }
  async #put(object,options) {
    const id=await this.storage.put(object,options);
    if(!id) throw new Error('ObjectStorage did not confirm the write');
    return id;
  }
  #signature(data) {
    return JSON.stringify(data,(key,value)=>{
      const id=value && typeof value==='object' && this.storage.stored.get(value);
      if(id) return {$ref:id};
      // The native decoder returns keys in sorted order, independent of the
      // order used when the record was first constructed.
      if(value && typeof value==='object' && !Array.isArray(value))
        return Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]]));
      return typeof value==='number' && !Number.isFinite(value) ? {$number:String(value)} : value;
    });
  }
  async #records(manifest,{reconcile=false}={}) {
    if(!manifest || manifest.version!==1 || manifest.kind!=='world') throw new Error('Invalid object-world manifest');
    const records=new Map();
    for(const kind of Object.keys(pools)) {
      if(!Array.isArray(manifest[kind])) throw new Error('Missing object pool: '+kind);
      for(let index=0;index<manifest[kind].length;index++) {
        const reference=manifest[kind][index];
        const record=await reference;
        if(record==null) {
          if(reference!=null && !reconcile) throw new Error('Missing '+kind+' record at '+index);
          continue;
        }
        if(record.kind!==kind || record.id!==index) throw new Error('Invalid '+kind+' record at '+index);
        records.set(kind+':'+index,record);
      }
    }
    // Await direct references only. Traversing recursively would loop through
    // wall adjacency and portals; ObjectStorage restores shared identity.
    for(const record of records.values()) for(const field of links[record.kind]) {
      record[field]=await record[field];
      const target=record[field];
      if(!reconcile && target && typeof target==='object' && records.get(target.kind+':'+target.id)!==target)
        throw new Error('Reference outside world: '+record.kind+'.'+field);
    }
    return records;
  }
  async #mirror(key) {
    if(this.#mirrors.has(key)) return this.#mirrors.get(key);
    const catalog=await this.#open();
    const item=catalog.worlds.find(item=>item.key===key);
    const manifest=item ? await this.storage.get(item.object) : {kind:'world',version:1};
    const entries=new Map();
    // A crash can leave new edges written before the membership manifest.
    // The primary world will replace those edges; a viewer load stays strict.
    if(item) for(const [memberKey,record] of await this.#records(manifest,{reconcile:true})) {
      // Sign a shallow copy so the record itself is not reduced to its ID.
      entries.set(memberKey,{record,source:this.#tracked.get(key)?.get(memberKey) || null,bound:this.#tracked.has(key),signature:this.#signature({...record}),persisted:true});
    }
    const mirror={manifest,entries,signature:item ? this.#signature({...manifest}) : null};
    this.#mirrors.set(key,mirror);
    this.#tracked.delete(key);
    return mirror;
  }
  saveWorld(key,name,world) {
    return this.#enqueue(async()=>{
      const mirror=await this.#mirror(key), catalog=await this.#open();
      if(mirror.manifest.bots)await this.#botState(mirror);
      const entries=new Map(), objects=new Map();
      const manifest={kind:'world',version:1,name:world.name};
      // Bot records are authoritative here, unlike the geometry mirror.
      for(const field of ['bots','botRevision','botTags','brainDesigns'])
        if(field in mirror.manifest)manifest[field]=mirror.manifest[field];
      const stats={created:0,updated:0,manifest:false,catalog:false};
      // Capture a coherent geometry snapshot before any storage awaits.
      for(const kind of Object.keys(pools)) {
        manifest[kind]=Array.from(world[kind],object=>{
          if(!object) return null;
          const memberKey=kind+':'+object.id;
          let entry=mirror.entries.get(memberKey);
          if(!entry || (entry.bound && entry.source!==object))
            entry={record:{kind,id:object.id},source:object,signature:null,persisted:false};
          entry.source=object; entry.bound=true;
          entries.set(memberKey,entry); objects.set(object,entry.record);
          return entry.record;
        });
      }
      const ref=object=>{
        if(object==null || typeof object!=='object') return object;
        const record=objects.get(object);
        if(!record) throw new Error('Geometry references an object outside its pools');
        return record;
      };
      const snapshots=[...entries.values()].map(entry=>({entry,data:describe(entry.record.kind,entry.source,ref)}));
      // Allocate stable object IDs before writing any edges, including cycles.
      for(const {entry} of snapshots) if(!entry.persisted) {
        await this.#put(entry.record); entry.persisted=true; stats.created++;
      }
      // Keep allocated IDs if a later write fails and this batch is retried.
      mirror.entries=entries;
      for(const {entry,data} of snapshots) {
        const signature=this.#signature(data);
        if(signature===entry.signature) continue;
        Object.assign(entry.record,data);
        await this.#put(entry.record);
        entry.signature=signature; stats.updated++;
      }
      const signature=this.#signature(manifest);
      if(signature!==mirror.signature) {
        Object.assign(mirror.manifest,manifest);
        await this.#put(mirror.manifest);
        mirror.signature=signature; stats.manifest=true;
      }
      const object=this.storage.stored.get(mirror.manifest);
      if(!object) throw new Error('World manifest has no storage identity');
      let item=catalog.worlds.find(item=>item.key===key);
      if(!item || item.object!==object || item.name!==name || mirror.catalogDirty) {
        if(!item) catalog.worlds.push(item={key});
        Object.assign(item,{name,object}); mirror.catalogDirty=true;
        await this.#put(catalog,{id:CATALOG});
        mirror.catalogDirty=false; stats.catalog=true;
      }
      return stats;
    });
  }
  listWorlds() { return this.#enqueue(async()=>copy((await this.#open()).worlds)); }
  async #botState(mirror) {
    if(!mirror.bots) {
      const bots=new Map(),designs=new Map();
      for(const ref of mirror.manifest.brainDesigns || []) {
        const design=await ref;
        if(design?.kind!=='brain-design' || typeof design.circuit!=='string' || designs.has(design.id))throw new Error('Invalid brain design library');
        designs.set(design.id,{record:design,signature:this.#signature({...design}),persisted:true});
      }
      for(const ref of mirror.manifest.bots || []) {
        const record=await ref,brain=await record?.brain;
        if(record?.kind!=='bot' || brain?.kind!=='brain')throw new Error('Missing bot or brain object');
        record.brain=brain;
        const design=brain.design ? await brain.design : {kind:'brain-design',version:1,id:'legacy:'+record.id,circuit:brain.circuit};
        if(design?.kind!=='brain-design' || typeof design.circuit!=='string')throw new Error('Missing brain design object');
        if(brain.design)brain.design=design;
        if(designs.has(design.id) && designs.get(design.id).record!==design)throw new Error('Duplicate brain design identity');
        designs.set(design.id,{record:design,signature:this.#signature({...design}),persisted:!!this.storage.stored.get(design)});
        if(bots.has(record.id))throw new Error('Duplicate stored bot ID');
        bots.set(record.id,{record,brain,design,
          bodySignature:this.#signature({...record}),brainSignature:this.#signature({...brain})});
      }
      // Replace promises with their resolved identities before signing/writing.
      mirror.bots=bots;mirror.designs=designs;
      if(mirror.manifest.brainDesigns)mirror.manifest.brainDesigns=[...designs.values()].map(d=>d.record);
      if(mirror.manifest.bots)mirror.manifest.bots=[...bots.values()].map(b=>b.record);
      mirror.signature=this.#signature({...mirror.manifest});
    }
    return {version:1,revision:mirror.manifest.botRevision || 0,tags:!!mirror.manifest.botTags,
      designs:[...mirror.designs.values()].map(d=>({id:d.record.id,name:d.record.name || 'Brain '+d.record.id.slice(-8),circuit:d.record.circuit})),
      bots:[...mirror.bots.values()].map(b=>({id:b.record.id,pose:copy(b.record.pose),designId:b.design.id,brain:b.design.circuit}))};
  }
  loadBots(key) {
    return this.#enqueue(async()=>{
      if(!(await this.#open()).worlds.some(w=>w.key===key))throw new Error('World is not stored yet');
      return this.#botState(await this.#mirror(key));
    });
  }
  saveBots(key,expectedRevision,value) {
    // Copy/validate before entering the queue, so callers cannot mutate a save.
    const snapshot=validateBots(value);
    return this.#enqueue(async()=>{
      if(!(await this.#open()).worlds.some(w=>w.key===key))throw new Error('World is not stored yet');
      const mirror=await this.#mirror(key),current=await this.#botState(mirror);
      if(!Number.isSafeInteger(expectedRevision) || expectedRevision!==current.revision) {
        const error=new Error('Bots changed in another editor. Reopen Bot lab to load the saved version.');
        error.code='BOT_CONFLICT';throw error;
      }
      // Older clients have no library field. Preserve names and unused designs.
      if(!snapshot.designs) {
        const designs=new Map(current.designs.map(d=>[d.id,d]));
        for(const bot of snapshot.bots)designs.set(bot.designId,{id:bot.designId,name:designs.get(bot.designId)?.name || 'Brain '+bot.designId.slice(-8),circuit:bot.brain});
        snapshot.designs=[...designs.values()];
      }
      if(current.revision>0 && mirror.manifest.brainDesigns && !mirror.botDirty && [...mirror.bots.values()].every(b=>b.brain.version===2) && this.#signature(snapshot)===this.#signature({bots:current.bots,tags:current.tags,designs:current.designs}))return {revision:current.revision};
      mirror.botDirty=true;
      const entries=new Map();
      for(const description of snapshot.designs) {
        const data={kind:'brain-design',version:1,...description};
        let design=mirror.designs.get(description.id);
        if(!design){design={record:data,signature:null,persisted:false};mirror.designs.set(description.id,design);}
        const signature=this.#signature(data);
        if(!design.persisted || signature!==design.signature){Object.assign(design.record,data);await this.#put(design.record);design.persisted=true;design.signature=signature;}
      }
      for(const bot of snapshot.bots) {
        const design=mirror.designs.get(bot.designId).record;
        let entry=mirror.bots.get(bot.id);
        if(!entry) {
          const brain={kind:'brain',version:2,design};await this.#put(brain);
          const record={kind:'bot',version:1,id:bot.id,pose:bot.pose,brain};await this.#put(record);
          entry={record,brain,design,bodySignature:this.#signature({...record}),brainSignature:this.#signature({...brain})};
        } else {
          const brain={kind:'brain',version:2,design},bs=this.#signature(brain);
          if(bs!==entry.brainSignature){delete entry.brain.circuit;Object.assign(entry.brain,brain);await this.#put(entry.brain);entry.brainSignature=bs;}
          entry.design=design;
          const record={kind:'bot',version:1,id:bot.id,pose:bot.pose,brain:entry.brain},ps=this.#signature(record);
          if(ps!==entry.bodySignature){Object.assign(entry.record,record);await this.#put(entry.record);entry.bodySignature=ps;}
        }
        entries.set(bot.id,entry);
      }
      const previous={...mirror.manifest};
      const library=new Map(snapshot.designs.map(d=>[d.id,mirror.designs.get(d.id)]));
      const data={...mirror.manifest,bots:[...entries.values()].map(b=>b.record),brainDesigns:[...library.values()].map(d=>d.record),botRevision:current.revision+1,botTags:snapshot.tags};
      Object.assign(mirror.manifest,data);
      try{await this.#put(mirror.manifest);}catch(error){
        for(const key of ['bots','botRevision','botTags','brainDesigns']){if(key in previous)mirror.manifest[key]=previous[key];else delete mirror.manifest[key];}
        throw error;
      }
      mirror.bots=entries;mirror.designs=library;mirror.botDirty=false;mirror.signature=this.#signature({...mirror.manifest});
      return {revision:data.botRevision};
    });
  }
  loadWorld(key) {
    return this.#enqueue(async()=>{
      const item=(await this.#open()).worlds.find(item=>item.key===key);
      if(!item) return null;
      const manifest=await this.storage.get(item.object);
      const records=await this.#records(manifest);
      const world=new World(), members=new Map();
      for(const record of records.values()) members.set(record,world[pools[record.kind]].getById(record.id));
      const ref=value=>value && typeof value==='object' ? members.get(value) : value;
      for(const record of records.values()) {
        const object=members.get(record);
        switch(record.kind) {
          case 'names': object.name=record.name; object.flags=copy(record.flags); break;
          case 'textures': object.name=ref(record.name); object.color=copy(record.color); object.flags=copy(record.flags); break;
          case 'lines': object.r.set(record.r); object.from=record.from; object.to=record.to; object.planeTilt=record.planeTilt ?? 0; break;
          case 'walls':
            for(const field of links.walls) object[field]=ref(record[field]);
            object.start_at_end=record.start_at_end; object.end_at_end=record.end_at_end; break;
          case 'sectors':
            object.r.set(record.r);
            object.floorHeight=record.floorHeight ?? 0;object.ceilingHeight=record.ceilingHeight ?? 3;
            for(const field of links.sectors) object[field]=ref(record[field]);
            object.dirty=true; break;
        }
      }
      // Preserve trailing holes too: pool indices remain wire-compatible.
      for(const kind of Object.keys(pools)) world[kind].length=manifest[kind].length;
      world.name=manifest.name;
      for(const sector of world.sectors) if(sector) {
        const seen=new Set(), end=[true]; let wall=sector.wall;
        do {
          if(!wall || seen.has(wall) || seen.size>world.walls.length) throw new Error('Broken sector boundary');
          seen.add(wall); wall.sector=sector; wall=wall.next(end);
        } while(wall!==sector.wall);
      }
      this.trackWorld(key,world);
      return world;
    });
  }
  deleteWorld(key) {
    return this.#enqueue(async()=>{
      const catalog=await this.#open();
      catalog.worlds=catalog.worlds.filter(item=>item.key!==key);
      await this.#put(catalog,{id:CATALOG});
      this.#mirrors.delete(key);
      this.#tracked.delete(key);
      // Leave unreachable records intact; external references retain identity.
      // A later garbage collector can reclaim them after checking other roots.
    });
  }
  flush(){return this.#enqueue(()=>{});}
}
