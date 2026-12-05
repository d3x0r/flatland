import {JSOX} from '../node_modules/jsox/lib/jsox.mjs';
import {classes,World} from '../flatland_client/flatland.classes.mjs';
classes.setEncoders(JSOX); classes.setDecoders(JSOX);

export const encodeWorld = world => JSOX.stringify(world);
// Read bytes directly: native object revival cannot resolve every cyclic wall
// reference. Let the same JavaScript decoder as the client restore the graph.
export function readWorldData(file) {
  if(!file.id) return Promise.resolve(undefined);
  return new Promise(resolve=>file.folder.volume.storage.readRaw(file.id,resolve));
}
export function decodeWorld(data) {
  if(data instanceof ArrayBuffer || ArrayBuffer.isView(data)) data=new TextDecoder().decode(data);
  // ObjectStorage's initial put encodes a string; subsequent writeRaw calls
  // contain the world document directly. Support both existing disk formats.
  if(typeof data==='string') data=JSOX.parse(data);
  if(typeof data==='string') data=JSOX.parse(data);
  if(!(data instanceof World)) throw new Error('Stored document is not a Flatland world');
  return data.restoreSectorOwners();
}
