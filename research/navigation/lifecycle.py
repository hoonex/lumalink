#!/usr/bin/env python3
from pathlib import Path
from urllib.parse import urlsplit
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from playwright.sync_api import sync_playwright
import hashlib,json,os,subprocess,tarfile,tempfile,io,shutil
r=Path(__file__).resolve().parent
assets=tempfile.TemporaryDirectory(prefix='luma-v54-')
dist=Path(assets.name)/'dist'
if 'LUMA_DIST' in os.environ:
 import shutil
 shutil.copytree(os.environ['LUMA_DIST'],dist)
else:
 archive=subprocess.check_output(['git','-C',str(r.parents[1]),'archive','c7c48589183768268f077669b5498e2193a1a3b5','dist'])
 with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
  tar.extractall(assets.name,filter='data')
assert hashlib.sha256((dist/'app.js').read_bytes()).hexdigest()=='1e7aecb7e0108e7bb13cc1685cac66a46ed50ba566ef7e55314ae393f7cd654c'
exe=Path(os.environ.get('CHROMIUM_FOR_TEST') or shutil.which('chromium') or shutil.which('google-chrome') or 'chromium')
fixture=(r/"fixture.js").read_text()
class Server(SimpleHTTPRequestHandler):
 def do_GET(self):
  if self.path=='/away':
   self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers();self.wfile.write(b'<!doctype html><title>Away</title>');return
  super().do_GET()
 def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Server,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}'
long='Hello, goodbye. '+('x'*35)
tag=[4,5,6,7]
snapshot="""()=>({phase,ui:document.body.dataset.phase,nonce:idNonce,lifecycle,track:stream!==null,video:document.querySelector('video').srcObject!==null,worker:decoderWorker!==null,stopped:fixture.stopped,opened:fixture.opened,torch:fixture.torch,screen:$('lamp').classList.contains('on'),partial:resumeMemory.get(performance.now())?.seen??null,tag:receipt&&Array.from(receipt),outcome:attemptLog?.last?.outcome??null})"""
def prepare(p,kind):
 p.goto(url+'/')
 p.evaluate("""()=>{const report=()=>{sessionStorage.lastOutgoing=JSON.stringify({nonce:idNonce,lifecycle,phase,stopped:fixture.stopped,torch:fixture.torch})};window.addEventListener('pagehide',report);document.addEventListener('visibilitychange',()=>{if(document.hidden)report()});}""")
 if kind in ('receive','partial'):
  p.locator('#rx').click();p.locator('#go').click();p.wait_for_function("phase==='listen'")
  if kind=='partial':
   assert p.evaluate("([tag,text])=>fixture.send(tag,{text})",[tag,long])
   p.wait_for_function("resumeMemory.get(performance.now())")
 elif kind=='ack':
  p.evaluate("()=>{packet={tag:new Uint8Array([4,5,6,7])};receipt=packet.tag;completedPass=true;phase='sent';status=20;render()}")
  p.locator('#ack').click()
  p.wait_for_function("phase==='ackListen'")
 elif kind=='torch':
  p.evaluate("()=>document.getElementById('source').value='torch'");p.evaluate("()=>{render();document.getElementById('test').click()}")
  p.wait_for_function("fixture.torch")
 elif kind=='already-sent':
  p.evaluate("()=>{packet={tag:new Uint8Array([4,5,6,7])};receipt=packet.tag;completedPass=true;phase='sent';status=20;render()}")
 elif kind in ('received-result','confirmed-result'):
  p.evaluate("(kind)=>{receive=kind==='received-result';packet={tag:Uint8Array.of(4,5,6,7)};receipt=packet.tag;phase=receive?'received':'confirmed';status=receive?17:21;message='fixture result';render()}",kind)
 elif kind=='completed-pass':
  p.evaluate("()=>{packet={tag:new Uint8Array([4,5,6,7])};receipt=packet.tag;completedPass=true;activeKind='send';phase='sending';status=18;render()}")
 return p.evaluate(snapshot)
with tempfile.TemporaryDirectory(prefix="luma-bfcache-") as profile, sync_playwright() as pw:
 c=pw.chromium.launch_persistent_context(profile,executable_path=str(exe),headless=True,ignore_default_args=['--disable-back-forward-cache'],args=['--no-sandbox','--disable-dev-shm-usage','--enable-features=BackForwardCache'],env={**os.environ,'LD_LIBRARY_PATH':str(exe.parent),'XDG_CACHE_HOME':'/tmp'})
 c.add_init_script(fixture)
 for kind in ['already-sent','receive','partial','ack','torch','completed-pass']:
  p=c.new_page()
  diagnostics=[]
  cdp=p.context.new_cdp_session(p);cdp.send('Page.enable');cdp.on('Page.backForwardCacheNotUsed',lambda data: diagnostics.append(data))
  if kind=='already-sent':print(json.dumps({'test':'browser','version':cdp.send('Browser.getVersion')['product']}),flush=True)
  before=prepare(p,kind)
  p.goto(url.replace('127.0.0.1','localhost')+'/away')
  p.go_back(wait_until='commit')
  p.wait_for_url(url+'/')
  p.wait_for_function("lifecycle.some(e=>e[0]==='pageshow')")
  after=p.evaluate(snapshot);outgoing=p.evaluate('JSON.parse(sessionStorage.lastOutgoing||"null")')
  print(json.dumps({'test':'chromium-history','kind':kind,'before':before,'after':after,'bfcacheNotUsed':diagnostics,'outgoing':outgoing}),flush=True)
  assert not any(after[k] for k in ('track','video','worker','torch','screen')),after
  if after['nonce']==before['nonce'] and kind=='partial' and after['phase']=='paused':
   p.locator('#go').click()
   p.wait_for_function("phase==='listen'")
   p.wait_for_function("decoderWorker")
   num=p.evaluate("([tag,text])=>screenPackets(new TextEncoder().encode(text),tag).length",[tag,long])
   for part in range(1,num):
    assert p.evaluate("([tag,text,part])=>fixture.send(tag,{text,part})",[tag,long,part])
   p.wait_for_function("phase==='received'")
   assert p.evaluate("message")==long
   print(json.dumps({'test':'resume-missing-chunks','kind':kind,'passed':True}),flush=True)
  p.go_forward(wait_until='commit')
  p.wait_for_url(url.replace('127.0.0.1','localhost')+'/away')
  p.close()
 # Record pagehide-only, visibility-only, and both sequences as event-order isolation,
 # NOT as evidence of a browser actually issuing such an order.
 for kind in ['receive','partial','ack','torch','completed-pass','already-sent','received-result','confirmed-result']:
  for seq in ['pagehide', 'hidden', 'pagehide hidden','hidden pagehide']:
   p=c.new_page();before=prepare(p,kind)
   p.evaluate("""(seq)=>{for(const event of seq.split(' ')){
      if(event==='pagehide')window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
      else {Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))}
    }
    delete document.hidden;if(seq.includes('hidden'))document.dispatchEvent(new Event('visibilitychange'));if(seq.includes('pagehide'))window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));}""",seq)
   after=p.evaluate(snapshot)
   print(json.dumps({'test':'synthetic-event-order','kind':kind,'seq':seq,'before':before,'after':after}),flush=True)
   assert not any(after[k] for k in ('track','video','worker','torch','screen')),after
   expected={'receive':'paused','partial':'paused','ack':'sent','torch':'idle','completed-pass':'idle'}
   assert after['phase']==(before['phase'] if seq=='pagehide' else expected.get(kind,before['phase'])),(kind,seq,before,after)
   assert after['ui']==after['phase']
   assert after['opened']==before['opened'],(kind,seq)
   if kind in ('already-sent','received-result','confirmed-result'):
    assert after['tag']==before['tag']==tag
   if kind=='partial' and after['phase']=='paused':
    p.locator('#go').click()
    p.wait_for_function("phase==='listen'")
    num=p.evaluate("([tag,text])=>screenPackets(new TextEncoder().encode(text),tag).length",[tag,long])
    for part in range(1,num):
     assert p.evaluate("([tag,text,part])=>fixture.send(tag,{text,part})",[tag,long,part])
    p.wait_for_function("phase==='received'")
    assert p.evaluate("message")==long
    print(json.dumps({'test':'resume-missing-chunks','kind':kind,'seq':seq,'passed':True}),flush=True)
   if kind=='ack' and after['phase']=='sent':
    assert after['tag']==tag
    p.locator('#ack').click()
    p.wait_for_function("phase==='ackListen'")
    assert p.evaluate("(tag)=>fixture.send(tag)",tag)
    p.wait_for_function("phase==='confirmed'")
    assert p.evaluate("fixture.opened===2&&fixture.stopped===2&&stream===null")
    print(json.dumps({'test':'resume-matching-receipt','kind':kind,'seq':seq,'passed':True}),flush=True)
   p.close()
 c.close()
