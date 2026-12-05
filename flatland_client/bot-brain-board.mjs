import {BrainBoard} from '/node_modules/@d3x0r/brainboard/body/board/brainshell.mjs';
import {Neuron} from '/node_modules/@d3x0r/brainboard/body/brain/neuron.mjs';
import {DirDeltaMap} from '/node_modules/@d3x0r/brainboard/body/board/peice.mjs';
import {JSOX} from '/node_modules/jsox/lib/jsox.mjs';
import {circuitKey} from './bot-designs.mjs';

let shell,body,host,rows=new Map(),generation=0;
const status=document.getElementById('status'),rowContainer=document.getElementById('rows');
const node=psv=>psv.o || psv;
function edited(){queueMicrotask(()=>{if(body?.ready)host.changed();});}
function addRow(piece,psv) {
  if(rows.has(psv))return;
  const n=node(psv),synapse='gain' in n,row=document.createElement('tr'),name=document.createElement('td'),controls=document.createElement('td'),value=document.createElement('td');
  name.textContent=piece.name;row.append(name,controls,value);
  let field;
  if(synapse || (n.type!=='External' && n.type!=='Exporter')) {
    const input=document.createElement('input');input.type='number';input.step='.05';input.value=synapse?n.gain:n.threshold;
    input.setAttribute('aria-label',piece.name+(synapse?' gain':' threshold'));
    input.onchange=()=>{const v=Number(input.value);if(input.value.trim() && Number.isFinite(v) && Math.abs(v)<=10){n[synapse?'gain':'threshold']=v;edited();}};
    controls.append(input);field=input;
    if(!synapse) {
      const select=document.createElement('select');select.setAttribute('aria-label',piece.name+' algorithm');
      for(const [label,v] of Object.entries(Neuron.algo)){const o=document.createElement('option');o.textContent=label;o.value=v;select.append(o);}
      select.value=n.algorithm;select.onchange=()=>{n.algorithm=Number(select.value);edited();};controls.append(select);
    }
  }
  row.onclick=()=>{for(const {row} of rows.values())row.classList.remove('selected');row.classList.add('selected');shell.select(psv);};
  rowContainer.append(row);rows.set(psv,{row,value,n,field,synapse});
}
function layers() {const result=[];for(let l=shell.board.rootLayer?.prior;l;l=l.prior)result.push(l);return result;}
function seed(wired) {
  const board=shell.board,ports=new Map();let input=0,output=0;
  for(const connector of shell.connectors) {
    const isInput=body.stem.Inputs.list.includes(connector.connector),x=isInput?3:27,y=isInput?3+input++*4:3+output++*8;
    const layer=board.AddLayer(connector.peice,x,y,connector);ports.set(connector.connector.name,layer);addRow(connector.peice,layer.psvInstance);
  }
  if(!wired)return;
  const obstacle=board.AddLayer(shell.NeuronPeice,17,19);obstacle.psvInstance.threshold=.35;obstacle.psvInstance.algorithm=Neuron.algo.analog;
  addRow(shell.NeuronPeice,obstacle.psvInstance);ports.set('Obstacle',obstacle);
  const usedFrom=new Map(),usedTo=new Map(),order=[2,1,3,0,4,7,5,6];
  const connect=(from,to,gain)=>{
    const a=ports.get(from),b=ports.get(to),ai=usedFrom.get(a)||0,bi=usedTo.get(b)||0;
    const start=DirDeltaMap[order[ai]],end=DirDeltaMap[(order[bi]+4)%8];usedFrom.set(a,ai+1);usedTo.set(b,bi+1);
    const via=board.BeginPath(shell.NervePeice,a.x+start.x,a.y+start.y,a);if(!via)throw new Error('Could not start preset wire');
    via.psvInstance.gain=gain;via.LayPath(b.x+end.x,b.y+end.y);
    if(!board.EndPath(false,b.x+end.x,b.y+end.y,via,b))throw new Error('Could not connect preset wire');
  };
  connect('Bias','Forward',.8);connect('Lidar 0°','Obstacle',1);
  connect('Lidar -30°','Obstacle',.25);connect('Lidar 30°','Obstacle',.25);
  connect('Obstacle','Forward',-1);connect('Obstacle','Turn right',1.4);
  connect('Lidar -90°','Turn right',.6);connect('Lidar 90°','Turn left',.6);
  connect('Bump','Reverse',.5);connect('Target ahead','Fire',1);
}
async function build(saved,wired=true) {
  const version=++generation;
  body.ready=false;body.brain.clear();shell?.dispose();rows.clear();rowContainer.replaceChildren();
  const container=document.getElementById('board');container.replaceChildren();
  shell=new BrainBoard(body.brain,container);shell.board.canvas.width=720;shell.board.canvas.height=1150;shell.board.SetScale(1);
  shell.board.canvas.setAttribute('aria-label','Bot neural wiring board');
  shell.addEventListener('added',(piece,psv)=>{addRow(piece,psv);if(body.ready)edited();});
  shell.addEventListener('removed',(piece,psv)=>{rows.get(psv)?.row.remove();rows.delete(psv);if(body.ready)edited();});
  // Keep Brainboard's graph and routed wires; scope its Load/Save commands to
  // this bot instead of the example's single global localStorage key.
  shell.hMenu.reset();
  shell.hMenu.addItem('Add neuron',()=>{const b=shell.board;b.PutPeice(shell.NeuronPeice,b.wX,b.wY);});
  shell.hMenu.addItem('Add tick oscillator',()=>{const b=shell.board;b.PutPeice(shell.TickOscillatorPeice,b.wX,b.wY);});
  shell.hMenuComponents=shell.hMenu.addMenu('Body inputs / outputs');shell.RebuildComponentPopups();
  const zoom=shell.hMenu.addMenu('Zoom');for(const [text,n] of [['Large',0],['Medium',1],['Small',2]])zoom.addItem(text,()=>{shell.board.SetScale(n);draw();});
  shell.hMenu.separate();shell.hMenu.addItem('Save bots',()=>host.save());
  // Via routing uses the sprite grid as well as its visual tiles. Wait for
  // image dimensions on the first uncached visit before laying preset wires.
  const images=shell.board.peices.flatMap(p=>p.image?.on?[p.image.on,p.image.off,...(p.image.range || [])]:[p.image]);
  await Promise.all(images.filter(i=>i?.decode).map(i=>i.decode()));
  if(version!==generation)return;
  if(saved)shell.load(saved);else seed(wired);
  shell.board.canvas.addEventListener('mouseup',edited);
  body.ready=true;status.textContent='Body ports connected to the simulation. Lidar: 0 = clear, 1 = contact.';draw();
}
async function applyDesign(circuit) {
  if(!body?.ready)return; // The host retains the newest design until ready().
  const before=JSOX.parse(shell.save()),after=JSOX.parse(circuit);
  const shape=items=>circuitKey(JSOX.stringify(items.map(item=>({...item,p:null}))));
  if(shape(before)===shape(after)) {
    // Parameter-only edits keep this brain's own activation and cycle caches.
    layers().forEach((layer,i)=>layer.peice.setMsg(layer.psvInstance,after[i].p));
    for(const {row,n} of rows.values()){const select=row.querySelector('select');if(select)select.value=n.algorithm;}
    draw();
  }else {
    await build(circuit);
    status.textContent='Shared wiring updated; this brain’s node values restarted.';
  }
  host.ready(shell.save(),circuit);
}
async function replaceDesign(circuit) {
  // A different design starts with fresh node values, even if its layout matches.
  for(const name of Object.keys(body.outputs))body.outputs[name]=0;
  document.getElementById('scope').value='shared';
  await build(circuit);
  host.ready(shell.save(),circuit);
}
function draw() {
  if(!shell)return;
  shell.board.BoardRefresh();
  const ctx=shell.board.ctx,cell=shell.board.cellSize;
  ctx.font='12px system-ui';ctx.textAlign='center';
  for(const layer of layers())if(!layer.flags.bRoute) {
    const x=8+(shell.board.board_origin_x+layer.x)*cell.width,y=8+(shell.board.board_origin_y+layer.y+1.7)*cell.height;
    const label=layer.peice.name;ctx.fillStyle='#092027df';ctx.fillRect(x-55,y-11,110,16);ctx.fillStyle='#fff';ctx.fillText(label,x,y+1);
  }
  for(const {value,n,field,synapse} of rows.values()){
    const v=n.value;value.textContent=Number.isFinite(v)?v.toFixed(2):'—';
    if(field && document.activeElement!==field)field.value=synapse?n.gain:n.threshold;
  }
}
const report=error=>{body.ready=false;status.textContent='Could not open board: '+error.message;host.error(error);};
window.attachBot=async(bot,callbacks,saved)=>{
  body=bot;host=callbacks;document.getElementById('title').textContent=bot.name+' · Brainboard';
  try{await build(saved);host.ready(shell.save(),saved || shell.save());}catch(error){report(error);}
};
window.botBoard={draw,applyDesign,replaceDesign,onlyThisBot:()=>document.getElementById('scope').value==='private',
  sharing:(name,members)=>document.getElementById('sharing').textContent=`${name} · used by ${members.join(', ')} · runtime values stay separate`,
  save:()=>body?.ready?shell?.save():null,dispose:()=>{generation++;shell?.dispose();shell=null;}};
document.getElementById('save').onclick=()=>host?.save();
document.getElementById('preset').onclick=()=>build(null,true).then(edited).catch(report);
document.getElementById('blank').onclick=()=>build(null,false).then(edited).catch(report);
