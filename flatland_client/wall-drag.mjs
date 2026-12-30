// Gesture state is independent of redraws and incoming world replacements.
// Screen-up pushes away; Shift-drag left/right rotates around the grab's
// vertical axis. Shift and the world-space pivot are sampled at the grab.
export class WallDrag {
  constructor(hit,camera,pointer,rotate=false) {
    const wall=hit.wall;
    const side=wall.n.x*camera.x+wall.n.y*camera.y-wall.c-wall.k*camera.z;
    this.away=side>=0?-1:1;
    this.wid=wall.id;this.lineId=wall.lineId;this.pivotZ=hit.z;
    this.grab={x:hit.x,y:hit.y,z:hit.z};
    this.start={...pointer};this.pointer={...pointer};this.sent=rotate?pointer.x:pointer.y;
    this.rotate=rotate;this.moved=false;
    this.unitsPerPixel=Math.max(.25,Math.hypot(hit.x-camera.x,hit.y-camera.y))/(640/(2*Math.tan(Math.PI/5)));
  }
  move(pointer) {
    this.pointer={...pointer};
    if(Math.hypot(pointer.x-this.start.x,pointer.y-this.start.y)>4)this.moved=true;
  }
  take() {
    if(!this.moved)return null;
    const delta=this.rotate?this.pointer.x-this.sent:this.sent-this.pointer.y;
    if(Math.abs(delta)<1e-8)return null;
    const scale=this.rotate?.15:this.unitsPerPixel;
    // Bound each request to the server's per-edit limits; leave any remaining
    // motion pending so a large release event cannot silently lose movement.
    const limit=this.rotate?30:500;
    const amount=Math.max(-limit,Math.min(limit,delta*scale));
    this.sent+=(this.rotate?1:-1)*amount/scale;
    return {op:'editWall3D',wid:this.wid,lineId:this.lineId,pivotZ:this.pivotZ,
      ...(this.rotate?{rotate:amount,pivotX:this.grab.x,pivotY:this.grab.y}:{push:amount*this.away,tilt:0})};
  }
}
