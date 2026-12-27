# Opens pages in Chrome with and without WebGL. Google's renderer has none.
#   python3 scripts/quality/check-without-webgl.py https://openroadguide.com / /poi/okmulgee
# Every line must say ok. CRASH means Google may be seeing an empty page.
import sys
from playwright.sync_api import sync_playwright
base=sys.argv[1]; paths=sys.argv[2:]
with sync_playwright() as p:
    for mode,args in (('webgl',['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']),('nowebgl',['--disable-gpu','--disable-webgl','--disable-webgl2','--disable-3d-apis','--disable-software-rasterizer'])):
        import os
        b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=args+['--no-sandbox'],proxy={'server':os.environ['HTTPS_PROXY'],'bypass':'localhost'} if os.environ.get('HTTPS_PROXY') else None)
        c=b.new_context(ignore_https_errors=False,viewport={'width':820,'height':1000})
        for u in paths:
            g=c.new_page(); errs=[]
            g.on('pageerror',lambda e:errs.append(str(e)[:200]))
            g.on('console',lambda m:errs.append('C:'+m.text[:160]) if m.type=='error' else None)
            try:g.goto(base+u,wait_until='load',timeout=45000);g.wait_for_timeout(3500)
            except Exception as e:errs.append('NAV '+str(e)[:120])
            t=g.inner_text('body')
            print(mode,u,'chars',len(t),"CRASH" if "couldn" in t[:200] else 'ok',[e for e in errs if 'ERR_' not in e][:3]);g.close()
        b.close()
