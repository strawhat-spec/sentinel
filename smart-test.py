"""Run python smart-test.py after node browser-build.mjs with Playwright Chromium."""
from playwright.sync_api import sync_playwright
import threading,http.server,os
from pathlib import Path
name='sentinel'
routes='events audit'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  if self.path[1:] in routes.split():self.path+='.html'
  self.path='/public'+self.path
  try:super().do_GET()
  except (ConnectionResetError,BrokenPipeError):pass  # Cancelling stops model responses.
 def end_headers(self):
  for line in Path('public/_headers').read_text().splitlines()[1:]:
   key,val=line.strip().split(': ',1)
   self.send_header(key,val)
  super().end_headers()
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url='http://127.0.0.1:'+str(server.server_port)

with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
 context=browser.new_context(viewport={'width':360,'height':820})
 page=context.new_page()
 page.set_default_timeout(8000)
 urls=[]
 errors=[]
 page.on('request',lambda req:urls.append(req.url))
 page.on('pageerror',lambda err:errors.append(str(err)))
 page.goto(url)
 page.click('#smartSearch summary')
 page.fill('#smartQuery','unable to sign in with password')
 page.click('#smartSearch [type=submit]')
 page.locator('#smartStatus').filter(has_text='Import events').wait_for()
 assert not any(path.endswith(('.mjs','.onnx','.wasm')) for path in urls)
 page.evaluate('''async()=>{
   const failed=Array.from({length:3},(_,i)=>({actor:'staff',kind:'login_failure',id:'s'+i,time:i}))
   const burst=Array.from({length:10},(_,i)=>({actor:'client',kind:'api_request',id:'b'+i,time:i+10}))
   await api('events',{events:[...failed,...burst]})
   await api('reviews',{id:1,decision:'Acknowledged',note:'Password rejected for returning employee'})
 }''')
 page.reload()
 if not page.locator('#smartQuery').is_visible():page.click('#smartSearch summary')
 page.fill('#smartQuery','unable to sign in with password')
 assert not any(path.endswith(('.mjs','.onnx','.wasm')) for path in urls)
 # Fail the optional worker first. Ordinary search must remain available.
 page.route('**/semantic.mjs',lambda route:route.abort())
 page.press('#smartQuery','Enter')
 page.locator('#smartStatus').filter(has_text='unavailable').wait_for()
 assert page.is_enabled('#quickSearch')
 page.unroute('**/semantic.mjs')
 page.click('#smartSearch [type=submit]')
 page.click('#smartStop')
 assert 'cancelled' in page.inner_text('#smartStatus')
 assert page.locator('#smartResults li').count()==0
 page.press('#smartQuery','Enter')
 page.locator('#smartStatus').filter(has_text='Closest matches').wait_for(timeout=125000)
 result=page.locator('#smartResults li').first
 assert 'Password rejected' in result.inner_text(),result.inner_text()
 assert any(path.endswith('/minilm.onnx') for path in urls)
 assert all(path.startswith(url+'/') for path in urls),urls
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 result.locator('button').click()
 page.locator('#quickSearch:focus').wait_for()
 assert page.input_value('#quickSearch')=='#1'
 peer=context.new_page()
 peer.goto(url)
 peer.evaluate('localStorage.removeItem(storageKey)')
 page.locator('#smartStatus').filter(has_text='Workspace changed').wait_for()
 assert not page.locator('#smartResults li').count()
 page.set_viewport_size({'width':1280,'height':800})
 page.press('#smartQuery','Enter')
 page.locator('#smartStatus').filter(has_text='Import events').wait_for()
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 assert not errors,errors
 browser.close()
 print('PASS local semantic search',name)
