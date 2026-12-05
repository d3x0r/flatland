// Serialize writes from this editor; each acknowledgement supplies the next
// revision. A stale or uncertain writer stops rather than replacing newer data.
export class BotStorage {
  constructor(request,worldName){this.request=request;this.worldName=worldName;this.revision=null;this.tail=Promise.resolve();this.blocked=null;}
  async load(){const data=await this.request({op:'loadBots',worldName:this.worldName});this.revision=data.revision;return data;}
  save(data) {
    const snapshot=structuredClone(data);
    const work=this.tail.then(async()=>{
      if(this.blocked)throw this.blocked;
      if(this.revision===null)throw new Error('Bots have not loaded from the server');
      try {
        const result=await this.request({op:'saveBots',worldName:this.worldName,revision:this.revision,data:snapshot});
        this.revision=result.revision;return result;
      }catch(error){
        if(error.code==='BOT_CONFLICT' || /timed out|Not connected/.test(error.message))this.blocked=error;
        throw error;
      }
    });
    this.tail=work.catch(()=>{});return work;
  }
}
