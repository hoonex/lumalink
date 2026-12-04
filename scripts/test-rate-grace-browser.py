#!/usr/bin/env python3
import json, os, sys, time, shutil, tempfile
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parent
baseline='--baseline' in sys.argv
assets=Path(os.getenv('LUMA_DIST',str(root.parent/'dist')))
out=Path(tempfile.mkdtemp(prefix='luma-rate-grace-'))
exe=Path(os.getenv('CHROMIUM_FOR_TEST',shutil.which('chromium') or shutil.which('google-chrome') or 'chromium'))
mock=r'''(() => {
 const data=window.fake={plans:[], requests:[], tracks:[], plays:[], errors:[]};
 const pending=[], streams=[];
 addEventListener('unhandledrejection', e=>data.errors.push(String(e.reason)));
 const play=HTMLMediaElement.prototype.play;
 HTMLMediaElement.prototype.play=function(){ data.plays.push(performance.now()); return play.call(this) };
 data.settle=(i,outcome)=>pending[i]?.[outcome]();
 data.end=i=>streams[i].getVideoTracks()[0].dispatchEvent(new Event('ended'));
 Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async opt=>{
   const i=data.tracks.length;
   const facing=opt.video.facingMode.exact||opt.video.facingMode.ideal;
   const rate=opt.video.frameRate.ideal;
   data.requests.push({facing,rate,exact:!!opt.video.facingMode.exact});
   const c=document.createElement('canvas');c.width=640;c.height=480;
   const g=c.getContext('2d');
   const stream=c.captureStream(30),t=stream.getVideoTracks()[0];
   const obs={calls:[],stops:0,configured:rate,at:0};
   streams.push(stream);data.tracks.push(obs);
   function frame(){if(obs.stops)return;g.fillStyle='#26242a';g.fillRect(0,0,640,480);requestAnimationFrame(frame)}frame();
   const stop=t.stop.bind(t);t.stop=()=>{obs.stops++;stop()};
   t.getCapabilities=()=>({frameRate:{max:120},focusMode:['continuous'],torch:true});
   t.getSettings=()=>({facingMode:facing,frameRate:obs.configured});
   t.applyConstraints=caps=>{
     obs.calls.push(caps);
     if(!caps.frameRate)return Promise.resolve();
     obs.at=performance.now();
     const settle=()=>{if(!obs.stops)obs.configured=caps.frameRate.ideal};
     const plan=data.plans[i]||'ok';
     if(plan==='ok'){settle();return Promise.resolve()}
     if(plan==='reject')return Promise.reject(Error('optional rate rejected'));
     if(plan==='throw')throw Error('optional rate synchronous throw');
     return new Promise((resolve,reject)=>pending[i]={
       resolve:()=>{settle();resolve()},reject:()=>reject(Error('late camera-rejected rate'))});
   };
   return stream;
 }});
 Object.defineProperty(navigator,'wakeLock',{value:{request:async()=>({release:async()=>{}})}});
})();'''
def route_asset(route):
 u=urlparse(route.request.url)
 file=u.path.lstrip('/') or 'index.html'
 if u.netloc=='127.0.0.1:4173' and file in {x.name for x in assets.iterdir() if x.is_file()}:
  route.fulfill(path=assets/file,headers={'cache-control':'no-store'})
 else: route.abort()
def phase(p,x,ms=8000): expect(p.locator('body')).to_have_attribute('data-phase',x,timeout=ms)
def seen(p,expr):p.wait_for_function(expr,timeout=8000)
def get(p):return p.evaluate("({requests:fake.requests,tracks:fake.tracks,plays:fake.plays,errors:fake.errors})")
def nav(p,kind,width,plans):
 p.goto('http://127.0.0.1:4173/',wait_until='load')
 if p.locator('html').get_attribute('lang')!='en':p.locator('#lang').click()
 if kind=='receive':
  p.locator('#rx').click()
  phase(p,'idle')
 elif kind=='ack':
  p.evaluate("() => {packet={tag:Uint8Array.of(4,5,6,7)};receipt=packet.tag;completedPass=true;phase='sent';status=20;render()}")
  phase(p,'sent')
 p.evaluate('(ps)=>fake.plans=ps',plans)
 assert p.evaluate('innerWidth === document.documentElement.clientWidth'),width
 assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
def start(p,kind):
 b=p.locator('#go' if kind=='receive' else '#ack')
 b.focus()
 p.keyboard.press('Enter')
def clean(p,count,kind):
 assert get(p)['tracks'][count]['stops']==1
 if kind=='ack':assert p.evaluate('Array.from(packet.tag)')==[4,5,6,7]
 assert not get(p)['errors']
def active(kind):return 'listen' if kind=='receive' else 'ackListen'
def stopped(kind):return 'paused' if kind=='receive' else 'sent'
def grid(p,width):
 for kind in ('receive','ack'):
  nav(p,kind,width,['pending','ok'])
  start(p,kind)
  seen(p,'fake.tracks[0]?.calls.length===1')
  assert p.locator('#cameraRate').is_disabled()
  if baseline:
   p.wait_for_timeout(1050)
   phase(p,'opening')
   assert get(p)['plays']==[]
   p.screenshot(path=out/f'current-{kind}-{width}.png')
   p.locator('#go').click();phase(p,stopped(kind));clean(p,0,kind)
   p.evaluate("fake.settle(0,'reject')");p.wait_for_timeout(50)
   phase(p,stopped(kind));clean(p,0,kind)
   print(f'BASELINE {width}/{kind}: still opening after 1050ms, no play; cancellable')
   continue
  phase(p,active(kind))
  s=get(p)
  ms=round(s['plays'][0]-s['tracks'][0]['at'])
  assert 710<=ms<=2000,ms
  assert s['requests']==[{'facing':'environment' if kind=='receive' else 'user','rate':60,'exact':True}],s
  assert s['tracks'][0]['calls']==[{'frameRate':{'ideal':120}}],s
  assert s['tracks'][0]['configured']==60,s
  assert p.locator('#cameraRate').is_disabled()
  p.screenshot(path=out/f'candidate-{kind}-{width}.png')
  if kind=='receive':
   p.locator('#diagnostics summary').click()
   expect(p.locator('#fps')).to_contain_text('Configured 60')
  # Late settle on same live track: no focus enqueue; diagnostics reports measured settings.
  p.evaluate("fake.settle(0,'resolve')")
  if kind=='receive': expect(p.locator('#fps')).to_contain_text('Configured 120')
  assert len(get(p)['tracks'][0]['calls'])==1
  p.locator('#go').click();phase(p,stopped(kind));clean(p,0,kind)
  p.locator('#cameraRate').select_option('30')
  start(p,kind);phase(p,active(kind))
  s=get(p)
  assert s['requests'][1]['rate']==30 and s['requests'][1]['exact']
  assert s['tracks'][1]['calls']==[{'frameRate':{'ideal':30}},{'advanced':[{'focusMode':'continuous'}]}],s
  assert s['tracks'][1]['configured']==30
  if kind=='ack':assert p.evaluate('Array.from(packet.tag)')==[4,5,6,7]
  p.locator('#go').click();phase(p,stopped(kind))
  for case in ('cancel','ended'):
   nav(p,kind,width,['pending','ok'])
   start(p,kind);seen(p,'fake.tracks[0]?.calls.length===1')
   if case=='cancel':p.locator('#go').click()
   else:p.evaluate('fake.end(0)')
   phase(p,stopped(kind));clean(p,0,kind)
   assert not get(p)['plays'],get(p)
   start(p,kind);phase(p,active(kind))
   p.evaluate("fake.settle(0,'reject')");p.wait_for_timeout(800)
   phase(p,active(kind));clean(p,0,kind)
   s=get(p);assert len(s['plays'])==1 and len(s['tracks'][0]['calls'])==1,s
   assert s['tracks'][1]['stops']==0 and len(s['tracks'][1]['calls'])==2
   p.locator('#go').click();phase(p,stopped(kind));clean(p,1,kind)
  for case in ('reject','throw'):
   nav(p,kind,width,[case])
   start(p,kind);phase(p,active(kind))
   s=get(p);assert 0<=s['plays'][0]-s['tracks'][0]['at']<700,s
   assert len(s['tracks'][0]['calls'])==2,s
   p.locator('#go').click();phase(p,stopped(kind));clean(p,0,kind)
  print(f'PASS {width}/{kind}: pending grace {ms}ms; late success settings; next 30; cancel/ended+restart isolation & late rejection; early rejection/throw')
 # Torch test uses an isolated fake track, never real output. 30 getUserMedia and only on/off constraints.
 nav(p,'torch',width,['pending'])
 p.locator('#sendOptions summary').click()
 p.locator('#source').select_option('torch')
 p.locator('#test').click()
 seen(p,'fake.tracks[0]?.calls.length===1')
 phase(p,'idle')
 s=get(p)
 assert s['requests']==[{'facing':'environment','rate':30,'exact':False}]
 assert s['tracks'][0]['calls']==[{'advanced':[{'torch':True}]},{'advanced':[{'torch':False}]}],s
 assert not s['errors'] and s['tracks'][0]['stops']==1
 print(f'PASS {width}/torch: unchanged 30 ideal environment, torch-only on/off')
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=str(exe),headless=True,args=['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage'],env={**os.environ,'LD_LIBRARY_PATH':str(exe.parent),'XDG_CACHE_HOME':'/tmp'})
 errors=[]
 for width in (320,1280):
  c=b.new_context(viewport={'width':width,'height':800},reduced_motion='reduce')
  c.route('**/*',route_asset);c.add_init_script(mock)
  p=c.new_page();p.on('pageerror',lambda err:errors.append(str(err)))
  grid(p,width)
 b.close()
 assert not errors,errors
