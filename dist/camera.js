const knownFacing = value => value==='user'||value==='environment' ? value : null;
const preferredFacing = (saved,ack) => knownFacing(saved) || (ack?'user':'environment');

async function requestFacingCamera(media,facing,fps,{strict=true,current=()=>true}={}){
  if(!media?.getUserMedia)throw Error('camera');
  const constraints = kind => ({
    video:{facingMode:{[kind]:facing},width:{ideal:640},height:{ideal:480},frameRate:{ideal:fps}},
    audio:false
  });
  try{
    return await media.getUserMedia(constraints(strict?'exact':'ideal'));
  }catch(error){
    if(!strict||!current()||!['OverconstrainedError','NotFoundError','ConstraintNotSatisfiedError'].includes(error?.name))throw error;
    // Single-camera desktops and some older phones expose no exact match.
    // Keep the receiver usable, but don't label an unreported camera as front/rear.
    return media.getUserMedia(constraints('ideal'));
  }
}
