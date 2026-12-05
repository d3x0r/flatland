// The wire format contains data only. Brainboard's JSOX circuit is opaque to
// the server; it is decoded by Brainboard, never evaluated as server code.
export function validateBots(value) {
  if(!value || !Array.isArray(value.bots) || value.bots.length>24 || typeof value.tags!=='boolean')
    throw new Error('Invalid bot collection');
  const ids=new Set(),designs=new Map();let bytes=0;
  const bots=value.bots.map(bot=>{
    if(!bot || typeof bot.id!=='string' || !/^[\w-]{1,80}$/.test(bot.id) || ids.has(bot.id))throw new Error('Invalid or duplicate bot ID');
    ids.add(bot.id);
    const p=bot.pose;
    if(!p || ![p.x,p.y,p.yaw].every(Number.isFinite) || !Number.isSafeInteger(p.sectorId) || p.sectorId<0)
      throw new Error('Invalid bot position');
    if(typeof bot.brain!=='string' || bot.brain.length>2_000_000)throw new Error('Invalid Brainboard circuit');
    bytes+=bot.brain.length;if(bytes>8_000_000)throw new Error('Bot circuits are too large');
    // Older clients omitted designId. Keep their circuits independent.
    const designId=bot.designId ?? 'legacy:'+bot.id;
    if(typeof designId!=='string' || !/^[\w:.-]{1,160}$/.test(designId))throw new Error('Invalid brain design ID');
    if(designs.has(designId) && designs.get(designId)!==bot.brain)throw new Error('Shared brain designs must have the same circuit');
    designs.set(designId,bot.brain);
    return {id:bot.id,pose:{x:p.x,y:p.y,yaw:p.yaw,sectorId:p.sectorId},designId,brain:bot.brain};
  });
  const result={bots,tags:value.tags};
  if(value.designs!==undefined) {
    if(!Array.isArray(value.designs) || value.designs.length>256)throw new Error('Invalid brain design library');
    const library=new Map();
    result.designs=value.designs.map(d=>{
      if(!d || typeof d.id!=='string' || !/^[\w:.-]{1,160}$/.test(d.id) || library.has(d.id))throw new Error('Invalid or duplicate brain design ID');
      if(typeof d.name!=='string' || !d.name.trim() || d.name.trim().length>80 || /[\x00-\x1f\x7f]/.test(d.name))throw new Error('Invalid brain design name');
      if(typeof d.circuit!=='string' || d.circuit.length>2_000_000)throw new Error('Invalid brain design circuit');
      bytes+=d.circuit.length;if(bytes>16_000_000)throw new Error('Brain design library is too large');
      const record={id:d.id,name:d.name.trim(),circuit:d.circuit};library.set(d.id,record);return record;
    });
    for(const bot of bots)if(library.get(bot.designId)?.circuit!==bot.brain)throw new Error('Bot circuit does not match its design');
  }
  return result;
}
