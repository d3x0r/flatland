// Minor cells occupy 2..20 pixels; every tenth line is a major grid line.
export function gridSpacing(scale) {
  if(!Number.isFinite(scale) || scale<=0) throw new Error('Invalid grid scale');
  return 10 ** Math.floor(Math.log10(scale*20)+1e-12);
}

// Preserve sub-cell motion between events; snap the live server-side point so
// another editor moving it does not make our next drag jump to an old position.
export function gridDragDelta(state,point,dx,dy,step,key) {
  if(state.key!==key || state.step!==step) {state.x=state.y=0; state.key=key; state.step=step;}
  const x=point.x+dx+state.x, y=point.y+dy+state.y;
  const snappedX=Math.round(x/step)*step, snappedY=Math.round(y/step)*step;
  state.x=x-snappedX; state.y=y-snappedY;
  return {x:snappedX-point.x,y:snappedY-point.y};
}
