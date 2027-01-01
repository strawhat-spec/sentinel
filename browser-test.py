"""Run python browser-test.py after node browser-build.mjs with Playwright Chromium."""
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
  super().do_GET()
 def end_headers(self):
  for line in Path('public/_headers').read_text().splitlines()[1:]:
   key,val=line.strip().split(': ',1)
   self.send_header(key,val)
  super().end_headers()
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url='http://127.0.0.1:'+str(server.server_port)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
 # Restore only committed data, never an existing workspace or another tab's draft.
 import hashlib,json,copy
 source=b.new_context().new_page()
 source.goto(url)
 source.evaluate('''async()=>{
   await api('events',{events:[1,2,3].map(time=>({id:'backup-'+time,actor:'test',kind:'login_failure',time}))})
   await api('reviews',{id:1,decision:'Acknowledged',note:'checked'})
 }''')
 source.fill('#log','draft excluded')
 original=source.evaluate('JSON.parse(localStorage.getItem(storageKey))')
 source.click('#workspaceBackup summary')
 with source.expect_download() as saved:source.click('#saveBackup')
 data=json.loads(saved.value.path().read_text())
 assert data['workspace']==original and 'draft excluded' not in json.dumps(data)
 def upload(target,body,expected):
  target.set_input_files('#backupFile',{'name':'test.json','mimeType':'application/json','buffer':json.dumps(body).encode()})
  target.locator('#backupStatus').filter(has_text=expected).wait_for(timeout=6000)
 upload(source,data,'already contains')
 assert source.is_disabled('#restoreBackup')
 assert source.evaluate('JSON.parse(localStorage.getItem(storageKey))')==original
 # A clear in a second tab during validation must cancel the download.
 peer=source.context.new_page()
 peer.goto(url)
 downloads=[]
 source.on('download',lambda d:downloads.append(d))
 source.evaluate("""()=>{
   const validate=validateBackup
   validateBackup=async db=>{
     await new Promise(resolve=>{window.resumeValidation=resolve;document.body.dataset.checking="yes"})
     return validate(db)
   }
 }""")
 source.click('#saveBackup')
 source.locator("body[data-checking=yes]").wait_for(timeout=4000)
 peer.evaluate('localStorage.removeItem(storageKey)')
 source.evaluate('resumeValidation()')
 source.locator('#backupStatus').filter(has_text='Workspace changed').wait_for(timeout=3500)
 assert not downloads
 source.context.close()
 fresh=b.new_context(viewport={'width':360,'height':820})
 dest=fresh.new_page()
 dest.goto(url)
 dest.click('#workspaceBackup summary')
 assert dest.evaluate('document.documentElement.scrollWidth<=innerWidth')
 upload(dest,{**data,'format':'other'},'Wrong application')
 upload(dest,{**data,'checksum':'corrupt'},'checksum mismatch')
 bad=copy.deepcopy(data)
 bad['workspace']['alerts'][0]['evidence']='["missing","backup-2","backup-3"]'
 reason='Invalid alert evidence'
 raw=json.dumps(bad['workspace'],separators=(',',':'),ensure_ascii=False)
 bad['checksum']=hashlib.sha256((bad['format']+'\n'+raw).encode()).hexdigest()
 upload(dest,bad,reason)
 missing=copy.deepcopy(data)
 missing['workspace'].update(alerts=[],reviews=[])
 raw=json.dumps(missing['workspace'],separators=(',',':'),ensure_ascii=False)
 missing['checksum']=hashlib.sha256((missing['format']+'\n'+raw).encode()).hexdigest()
 upload(dest,missing,'Missing detected alerts')
 assert dest.is_disabled('#restoreBackup') and dest.evaluate('localStorage.getItem(storageKey)===null')
 upload(dest,data,'Ready to restore')
 concurrent=fresh.new_page()
 concurrent.goto(url)
 concurrent.fill('#log','keep me')
 dest.click('#restoreBackup')
 dest.locator('#backupStatus').filter(has_text='already contains').wait_for()
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 assert concurrent.input_value('#log')=='keep me'
 concurrent.click('#discardDraft')
 concurrent.close()
 # A navigation interruption must not leave a restore armed in a cached page.
 upload(dest,data,'Ready to restore')
 dest.evaluate("dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 # Cancel even while waiting for a different client to release the write lock.
 upload(dest,data,'Ready to restore')
 dest.evaluate("""()=>{navigator.locks.request(storageKey,()=>new Promise(resolve=>{
   window.unlockRestore=resolve
   document.body.dataset.locked='yes'
 }))}""")
 dest.locator('body[data-locked=yes]').wait_for(timeout=4000)
 dest.click('#restoreBackup')
 dest.click('#cancelRestore')
 dest.evaluate('unlockRestore()')
 dest.locator('#backupFile:enabled').wait_for(timeout=4000)
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 # A silently dropped write must not navigate to an apparently restored workspace.
 upload(dest,data,'Ready to restore')
 dest.evaluate("""()=>{
   const save=Storage.prototype.setItem
   Storage.prototype.setItem=function(){Storage.prototype.setItem=save}
 }""")
 dest.click('#restoreBackup')
 dest.locator('#backupStatus').filter(has_text='Storage did not confirm').wait_for(timeout=4000)
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 upload(dest,data,'Ready to restore')
 dest.evaluate('''()=>{
   const save=Storage.prototype.setItem
   Storage.prototype.setItem=function(){Storage.prototype.setItem=save;throw new DOMException('Full','QuotaExceededError')}
 }''')
 dest.click('#restoreBackup')
 dest.locator('#backupStatus').filter(has_text='Insufficient storage').wait_for()
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 assert dest.is_enabled('#restoreBackup')
 # Retry must use the checked snapshot, without re-reading the file.
 with dest.expect_navigation():dest.click('#restoreBackup')
 assert dest.evaluate('JSON.parse(localStorage.getItem(storageKey))')==original
 assert dest.evaluate('!Object.keys(localStorage).some(key=>key.startsWith(draftPrefix))')
 # Preserve damaged storage for manual recovery without certifying it as a backup.
 damaged='{"truncated":"測'
 dest.evaluate('(text)=>localStorage.setItem(storageKey,text)',damaged)
 dest.click('#workspaceBackup summary')
 dest.click('#saveBackup')
 dest.locator('#recoverRaw').wait_for(timeout=4000)
 with dest.expect_download() as raw_file:dest.click('#recoverRaw')
 assert raw_file.value.suggested_filename.endswith('.txt')
 assert raw_file.value.path().read_text()==damaged
 assert dest.evaluate('localStorage.getItem(storageKey)')==damaged
 dest.click('#saveBackup')
 dest.locator('#recoverRaw').wait_for(timeout=4000)
 dest.evaluate('localStorage.removeItem(storageKey)')
 dest.click('#recoverRaw')
 dest.locator('#backupStatus').filter(has_text='Workspace changed').wait_for(timeout=4000)
 # Invalid input must invalidate the previous preview before it can be restored.
 upload(dest,data,'Ready to restore')
 dest.set_input_files('#backupFile',{'name':'broken.json','mimeType':'application/json','buffer':b'{"data":'})
 dest.locator('#backupStatus').filter(has_text='Invalid backup file').wait_for(timeout=4000)
 assert dest.is_disabled('#restoreBackup')
 assert dest.evaluate('localStorage.getItem(storageKey)===null')
 fresh.close()
 # A mobile read-only view must follow updates and erasure from another tab.
 import json
 tabs=b.new_context(viewport={'width':360,'height':820})
 writer=tabs.new_page()
 writer.goto(url)
 reader=tabs.new_page()
 reader.set_default_timeout(5500)
 writer.evaluate('''()=>api('events',{events:Array.from({length:101},(_,i)=>({
   actor:'mobile',id:'case-'+i,kind:'test',time:i
 }))})''')
 reader.goto(url+'/events')
 blocked=tabs.new_page()
 blocked.set_default_timeout(5500)
 blocked.add_init_script('''const read=Storage.prototype.getItem
 Storage.prototype.getItem=function(...args){
   if(!window.allowed)throw new DOMException('Denied','SecurityError')
   return read.apply(this,args)
 }''')
 blocked.goto(url+'/events')
 blocked.locator('#retryRead').wait_for()
 blocked.evaluate('window.allowed=true')
 blocked.click('#retryRead')
 blocked.locator('#count').filter(has_text='101').wait_for()
 assert blocked.locator('#list article').count()==50
 blocked.close()

 reader.locator('#count').filter(has_text='101 of 101').wait_for()
 reader.fill('#actor','mobile')
 reader.select_option('#sort','desc')
 reader.click('button:text-is("Last page")')
 # A burst during a failed read must still fetch the newest version.
 reader.evaluate('''()=>{
   const original=api
   api=(...args)=>{
     api=original
     return new Promise((resolve,reject)=>{window.failRead=()=>reject(Error('blocked'))})
   }
   dispatchEvent(new StorageEvent('storage',{key:storageKey}))
 }''')
 writer.evaluate('''()=>api('events',{events:[{id:'extra',actor:'mobile',kind:'update',time:120}]})''')
 reader.evaluate('''()=>{
   for(let i=0;i<4;i++)dispatchEvent(new StorageEvent('storage',{key:storageKey}))
   failRead()
 }''')
 reader.locator('#count').filter(has_text='102 of 102').wait_for()
 assert reader.input_value('#actor')=='mobile' and reader.input_value('#sort')=='desc'
 assert reader.locator('#list article').count()==2
 assert reader.locator('#kind option[value=update]').count()==1
 with reader.expect_download() as refreshed: reader.click('#export')
 records=json.loads(refreshed.value.path().read_text())
 assert len(records)==102 and records[0]['id']=='extra'
 assert reader.evaluate('document.documentElement.scrollWidth<=innerWidth')
 # A persistent read failure blocks stale results, with retry in place.
 reader.evaluate('''()=>{
   const original=Storage.prototype.getItem
   window.allowStorage=()=>{Storage.prototype.getItem=original}
   Storage.prototype.getItem=()=>{throw new DOMException('Denied','SecurityError')}
   dispatchEvent(new StorageEvent('storage',{key:storageKey}))
 }''')
 reader.locator('#retryRead').wait_for()
 assert reader.locator('.work').evaluate('el=>el.inert')
 reader.evaluate('allowStorage()')
 reader.click('#retryRead')
 reader.locator('#retryRead').wait_for(state='hidden')
 assert reader.input_value('#actor')=='mobile'
 assert reader.locator('#list article').count()==2

 # The separate review history must also see new decisions and erasure.
 writer.evaluate('''async()=>{
   await api('events',{events:[1,2,3].map(time=>({actor:'review',kind:'login_failure',time,id:'login'+time}))})
   await api('reviews',{id:1,decision:'Open',note:'pending'})
 }''')
 audit_tab=tabs.new_page()
 audit_tab.set_default_timeout(5500)
 audit_tab.goto(url+'/audit')
 audit_tab.locator('#count').filter(has_text='1 of 1').wait_for()
 audit_tab.select_option('#decision','Acknowledged')
 writer.evaluate('''()=>api('reviews',{id:1,decision:'Acknowledged',note:'external review'})''')
 audit_tab.locator('#count').filter(has_text='1 of 2').wait_for()
 with audit_tab.expect_download() as report: audit_tab.click('#export')
 assert [row['note'] for row in json.loads(report.value.path().read_text())]==['external review']
 audit_tab.click('button:text("Incident timeline")')
 audit_tab.locator('#incident').filter(has_text='pending').wait_for()
 assert 'pending' in audit_tab.inner_text('#incident')
 writer.evaluate('localStorage.clear()')
 audit_tab.locator('#export:disabled').wait_for(state='attached')
 assert audit_tab.is_hidden('#incident') and not audit_tab.locator('#list article').count()
 reader.locator('#export:disabled').wait_for(state='attached')
 assert reader.locator('#list article').count()==0
 tabs.close()
 p=b.new_page()
 p.set_default_timeout(4500)
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(url)
 click=p.click
 def see(selector,text):
  p.locator(selector).filter(has_text=text).first.wait_for()
 click('#import')
 see('#count','13 events')
 click('#import')
 see('#status','13 duplicates')
 original=p.input_value('#log')
 import json
 bad=json.loads(original)
 bad[1]['time']='invalid'
 p.fill('#log',json.dumps(bad))
 click('#import')
 see('#status','Row 2: Use Unix seconds')
 assert p.evaluate("JSON.parse(localStorage.getItem(storageKey)).logs.length")==13
 p.fill('#log',original)
 p.fill('#alerts input >> nth=0','Verified sample')
 click('#riskDashboard summary')
 see('#riskDashboard','account-7')
 assert p.locator('#riskDashboard progress').count()==2
 click('#riskDashboard button:text("Risk 80")')
 assert p.input_value('#quickScope')=='80'
 assert p.locator('#alerts article:visible').count()==1
 click('#riskDashboard button:text("Clear risk 80")')
 assert p.locator('#alerts article:visible').count()==2
 assert p.locator('#alerts input').first.input_value()=='Verified sample'
 click('#riskDashboard summary')
 click('#brief summary')
 p.check('#prioritize')
 see('#briefText','2 visible alerts')
 assert 'risk 80/100' in p.locator('#alerts article').first.inner_text()
 p.fill('#quickSearch','#1')
 see('#briefText','1 visible alerts')
 with p.expect_download() as brief: click('#saveBrief')
 summary=brief.value.path().read_text()
 assert '#1 |' in summary and '#2 |' not in summary and 'Verified sample' not in summary
 with p.expect_download() as report: click('#printReport')
 html=report.value.path().read_text()
 assert 'Verified sample' not in html and '<td>1</td>' in html and '<td>2</td>' not in html
 assert '<thead>' in html and 'Time (UTC)' in html
 printed=b.new_page()
 printed.set_content(html)
 assert printed.locator('tbody tr').count()==1 and printed.locator('script').count()==0
 assert printed.pdf(prefer_css_page_size=True).startswith(b'%PDF')
 printed.close()
 p.uncheck('#prioritize')
 assert p.locator('#alerts article:visible').count()==1
 p.select_option('#quickScope','80')
 assert all('risk 80/100' in t for t in p.locator('#alerts article:visible').all_inner_texts())
 p.fill('#quickSearch','not-an-actor-999')
 see('#quickCount','No matching alerts')
 click('#quickReset')
 assert p.locator('#alerts input').first.input_value()=='Verified sample'
 assert p.locator('#alerts article:visible').count()==2
 click('#alerts button:text("Acknowledged") >> nth=0')
 see('#history','Verified sample')
 investigation=b.new_page()
 investigation.set_default_timeout(5000)
 investigation.goto(url)
 investigation.evaluate("""async()=>{
 const events=[0,1,2,62,63,302,303,3603].map((time,i)=>({time,actor:'alpha',kind:i<3?'login_failure':'note',id:'near-'+i}))
 events.push({actor:'beta',time:3,kind:'note',id:'other-user'})
 await api('events',{events})
 await api('reviews',{id:1,decision:'Acknowledged',note:'timeline test'})
 }""")
 investigation.goto(url+'/audit')
 investigation.click('#list button:text("Incident timeline")')
 investigation.click('#relatedEvents summary')
 assert investigation.locator('#relatedEvents li').count()==3
 investigation.click('#relatedEvents button:text-is("±1 min")')
 assert investigation.locator('#relatedEvents li').count()==1
 assert 'near-3' in investigation.inner_text('#relatedEvents')
 investigation.click('#relatedEvents button:text-is("±60 min")')
 assert investigation.locator('#relatedEvents li').count()==4
 assert 'other-user' not in investigation.inner_text('#relatedEvents')
 investigation.close()
 p.goto(url+'/audit')
 click('#list button:text("Incident timeline")')
 see('#incident','Verified sample')
 p.select_option('#incident select','Event')
 assert p.locator('#incident li').count() in (3,10)
 p.select_option('#incident select','Review')
 assert p.locator('#incident li').count()==1
 click('#incident button:text("Close incident")')
 assert p.is_hidden('#incident')
 see('#list','Verified sample')
 p.select_option('#decision','Open')
 assert p.is_disabled('#export')
 p.select_option('#decision','Acknowledged')
 p.fill('#find','verified')
 with p.expect_download() as audit: click('#export')
 import json
 reviews=json.loads(audit.value.path().read_text())
 assert [r['decision'] for r in reviews]==['Acknowledged']
 click('#reset')
 assert not p.input_value('#decision') and not p.input_value('#find')
 p.goto(url+'/events')
 p.fill('#find','2023-11-14')
 see('#count','13 of 13')
 see('#breakdown','Unique actors: 2')
 assert p.locator('details progress').count()==0
 click('summary:text("Activity timeline")')
 p.locator('details progress').first.wait_for()
 assert 0<p.locator('details progress').count()<=12
 click('.work details button:enabled >> nth=0')
 see('.work details [role=status]','actors')
 click('summary:text("Activity timeline")')
 see('#breakdown','api_request (10)')
 click('button:text("Filter this actor") >> nth=0')
 assert p.input_value('#actor') in ['account-7','client-8']
 see('#breakdown','Unique actors: 1')
 click('button:text("Clear actor filter") >> nth=0')
 see('#count','13 of 13')
 assert p.input_value('#find')=='2023-11-14'
 p.fill('#actor','account-')
 assert not p.inner_text('#breakdown')
 assert p.is_disabled('#export')
 p.fill('#actor','account-7')
 see('#breakdown','Most active: account-7 (')
 see('#count','3 of 13')
 p.select_option('#kind','login_failure')
 p.fill('#day','2023-11-14')
 p.fill('#until','2023-11-13')
 assert p.is_disabled('#export')
 see('#status','end date')
 p.fill('#until','2023-11-14')
 see('#count','3 of 13')
 with p.expect_download() as download: click('#export')
 import json
 assert len(json.loads(download.value.path().read_text()))==3
 # Round-trip the actual filtered archive into an independent workspace.
 archive=json.loads(download.value.path().read_text())
 restored=b.new_page()
 restored.set_default_timeout(4500)
 restored.goto(url)
 restored.fill('#log',json.dumps(archive))
 restored.click('#import')
 restored.locator('#count').filter(has_text='3 events').wait_for()
 records=restored.evaluate("JSON.parse(localStorage.getItem(storageKey)).logs")
 assert records==archive
 restored.click('#import')
 restored.locator('#status').filter(has_text='3 duplicates').wait_for()
 valid=dict(id='date',actor='sample',kind='note',time='2024-02-29T01:00:00+01:00',ts=1709164800)
 for invalid in [{'ts':0,'time':1},{'ts':'1'},{'ts':None},{'time':['2024-02-29T00:00:00Z']},{'time':'2025-02-29T00:00:00Z'}]:
  rows=[valid,dict(id='bad',actor='sample',kind='note',**invalid)]
  restored.fill('#log',json.dumps(rows))
  restored.click('#import')
  restored.locator('#status').filter(has_text='Row 2:').wait_for()
  assert restored.evaluate("JSON.parse(localStorage.getItem(storageKey)).logs")==archive
 restored.fill('#log',json.dumps([valid]))
 restored.click('#import')
 restored.locator('#count').filter(has_text='4 events').wait_for()
 restored.close()
 click('#reset')
 see('#count','13 of 13')
 p.fill('#find','missing')
 assert p.is_disabled('#export')
 p.goto(url)
 p.evaluate('''async()=>{await api('events',{events:Array.from({length:4987},(_,i)=>({actor:'actor',id:'case-'+i,kind:'note',time:i}))})}''')
 p.goto(url+'/events')
 see('#count','5000 of 5000')
 result=p.evaluate("""async()=>{
   const raw=localStorage.getItem(storageKey)
   const events=JSON.parse(raw).logs.map(({ts,...e})=>({...e,time:ts}))
   const copy=await api('events',{events})
   events.at(-1).actor='conflicting actor'
   try{await api('events',{events})}catch(e){
     return [copy.duplicates,raw===localStorage.getItem(storageKey),e.message.startsWith('Conflicting event ID')]
   }
 }""")
 assert result==[5000,True,True],result
 p.fill('#until','1970-01-01')
 see('#count','4987 of 5000')
 see('#breakdown','note (4987)')
 see('#breakdown','1970-01-01 00:00:00 UTC to 1970-01-01 01:23:06 UTC')
 see('#breakdown','4986 seconds elapsed')
 see('#breakdown','Busiest minute: 1970-01-01 00:00:00 UTC (60)')
 p.select_option('#sort','desc')
 see('#breakdown','Busiest minute: 1970-01-01 00:00:00 UTC (60)')
 see('#breakdown','Peak 60 seconds from 1970-01-01 00:00:00 UTC (60)')
 with p.expect_download() as ordered: click('#export')
 stamps=[r['ts'] for r in json.loads(ordered.value.path().read_text())]
 assert stamps==list(range(4986,-1,-1))
 p.fill('#find','case-498')
 assert 'case-4986 /' in p.locator('#list article').first.inner_text()
 assert p.is_hidden('button:text("Save current page")')
 p.fill('#find','')
 see('#count','4987 of 5000')
 click('button:text("Last page")')
 assert p.locator('#list article').count()==37
 with p.expect_download() as page: click('button:text("Save current page")')
 assert [e['ts'] for e in json.loads(page.value.path().read_text())]==list(range(36,-1,-1))
 assert p.is_disabled('button:text("Last page")')
 click('button:text("First page")')
 assert 'case-4986 /' in p.locator('#list article').first.inner_text()
 p.select_option('#sort','asc')
 assert 'case-0 /' in p.locator('#list article').first.inner_text()
 click('#reset')
 see('#count','5000 of 5000')
 assert p.locator('#list article').count()==50
 click('button:text("Next")')
 see('#list','case-37')
 click('button:text("Previous")')
 assert p.is_disabled('button:text("Previous")')
 p.fill('#find','case-4986')
 see('#count','1 of 5000')
 for width in [360,1280]:
  p.set_viewport_size({'width':width,'height':820})
  for path in ['']+routes.split():
   p.goto(url+'/'+path)
   p.locator('#count:not(:empty)').wait_for(state='attached')
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(path,width)
 p.evaluate("""()=>{const db=JSON.parse(localStorage.getItem(storageKey))
 db.logs=db.logs.slice(0,4).map((e,i)=>({...e,ts:[58,59,60,118][i]}))
 localStorage.setItem(storageKey,JSON.stringify(db))}""")
 p.goto(url+'/events')
 see('#breakdown','Peak 60 seconds from 1970-01-01 00:00:58 UTC (3)')
 see('#breakdown','Busiest minute: 1970-01-01 00:00:00 UTC (2)')
 with p.expect_download() as burst:click('button:text("Download peak events")')
 assert sorted(e['ts'] for e in json.loads(burst.value.path().read_text()))==[58,59,60]
 click('summary:text("Activity timeline")')
 click('.work details button:enabled >> nth=0')
 with p.expect_download() as interval:click('button:text("Save interval JSON")')
 assert sorted(e['ts'] for e in json.loads(interval.value.path().read_text()))==[58,59,60]
 click('button:text("Inspect interval")')
 see('#count','3 of 4')
 with p.expect_download() as narrowed:click('#export')
 assert sorted(e['ts'] for e in json.loads(narrowed.value.path().read_text()))==[58,59,60]
 assert p.is_disabled('button:text("Earlier activity")')
 click('button:text("Later activity")')
 see('#count','1 of 4')
 assert p.is_disabled('button:text("Later activity")')
 click('button:text("Earlier activity")')
 see('#count','3 of 4')
 click('button:text("Clear interval")')
 see('#count','4 of 4')
 click('.work details button:enabled >> nth=0')
 click('details [role=group] button >> nth=0')
 assert p.input_value('#actor')
 assert not p.get_by_text('Save interval JSON').count()
 p.fill('#find','absent-actor-9999')
 assert not p.get_by_text('Download peak events').count()
 assert not errors,errors
 # Maximum batch of clustered failures. Page size must not limit the report.
 bulk=b.new_page()
 bulk.goto(url)
 bulk.evaluate('''async()=>{await api('events',{events:Array.from({length:5000},(_,i)=>({
     actor:'測'.repeat(78),id:'測'.repeat(56)+'-'+i,kind:'login_failure',time:i
 }))})}''')
 bulk.reload()
 bulk.locator('#quickCount').filter(has_text='1666 of 1666').wait_for()
 assert bulk.locator('#alerts article').count()==50
 # Exercise a full-size Unicode backup and verify the final record after restore.
 bulk.click('#workspaceBackup summary')
 with bulk.expect_download(timeout=60000) as large:bulk.click('#saveBackup')
 archive=large.value.path()
 assert 2000000<archive.stat().st_size<=6000000,archive.stat().st_size
 restored=b.new_page(viewport={'width':360,'height':820})
 restored.goto(url)
 restored.click('#workspaceBackup summary')
 restored.set_input_files('#backupFile',archive)
 restored.locator('#backupStatus').filter(has_text='Ready to restore').wait_for(timeout=60000)
 assert 'workspace limit' in restored.inner_text('#backupStatus')
 assert restored.evaluate('document.documentElement.scrollWidth<=innerWidth')
 with restored.expect_navigation():restored.click('#restoreBackup')
 assert restored.evaluate('localStorage.getItem(storageKey)')==bulk.evaluate('localStorage.getItem(storageKey)')
 assert restored.evaluate("async()=> (await api()).alerts.length===1666")
 restored.close()
 bulk.click('#workspaceBackup summary')
 bulk.fill('#alerts input >> nth=0','pending review')
 bulk.click('#alertPages button:text-is("Last page")')
 assert bulk.locator('#alerts article').count()==16
 assert '#1 ·' in bulk.locator('#alerts article').last.inner_text()
 bulk.click('#alertPages button:text-is("First page")')
 assert bulk.locator('#alerts input').first.input_value()=='pending review'
 bulk.click('#brief summary')
 with bulk.expect_download() as report: bulk.click('#saveBrief')
 assert report.value.path().read_text().count(' | Evidence ')==1666
 bulk.check('#cooldown')
 assert '80 of 1666' in bulk.text_content('#quickCount')
 with bulk.expect_download() as compact:bulk.click('#saveBrief')
 assert compact.value.path().read_text().count(' | Evidence ')==80
 bulk.click('#quickReset')
 assert not bulk.is_checked('#cooldown')
 assert '1666 of 1666' in bulk.text_content('#quickCount')
 bulk.fill('#quickSearch','#1')
 assert bulk.locator('#alerts article').count()==1
 assert bulk.locator('#alertPages').is_hidden()
 bulk.click('#quickReset')
 bulk.click('#alertPages button:text-is("Next page")')
 bulk.click('#alerts button:text-is("Acknowledged") >> nth=0')
 bulk.locator('#reviewed').filter(has_text='1').wait_for()
 assert '51–100' in bulk.locator('#alertPages').inner_text()
 bulk.select_option('#filter',label='Acknowledged')
 bulk.locator('#alerts article').filter(has_text='Acknowledged').first.wait_for()
 bulk.check('#prioritize')
 bulk.fill('#quickSearch','#1')
 assert bulk.is_disabled('#saveBrief')
 bulk.click('#quickReset')
 assert bulk.input_value('#filter')=='All alerts'
 assert not bulk.is_checked('#prioritize')
 assert '1–50 of 1666' in bulk.text_content('#alertPages'),bulk.text_content('#alertPages')
 assert bulk.locator('#alerts input').first.input_value()=='pending review'
 with bulk.expect_download() as report: bulk.click('#saveBrief')
 assert report.value.path().read_text().count(' | Evidence ')==1666
 bulk.close()
 # A fresh browser profile recovers unfinished intake and review notes.
 r=b.new_page()
 r.goto(url)
 r.fill('#log','unfinished invalid JSON')
 r.reload()
 assert r.input_value('#log')=='unfinished invalid JSON'
 r.click('#import')
 assert r.input_value('#log')=='unfinished invalid JSON'
 r.reload()
 assert r.input_value('#log')=='unfinished invalid JSON'
 r.click('#discardDraft')
 assert 'sample-0' in r.input_value('#log')
 r.click('#import')
 r.locator('#count').filter(has_text='13 events').wait_for()
 note=r.get_by_role('textbox',name='Review note for alert 1')
 note.fill('Older saved note')
 r.evaluate("""()=>{
   const save=Storage.prototype.setItem
   window.resumeWrites=()=>{Storage.prototype.setItem=save}
   Storage.prototype.setItem=function(key,value){
     if(key.startsWith(draftPrefix))throw new DOMException('Full','QuotaExceededError')
     return save.call(this,key,value)
   }
 }""")
 note.fill('Unsubmitted review')
 # A different review refreshes the whole queue while draft storage is full.
 r.locator('article').filter(has=r.get_by_role('textbox',name='Review note for alert 2')).get_by_role('button',name='Acknowledged',exact=True).click()
 r.locator('#history').filter(has_text='#2').wait_for()
 assert note.input_value()=='Unsubmitted review'
 assert r.is_visible('#retryDraft')
 r.evaluate('resumeWrites()')
 r.click('#retryDraft')
 assert r.is_hidden('#retryDraft')
 r.reload()
 assert r.get_by_role('textbox',name='Review note for alert 1').input_value()=='Unsubmitted review'
 r.locator('article').filter(has=r.get_by_role('textbox',name='Review note for alert 1')).get_by_role('button',name='Acknowledged',exact=True).click()
 r.locator('#history').filter(has_text='Unsubmitted review').wait_for()
 r.reload()
 assert r.get_by_role('textbox',name='Review note for alert 1').input_value()==''
 r.fill('#log','will clear')
 r.on('dialog',lambda d:d.accept())
 with r.expect_navigation():r.click('#eraseLocal')
 assert r.evaluate("!Object.keys(localStorage).some(k=>k.startsWith(draftPrefix))")
 r.close()
 # A stale tab must neither overwrite nor discard another editor's saved value.
 shared=b.new_context()
 first=shared.new_page()
 first.goto(url)
 other=first.context.new_page()
 other.goto(url)
 first.fill('#log','first tab draft')
 other.fill('#log','older tab edit')
 other.locator('#draftStatus').filter(has_text='another tab').wait_for(timeout=4000)
 pending=other.input_value('#log')
 other.click('#discardDraft')
 assert other.input_value('#log')==pending
 other.reload()
 assert other.input_value('#log')==first.input_value('#log')
 other.click('#discardDraft')
 assert other.evaluate("draftRead('intake')===null")
 other.close()
 shared.close()
 q=b.new_page()
 q.goto(url)
 assert q.evaluate("!localStorage.getItem(storageKey)||localStorage.getItem(storageKey)!=="+repr(p.evaluate("localStorage.getItem(storageKey)")))
 p.on('dialog',lambda d:d.accept())
 with p.expect_navigation():click('#eraseLocal')
 b.close()
 print('PASS',name)

