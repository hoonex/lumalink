#!/usr/bin/env python3
import os, re, shutil
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
dist=Path(os.environ.get('LUMA_DIST',Path(__file__).resolve().parents[1]/'dist'))
chrome=os.environ.get('CHROMIUM_FOR_TEST') or shutil.which('chromium') or shutil.which('google-chrome')
MOCK=r"""(() => {
 const state=window.lumaFixture={streams:[],copies:[],mode:'ok',late:null};
 Object.defineProperty(navigator,'clipboard',{value:{writeText(text){
   state.copies.push(text);
   if(state.mode==='fail')return Promise.reject(new Error('clipboard denied'));
   if(state.mode==='late')return new Promise((resolve,reject)=>{state.late=reject});
   return Promise.resolve();
 }}});
 Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async () => {
   const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
   const g=canvas.getContext('2d'), stream=canvas.captureStream(30), track=stream.getVideoTracks()[0];
   state.streams.push(stream);
   function draw(){if(track.readyState==='ended')return;g.fillStyle='#262626';g.fillRect(0,0,640,480);requestAnimationFrame(draw)}
   draw();
   track.applyConstraints=async()=>{};
   track.getCapabilities=()=>({frameRate:{max:30}});
   track.getSettings=()=>({frameRate:30,facingMode:'environment'});
   return stream;
 }});
})();"""
def fresh(browser,w,locale):
 c=browser.new_context(viewport={'width':w,'height':840},locale=locale,reduced_motion='reduce')
 p=c.new_page()
 def serve(route):
  url=urlparse(route.request.url)
  path=dist/(url.path.lstrip('/') or 'index.html')
  if url.netloc!='localhost' or not path.is_file():route.abort();return
  route.fulfill(path=str(path))
 p.route('**/*',serve)
 p.add_init_script(MOCK)
 p.goto('http://localhost/')
 return c,p
def phase(p,value):
 expect(p.locator('body')).to_have_attribute('data-phase',value,timeout=6000)
def copy_state(p,index):
 return p.evaluate('i=>lumaFixture.copies[i]',index)
def still_receiving(p):
 phase(p,'listen')
 assert p.evaluate("document.querySelector('video').srcObject.getVideoTracks()[0].readyState")=='live'
 assert p.evaluate('attemptLog.last') is None
def apply_fixture(p):
 p.evaluate("""() => {
   attemptLog.mark('packet',performance.now());
   attemptLog.observePartial({version:1,total:15,seen:Array.from({length:15},(_,i)=>i<8?1:0),data:'PRIVATE_DEMO_MESSAGE',tag:'PRIVATE_DEMO_TAG'});
 }""")
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=chrome,args=['--no-sandbox','--disable-gpu','--no-zygote','--single-process'])
 for width,locale in [(320,'ko-KR'),(1280,'en-US')]:
  c,p=fresh(b,width,locale)
  p.locator('#rx').click()
  expect(p.locator('#copyLiveAttempt')).to_be_hidden()
  p.locator('#go').click();phase(p,'listen')
  expect(p.locator('#copyLiveAttempt')).to_be_hidden()
  p.locator('#diagnostics summary').click()
  expect(p.locator('#copyLiveAttempt')).to_be_visible()
  assert p.evaluate('document.documentElement.scrollWidth===innerWidth')
  p.wait_for_function('attemptLog.analyzed>=3')
  apply_fixture(p)
  p.locator('#copyLiveAttempt').click()
  p.wait_for_function('lumaFixture.copies.length===1')
  snap=copy_state(p,0)
  assert re.search(r'Snapshot: receiving · furthest: packet',snap),snap
  assert '8/15 B' in snap and 'PRIVATE_DEMO' not in snap and 'Outcome:' not in snap
  still_receiving(p)
  count=p.evaluate('attemptLog.analyzed')
  p.wait_for_function('n=>attemptLog.analyzed>n',arg=count)
  p.evaluate("lumaFixture.mode='fail'")
  p.locator('#copyLiveAttempt').click()
  expect(p.locator('#liveAttemptText')).to_be_visible()
  assert p.locator('#liveAttemptText').input_value()==copy_state(p,1)
  assert p.locator('#liveAttemptText').evaluate('e=>e===document.activeElement&&e.selectionStart===0&&e.selectionEnd===e.value.length')
  assert p.locator('#liveAttemptText').evaluate("e=>e.getBoundingClientRect().top>=0&&e.getBoundingClientRect().bottom<=document.querySelector('.dock').getBoundingClientRect().top"),'fallback must clear dock'
  if os.environ.get('LUMA_TEST_SCREENSHOTS'):
   folder=Path(os.environ['LUMA_TEST_SCREENSHOTS']);folder.mkdir(exist_ok=True,parents=True)
   p.screenshot(path=folder/f'live-{width}.png',animations='disabled')
  still_receiving(p)
  p.evaluate("lumaFixture.mode='late'")
  p.locator('#copyLiveAttempt').click();p.wait_for_function('lumaFixture.late!==null')
  p.locator('#go').click();phase(p,'paused')
  assert p.evaluate("lumaFixture.streams[0].getVideoTracks()[0].readyState")=='ended'
  p.locator('#go').click();phase(p,'listen')
  p.locator('#diagnostics summary').click()
  p.evaluate("lumaFixture.late(Error('old clipboard denied'))")
  expect(p.locator('#liveAttemptText')).to_be_hidden()
  expect(p.locator('#liveAttemptNote')).to_have_text('')
  still_receiving(p)
  p.locator('#go').click();phase(p,'paused')
  p.evaluate("lumaFixture.mode='ok'")
  p.locator('#copyAttempt').click();p.wait_for_function('lumaFixture.copies.length===4')
  assert 'Outcome: stopped' in copy_state(p,3) and 'Snapshot:' not in copy_state(p,3)
  print(f'PASS {width}/{locale}: collapsed copy hidden, snapshot counts no private data, clipboard fallback, continues receiving, stale promise isolated, completed report unchanged')
 b.close()
