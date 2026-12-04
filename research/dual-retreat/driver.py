import json, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parent
src=Path(os.environ.get('LUMA_SOURCE_DIR',root.parents[1]/'dist'))
js='\n'.join((src/f'{f}.js').read_text() for f in ['codec','tracker','fec','screen','calibration','glow','capture','dual','weak','focus'])
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox','--disable-gpu','--no-zygote','--single-process'])
 pg=b.new_page()
 pg.evaluate('(config)=>{ globalThis.lumaFilter = config.label; globalThis.lumaLiteral = config.literal }',{'label':os.environ.get('LUMA_CASE'),'literal':os.environ.get('LUMA_LITERAL')=='1'})
 for line in pg.evaluate('(source) => eval(source)',js+'\n'+(root/'retreat.js').read_text()):
  print(json.dumps(line,separators=(',',':')))
 b.close()
