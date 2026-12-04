import hashlib,json,os,statistics,subprocess,time
from pathlib import Path
root=Path(__file__).resolve().parent
mode=Path(os.environ.get('LUMA_RELEASE_ROOT',root.parents[1])).resolve()
video=Path(os.environ.get('LUMA_TEST_VIDEO','./fixture.mp4')).resolve()
frames=Path(os.environ.get('LUMA_TEST_FRAMES','.')).resolve()
msg=hashlib.sha256(b'QA!').hexdigest()
env={**os.environ,"LUMA_REPLAY_JSON":"1","LUMA_SOURCE_DIR":str(mode/'dist')}
cases={'vfr':(['node',str(mode/'scripts/replay-video.cjs'),str(video),'--crop','8,8,144,104','--expect',msg],3)}
for kind in ['dual','mono','dark']:
 cases[kind]=(['node',str(mode/'tests/replay-optical.cjs'),str(frames/(kind+'.rgba')),'24',msg if kind!='dark' else 'none'],1)
for case,(cmd,rounds) in cases.items():
 times={'reference':[],'bundled':[]};expected=None
 for k in range(rounds):
  for arm in (['reference','bundled'] if k%2==0 else ['bundled','reference']):
   start=time.monotonic()
   run=subprocess.run(cmd,env={**env,"LUMA_REPLAY_REFERENCE":'1' if arm=='reference' else '0'},capture_output=True,text=True,check=True)
   wall=time.monotonic()-start
   assert run.stderr=='',run.stderr
   data=json.loads(run.stdout)
   if expected is None:expected=data
   assert expected==data,(case,arm,data,expected)
   times[arm].append(wall)
   print(json.dumps({'fixture':case,'arm':arm,'repeat':k+1,'seconds':wall,'summary':data}),flush=True)
 summary={key:statistics.median(value) for key,value in times.items()}
 print(json.dumps({'median':case,'times':summary,'ratio':summary['reference']/summary['bundled'],'rounds_per_arm':rounds}),flush=True)
