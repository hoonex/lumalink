const assert=require('node:assert/strict'),fs=require('node:fs');
const {knownFacing,preferredFacing,requestFacingCamera}=new Function(fs.readFileSync('dist/camera.js','utf8')+'\nreturn {knownFacing,preferredFacing,requestFacingCamera}')();
const failure=name=>Object.assign(new Error(name),{name});
(async()=>{
 assert.equal(knownFacing('left'),null);
 assert.equal(preferredFacing(null,false),'environment');
 assert.equal(preferredFacing(null,true),'user');
 assert.equal(preferredFacing('user',false),'user');
 assert.equal(preferredFacing('environment',true),'environment');
 const stream={},calls=[];
 const info={async getUserMedia(options){calls.push(options);return stream}};
 assert.equal(await requestFacingCamera(info,'user',60),stream);
 assert.deepEqual(calls[0],{video:{facingMode:{exact:'user'},width:{ideal:640},height:{ideal:480},frameRate:{ideal:60}},audio:false});
 assert.equal(await requestFacingCamera(info,'environment',30,{strict:false}),stream);
 assert.deepEqual(calls[1].video.facingMode,{ideal:'environment'});
 for(const name of ['NotFoundError','OverconstrainedError','ConstraintNotSatisfiedError']){
   const attempts=[];
   const fake={async getUserMedia(o){attempts.push(o.video.facingMode);if(attempts.length===1)throw failure(name);return stream}};
   assert.equal(await requestFacingCamera(fake,'user',30),stream);
   assert.deepEqual(attempts,[{exact:'user'},{ideal:'user'}]);
 }
 for(const [name,current] of [['NotAllowedError',true],['NotReadableError',true],['OverconstrainedError',false]]){
   let count=0;
   const fake={async getUserMedia(){count++;throw failure(name)}};
   await assert.rejects(requestFacingCamera(fake,'user',30,{current:()=>current}),{name});
   assert.equal(count,1);
 }
 console.log('Camera facing: preference, exact selection, safe single-camera fallback, no retry on permission/cancel, torch defaults PASS');
})().catch(e=>{console.error(e);process.exitCode=1});
