// One write at a time; edits during a write remain dirty for the next idle save.
export function idleSave(write, {delay=1000,onError=console.error,setTimer=setTimeout,clearTimer=clearTimeout}={}) {
  let timer=null, running=null, revision=0, saved=0, cancelled=false;
  function schedule() {
    if(cancelled) return;
    if(timer!==null) clearTimer(timer);
    timer=setTimer(()=>{timer=null; if(running){schedule(); return;} void flush(false).catch(onError);},delay);
  }
  async function flush(force=true) {
    if(timer!==null) {clearTimer(timer); timer=null;}
    if(running) {await running; return flush(force);}
    if(cancelled || saved===revision) return;
    const version=revision;
    running=Promise.resolve().then(()=>{if(!cancelled) return write();});
    try {await running; saved=version;}
    finally {running=null; if(!cancelled && saved!==revision && timer===null) schedule();}
    if(force && !cancelled && saved!==revision) return flush(force);
  }
  return {
    changed(){if(!cancelled){revision++; schedule();}},
    flush,
    async cancel(){cancelled=true; if(timer!==null) clearTimer(timer); timer=null; if(running) await running.catch(()=>{});},
  };
}
