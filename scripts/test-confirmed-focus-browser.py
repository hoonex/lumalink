#!/usr/bin/env python3
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
import json,os,sys,shutil,tempfile
r=Path(__file__).resolve().parent
baseline='--baseline' in sys.argv
dist=Path(os.getenv('LUMA_DIST',str(r.parent/'dist')))
o=Path(tempfile.mkdtemp(prefix='luma-confirmed-focus-'))
exe=Path(os.getenv('CHROMIUM_FOR_TEST',shutil.which('chromium') or shutil.which('google-chrome') or 'chromium'))
mock=r'''(() => {
 const fx=window.fixture={pending:[], seen:[], stopped:0, created:0, invalid:0};
 const NativeWorker=window.Worker;
 window.Worker=class extends NativeWorker {
   constructor(url,...args) {
    super(url,...args);fx.created++;
    this.addEventListener('message',e=>{
     if(e.data.result?.message!==undefined)fx.seen.push({message:e.data.result.message,receipt:e.data.result.receipt});
    });
   }
   postMessage(data,...params){
    if(data.type==='frame'&&fx.pending.length)data.packets.push(fx.pending.shift());
    super.postMessage(data,...params);
   }
 };
 fx.send=(tag,{text='',corrupt=false}={})=>{
   const symbols=screenPackets(new TextEncoder().encode(text),tag)[0];
   if(corrupt)symbols[symbols.length-1]^=3;
   const reader=new ScreenReader();
   let decoded;
   for(let i=0;i<symbols.length;i++){
    const now=i*220+600;
    const result=reader.sample(symbols[i],now);
    reader.sample(-1,now+120);
    if(result)decoded=result;
   }
   if(decoded)fx.pending.push(decoded);else fx.invalid++;
   return decoded??null;
 };
 Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async opt=>{
   const c=document.createElement('canvas');c.width=640;c.height=480;
   const g=c.getContext('2d'), stream=c.captureStream(30), t=stream.getVideoTracks()[0];
   let done=false;
   function frame(){if(done)return;g.fillStyle='#26242a';g.fillRect(0,0,640,480);requestAnimationFrame(frame)}frame();
   const stop=t.stop.bind(t);t.stop=()=>{if(!done)fx.stopped++;done=true;stop()};
   t.getCapabilities=()=>({frameRate:{max:60},focusMode:['continuous']});
   t.getSettings=()=>({facingMode:opt.video.facingMode.exact||opt.video.facingMode.ideal,frameRate:30});
   t.applyConstraints=()=>Promise.resolve();return stream;
 }});
 Object.defineProperty(navigator,'wakeLock',{value:{request:async()=>({release:async()=>{}})}});
})();'''
tag=[4,5,6,7]
def asset(route):
 u=urlparse(route.request.url); name=u.path.lstrip('/') or 'index.html'
 if u.netloc=='127.0.0.1:4173' and name in {p.name for p in dist.iterdir() if p.is_file()}:
  route.fulfill(path=dist/name,headers={'cache-control':'no-store'})
 else:route.abort()
def phase(p,s):expect(p.locator('body')).to_have_attribute('data-phase',s,timeout=7000)
def take(p):return p.evaluate("document.activeElement.id||document.activeElement.tagName")
def match(p,kind='good'):
 opts={'wrong':{'tag':[4,5,6,8],'opts':{}},'data':{'tag':tag,'opts':{'text':'data'}},'bad':{'tag':tag,'opts':{'corrupt':True}},'good':{'tag':tag,'opts':{}}}[kind]
 result=p.evaluate('(v)=>fixture.send(v.tag,v.opts)',opts)
 if kind=='bad':assert result is None
 else:
  assert result is not None,result
  p.wait_for_function("""([text,tag])=>fixture.seen.some(x=>x.message===text&&String(x.receipt)===String(tag))""",arg=[opts['opts'].get('text',''),opts['tag']],timeout=7000)
def ready(p,lang):
 p.goto('http://127.0.0.1:4173/',wait_until='load')
 if p.locator('html').get_attribute('lang')!=lang:p.locator('#lang').click()
 p.evaluate("()=>{packet={tag:Uint8Array.of(4,5,6,7)};receipt=packet.tag;completedPass=true;phase='sent';status=20;render()}")
 expect(p.locator('#ack')).to_be_visible()
 p.locator('#ack').focus();p.keyboard.press('Enter');phase(p,'ackListen')
 p.wait_for_function("fixture.created===1&&decoderWorker instanceof Worker")
 assert take(p)=='go'
anchors={'viewer':'#viewer','summary':'#diagnostics summary','showMask':'#showMask',
 'cameraFacing':'#cameraFacing','go':'#go','lang':'#lang','BODY':'body'}
hidden_set={'viewer','summary','showMask','cameraFacing'}
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=str(exe),headless=True,args=['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage'],env={**os.environ,'LD_LIBRARY_PATH':str(exe.parent),'XDG_CACHE_HOME':'/tmp'})
 err=[]; rows=[]
 for (width,lang) in ((390,'ko'),(1280,'en')):
  c=b.new_context(viewport={'width':width,'height':844},reduced_motion='reduce')
  c.route('**/*',asset); c.add_init_script(mock)
  p=c.new_page();p.on('pageerror',lambda e:err.append(str(e)))
  for anchor in (*anchors,'background'):
   ready(p,lang)
   actual='viewer' if anchor=='background' else anchor
   assert p.locator('#cameraRate').is_disabled()
   if actual=='showMask':p.locator(anchors['summary']).click()
   if actual=='BODY':p.evaluate('document.activeElement.blur()')
   else:p.locator(anchors[actual]).focus()
   before=take(p)
   assert before==('SUMMARY' if actual=='summary' else actual),(actual,before)
   if width==390 and anchor=='viewer':
    p.screenshot(path=o/f'{"base" if baseline else "patch"}-{width}-before.png')
   if anchor=='background':p.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true})")
   match(p);phase(p,'confirmed')
   p.wait_for_function("!document.getElementById('viewer').getClientRects().length")
   # Focus falling to body after CSS/display changes can update on the next rendered frame.
   p.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
   after=take(p)
   if anchor=='background':want='BODY'
   elif anchor in hidden_set:want='BODY' if baseline else 'go'
   else:want=anchor
   assert after==want,(width,anchor,before,after,want)
   assert p.evaluate("['viewer','vision','cameraPick'].every(k=>document.getElementById(k).hidden)&&document.querySelector('video').srcObject===null&&fixture.stopped===1")
   expect(p.locator('#go')).to_have_text('다른 메시지' if lang=='ko' else 'New message')
   expect(p.locator('#status')).to_have_text('수신을 확인했어요.' if lang=='ko' else 'Delivery confirmed.')
   if anchor=='viewer':
    p.screenshot(path=o/f'{"base" if baseline else "patch"}-{width}-after.png')
    if not baseline:
     p.keyboard.press('Enter');phase(p,'idle')
     p.evaluate("(tag)=>fixture.send(tag)",tag);p.wait_for_timeout(150)
     phase(p,'idle');assert p.evaluate('fixture.pending.length===1&&fixture.stopped===1')
   rows.append({'width':width,'lang':lang,'anchor':anchor,'before':before,'after':after,'expect':want})
  ready(p,lang);p.locator('#viewer').focus()
  match(p,'bad');phase(p,'ackListen');assert take(p)=='viewer'
  match(p,'data');phase(p,'ackListen');assert take(p)=='viewer'
  match(p,'wrong');phase(p,'ackListen');assert take(p)=='viewer'
  expect(p.locator('#status')).to_have_text('다른 메시지의 확인 신호예요.' if lang=='ko' else 'Receipt belongs to a different message.')
  p.locator('#go').focus();p.keyboard.press('Enter');phase(p,'sent')
  assert take(p)=='ack'
  p.evaluate("(tag)=>fixture.send(tag)",tag)
  p.wait_for_timeout(250);phase(p,'sent');assert take(p)=='ack'
  assert p.evaluate("fixture.pending.length===1&&fixture.stopped===1&&fixture.invalid===1")
  ready(p,lang);p.locator('#lang').focus()
  p.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))")
  phase(p,'sent');assert take(p)=='lang' and p.evaluate('fixture.stopped===1')
  p.evaluate("(tag)=>fixture.send(tag)",tag);p.wait_for_timeout(250);phase(p,'sent');assert take(p)=='lang'
  print(f"PASS {width}/{lang}: focus matrix (4 hidden + 4 control), CRC rejection, data, different valid receipt, manual stop, background lifecycle, stale packet ignored",flush=True)
 b.close()
 assert not err,err
print(json.dumps(rows,indent=2))
