// Separate color-pilot path for faint sources. Never widens the ordinary
// receiver's threshold; never accepts a payload without strong FEC + CRC.
const WEAK_STEP=8, WEAK_SAMPLES=64, WEAK_MAX_LANES=4, WEAK_RATE=27;
class WeakLightFinder {
  constructor(){
    this.columns=Math.ceil(WIDTH/WEAK_STEP);
    this.tiles=new Array(this.columns*Math.ceil(HEIGHT/WEAK_STEP));
    this.score=new Uint8Array(this.tiles.length);this.best=new Int32Array(this.tiles.length);
    this.lanes=[];this.time=-Infinity;
  }
  frame(rgba,now){
    if(now-this.time<WEAK_RATE)return {};
    if(now-this.time>1600){this.lanes.length=0;this.tiles.fill(undefined)}
    const previousFrame=this.time;
    this.time=now;this.score.fill(0);
    for(let y=0;y<HEIGHT;y++){
      const row=(y>>3)*this.columns;
      for(let x=0;x<WIDTH;x++){
        const p=4*(y*WIDTH+x), i=row+(x>>3);
        const r=rgba[p],g=rgba[p+1],b=rgba[p+2];
        const q=Math.max(r,g,b)-Math.min(r,g,b);
        if(q>this.score[i]){this.score[i]=q;this.best[i]=p}
      }
    }
    let packet,hint;
    const color=p=>{
      if(p<0)return [0,0,0];
      const r=rgba[p],g=rgba[p+1],b=rgba[p+2],low=Math.min(r,g,b);
      return [(r-low)*3,(g-low)*3,(b-low)*3];
    };
    const current=[];
    for(const active of this.lanes){
      if(now-active.lastLight>650)continue;
      let p=-1,score=6;
      // Active lanes follow one coherent neighborhood including across
      // tile edges; they cannot stitch consecutive bright pixels across a tile.
      for(let y=Math.max(0,active.y-2);y<=Math.min(HEIGHT-1,active.y+2);y++)for(let x=Math.max(0,active.x-2);x<=Math.min(WIDTH-1,active.x+2);x++){
        if((x-active.x)*(x-active.x)+(y-active.y)*(y-active.y)>5||
           Math.abs(x-active.originX)>7||Math.abs(y-active.originY)>7)continue;
        const q=4*(y*WIDTH+x),r=rgba[q],g=rgba[q+1],b=rgba[q+2];
        const value=Math.max(r,g,b)-Math.min(r,g,b);
        if(value>score||value===score&&value>=7&&x===active.x&&y===active.y){score=value;p=q}
      }
      if(p>=0){active.x=(p/4)%WIDTH;active.y=Math.floor(p/4/WIDTH);active.lastLight=now}
      const rgb=color(p);
      const result=active.reader.observe(rgb,Math.max(...rgb),now);
      packet ||= result;
      if(p>=0&&!active.lit)active.lastEdge=now;
      if(!hint||active.reader.recovery?.active)hint={x:(active.x+.5)/WIDTH,y:(active.y+.5)/HEIGHT,
        radius:WEAK_STEP/WIDTH,kind:'screen',locked:!!active.reader.recovery?.active,stamp:active.lastEdge};
      active.lit=p>=0;
      current.push(active);
    }
    this.lanes=current;
    for(let i=0;i<this.tiles.length;i++){
      const lit=this.score[i]>=7;
      let t=this.tiles[i];
      if(!t){
        if(!lit)continue;
        t=this.tiles[i]={history:new Float32Array(WEAK_SAMPLES*4),count:0,cursor:0,edges:[],lit:false,lastLight:now};
      }
      if(!lit&&now-t.lastLight>1600){t.count=0;t.edges.length=0;t.lit=false;continue}
      if(lit&&!t.count&&now-previousFrame>0&&now-previousFrame<=90){
        // A previously sampled frame below threshold is known neutral even
        // if this tile hadn't allocated its pulse history yet.
        const off=t.cursor*4;
        t.history[off]=previousFrame;t.history[off+1]=0;t.history[off+2]=0;t.history[off+3]=0;
        t.cursor=(t.cursor+1)%WEAK_SAMPLES;t.count=1;
      }
      const p=lit?this.best[i]:-1,rgb=color(p),pos=t.cursor*4;
      t.history[pos]=now;t.history[pos+1]=rgb[0];t.history[pos+2]=rgb[1];t.history[pos+3]=rgb[2];
      t.cursor=(t.cursor+1)%WEAK_SAMPLES;t.count=Math.min(WEAK_SAMPLES,t.count+1);
      if(lit&&!t.lit){
        const x=(p/4)%WIDTH,y=Math.floor(p/4/WIDTH),[r,g,b]=rgb;
        const symbol=g>=Math.max(r,b)?1:r>=b&&b<r*.92?0:r>g+.035?3:2;
        t.edges.push({symbol,now,x,y});if(t.edges.length>3)t.edges.shift();
        if(current.length<WEAK_MAX_LANES&&t.edges.length===3){
          const [a,b,c]=t.edges;
          const near=(u,v)=>Math.hypot(u.x-v.x,u.y-v.y)<=2.25;
          const close=t.edges.slice(1).every((u,k)=>Math.abs(u.now-t.edges[k].now-220)<53);
          const pilot=SCREEN_STRONG_SYNC.some((_,j)=>j+2<SCREEN_STRONG_SYNC.length&&t.edges.every((u,k)=>u.symbol===SCREEN_STRONG_SYNC[j+k]));
          if(close&&pilot&&near(a,b)&&near(b,c)&&!current.some(v=>Math.hypot(v.x-x,v.y-y)<=6)){
            const reader=new GlowSample(0,0,0,false,true);
            for(let ix=t.count;ix>0;ix--){
              const k=((t.cursor+WEAK_SAMPLES-ix)%WEAK_SAMPLES)*4;
              if(t.history[k]<a.now-220)continue;
              const old=[t.history[k+1],t.history[k+2],t.history[k+3]];
              reader.observe(old,Math.max(...old),t.history[k]);
            }
            current.push({reader,x,y,originX:x,originY:y,lastLight:now,lastEdge:now,lit:true});
            if(!hint)hint={x:(x+.5)/WIDTH,y:(y+.5)/HEIGHT,radius:WEAK_STEP/WIDTH,kind:'screen',locked:false,stamp:now};
          }
        }
      }
      t.lit=lit;if(lit)t.lastLight=now;
    }
    return {packet,hint};
  }
}
