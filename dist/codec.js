const UNIT=320, MONO_UNIT=160, MONO_TRAINING=3, LIMIT=64;
function crc(bytes){
  let value=0xffff;
  for(const byte of bytes){
    value^=byte<<8;
    for(let bit=0;bit<8;bit++)value=((value<<1)^((value&0x8000)?0x1021:0))&0xffff;
  }
  return value;
}
function pulses(bytes,id){
  const body=id?[128+bytes.length,...id,...bytes]:[bytes.length,...bytes],check=crc(body);
  body.push(check>>8,check&255);
  const widths=[...TRAINING,...SYNC].map(units=>units*UNIT);
  for(const byte of body)for(let bit=7;bit>=0;bit--)widths.push(UNIT*(1+((byte>>bit)&1)));
  return widths;
}
// Still the same tagged, checksummed data. A fixed-length brightness cell
// uses complementary dark time (one or two units) after each white pulse.
function monoCells(bytes,id){
  return pulses(bytes,id).slice(TRAINING.length-MONO_TRAINING).map(width=>{
    const units=width/UNIT;
    return [units*MONO_UNIT,(3-units)*MONO_UNIT];
  });
}
function monoDuration(length){
  return 500+(MONO_TRAINING+SYNC.length+8*(length+7))*3*MONO_UNIT;
}
class Receiver{
  constructor(){this.reset()}
  reset(){this.receipt=null;this.frame=null;this.bits=0;this.byte=0;this.corrected=false}
  pulse(ms){
    if(ms>UNIT*3.8&&ms<UNIT*6.8){this.reset();this.frame=[];return}
    if(!this.frame)return;
    this.byte=(this.byte<<1)|Number(ms>UNIT*1.5);
    if(++this.bits!==8)return;
    this.frame.push(this.byte);this.bits=0;this.byte=0;
    const tagged=(this.frame[0]&128)!==0,length=this.frame[0]&127;
    if((!length&&!tagged)||length>LIMIT){this.reset();return}
    if(this.frame.length!==length+3+(tagged?4:0))return;
    const frame=this.frame.slice();this.reset();
    const valid=()=>crc(frame.slice(0,-2))===(frame.at(-2)<<8|frame.at(-1));
    if(!valid()){
      let repaired=null;
      // Preserve the length header. Accept one unique CRC-protected correction.
      for(let index=1;index<frame.length;index++)for(let bit=0;bit<8;bit++){
        frame[index]^=1<<bit;
        if(valid()){if(repaired)return null;repaired=frame.slice()}
        frame[index]^=1<<bit;
      }
      if(!repaired)return null;
      frame.splice(0,frame.length,...repaired);this.corrected=true;
    }
    this.receipt=tagged?frame.slice(1,5):null;
    try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(frame.slice(tagged?5:1,-2)))}catch{return null}
  }
}
