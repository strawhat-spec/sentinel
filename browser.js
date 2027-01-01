'use strict'
const storageKey='sentinel.workspace.v1'
// Browser-only recovery; drafts are separate from submitted workspace data.
const workspaceLimit=1800000
const draftPrefix=storageKey+'.draft.'
function draftNotice(message){
  const target=document.getElementById('draftStatus')||document.getElementById('status')
  if(target)target.textContent=message
}
// Compare the exact saved value last loaded by this editor, separately per draft.
const draftBaseline=new Map()
// A refresh can replace review inputs. Keep unsaved edits until retry or discard.
const pendingDrafts=new Map()
const retryDraft=document.createElement('button')
retryDraft.type='button'
retryDraft.className='minor'
retryDraft.id='retryDraft'
retryDraft.textContent='Retry saving drafts'
retryDraft.hidden=true
document.getElementById('draftStatus')?.after(retryDraft)
function finishDraft(key){
  pendingDrafts.delete(key)
  retryDraft.hidden=!pendingDrafts.size
}
retryDraft.onclick=()=>{
  for(const [key,value] of [...pendingDrafts]){
    if(value===null)draftRemove(key)
    else draftWrite(key,value)
  }
  draftNotice(pendingDrafts.size
    ?'Some edits are still unsaved. Check storage and other tabs. Copy your edits before leaving.'
    :'Draft changes saved on this device.')
}
function draftRead(key){
  if(pendingDrafts.has(key))return pendingDrafts.get(key)
  try{
    const raw=localStorage.getItem(draftPrefix+key)
    const value=JSON.parse(raw)
    draftBaseline.set(key,raw)
    return value
  }catch{draftNotice('Draft storage unavailable.');return null}
}
function draftCurrent(key){
  if(draftBaseline.has(key)&&localStorage.getItem(draftPrefix+key)===draftBaseline.get(key))return true
  draftNotice('Draft changed in another tab or storage is unavailable. Copy your edits before reloading. Your changes here were not saved.')
  return false
}
function draftWrite(key,value){
  pendingDrafts.set(key,value)
  retryDraft.hidden=false
  try{
    const raw=JSON.stringify(value)
    if(raw.length>1200000)throw Error('Draft too large')
    if(!draftCurrent(key))return false
    localStorage.setItem(draftPrefix+key,raw)
    draftBaseline.set(key,raw)
    finishDraft(key)
    draftNotice(pendingDrafts.size?'Other drafts still need saving.':'Unsubmitted draft saved on this device.')
    return true
  }catch{draftNotice('Latest draft not saved. Copy your input before leaving.');return false}
}
function clearNoteDraft(key){
  pendingDrafts.set(key,null)
  retryDraft.hidden=false
  return draftRemove(key)
}
function draftRemove(key,expected){
  try{
    // A completed submission may clear only the exact edit it submitted.
    const raw=pendingDrafts.has(key)?JSON.stringify(pendingDrafts.get(key)):draftBaseline.get(key)
    if(expected!==undefined&&raw!==null&&raw!==JSON.stringify(expected))return false
    if(!draftCurrent(key))return false
    localStorage.removeItem(draftPrefix+key)
    draftBaseline.set(key,null)
    finishDraft(key)
    return true
  }catch{draftNotice('Could not clear draft storage.');return false}
}
function draftClear(){
  for(const key of Object.keys(localStorage))if(key.startsWith(draftPrefix))localStorage.removeItem(key)
}
function requireInput(ok,message){if(!ok)throw Error(message)}
function localTime(){return new Date().toISOString().slice(0,19).replace('T',' ')}
async function api(route='state',data){
  const execute=async()=>{
    const raw=localStorage.getItem(storageKey)
    const db=raw?JSON.parse(raw):{logs:[],alerts:[],reviews:[]}
    const result=await processRequest(db,route,data)
    if(route==='events'&&result?.inserted===0)return result
    if(['state'].includes(route) || (route==="events"&&!data))return result
    const updated=JSON.stringify(db)
    if(updated!==raw){
      requireInput(updated.length<workspaceLimit,'Local storage limit reached. Export your work before clearing it.')
      localStorage.setItem(storageKey,updated)
    }
    return result
  }
  requireInput(navigator.locks,'Please use a browser with Web Locks over HTTPS.')
  return navigator.locks.request(storageKey,execute)
}
document.getElementById('eraseLocal').onclick=async()=>{
  if(confirm('Permanently clear this app’s saved data in this browser?')){
    await navigator.locks.request(storageKey,()=>{localStorage.removeItem(storageKey);draftClear()})
    location.assign('/')
  }
}
addEventListener('storage',event=>{
  if(event.key===storageKey)document.getElementById('status').textContent='Data changed in another tab. Reload to see the latest version.'
})
// Archive exports store Unix seconds as ts. A malformed time must never
// silently fall back to the archive value, even if both keys are present.
function eventSeconds(row){
 const archived=Object.hasOwn(row,'ts')
 if(!Object.hasOwn(row,'time'))return archived?row.ts:NaN
 let seconds=row.time
 if(typeof seconds==='string'){
   if(!/(Z|[+-]\d\d:\d\d)$/i.test(seconds))return NaN
   // Date.parse normalizes invalid calendar days such as February 30.
   const iso=/^(\d{4}-\d{2}-\d{2})/.exec(seconds)
   if(iso){
     const day=Date.parse(iso[1]+'T00:00:00Z')
     if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==iso[1])return NaN
   }
   seconds=Date.parse(seconds)/1000
 }
 return archived&&row.ts!==seconds?NaN:seconds
}
function processRequest(db,route,data){
 const {logs,alerts,reviews}=db
 if(route==='state')return {events:logs.length,alerts,reviews}
 if(route==='reviews'){
   const a=alerts.find(x=>x.id===data.id)
   requireInput(a&&['Open','False positive','Acknowledged'].includes(data.decision)&&data.note.length<=500,'Check alert and note length (500 characters max).')
   a.status=data.decision
   reviews.unshift({alert:a.id,decision:a.status,note:data.note,created:localTime()})
   return
 }
 if(!data)return logs
 const input=data.events
 requireInput(Array.isArray(input)&&input.length>0&&input.length<=5000,'Enter 1–5000 authorized events.')
 const ids=new Map(logs.map(e=>[e.id,e]))
 let inserted=0
 for(const [index,row] of input.entries()){
   const prefix='Row '+(index+1)+': '

   requireInput(row&&[row.id,row.kind,row.actor].every(x=>typeof x==='string'&&x.trim()&&x.length<=120),prefix+'Each event needs a short ID, kind and actor.')
   const ts=eventSeconds(row)
   requireInput(Number.isFinite(ts)&&ts>=0&&ts<253402300800,prefix+'Use Unix seconds or a date with timezone in time, or archive seconds in ts. Both must agree if supplied.')
   const e={id:row.id,actor:row.actor,kind:row.kind,ts}
   if(ids.has(row.id)){
     const prior=ids.get(row.id)
     requireInput(prior.actor===e.actor&&prior.kind===e.kind&&prior.ts===e.ts,'Conflicting event ID '+row.id+' at row '+(index+1))
     continue
   }
   ids.set(row.id,e);logs.push(e);inserted++
 }
 requireInput(logs.length<=5000,'Local limit is 5000 events.')
 // Validate the whole batch before skipping the sort and alert scan.
 if(!inserted)return {inserted:0,duplicates:input.length}
 const windows=new Map(),known=new Set(alerts.map(a=>a.evidence))
 for(const e of [...logs].sort((a,b)=>a.ts-b.ts)){
   const limit=e.kind==='login_failure'?3:e.kind==='api_request'?10:0
   if(!limit)continue
   const key=JSON.stringify([e.actor,e.kind])
   const group=(windows.get(key)||[]).filter(x=>e.ts-x.ts<=60)
   group.push(e)
   if(group.length===limit){
     const evidence=JSON.stringify(group.map(x=>x.id))
     if(!known.has(evidence))alerts.unshift({...e,id:alerts.length+1,evidence,score:limit===3?80:60,status:'Open'})
     group.length=0
   }
   windows.set(key,group)
 }
 return {inserted,duplicates:input.length-inserted}
}

// One committed snapshot per backup. Drafts never leave their browser profile.
function setupBackup(){
  const format=storageKey+'.backup.v1'
  const panel=document.createElement('details')
  panel.id='workspaceBackup'
  panel.style.maxWidth='100%'
  panel.innerHTML=`<summary>Backup and restore</summary>
    <p>Export committed data only. Drafts stay here. Keep this unencrypted file private.
    Restore a trusted backup in an empty browser profile with no drafts.</p>
    <button type="button" id="saveBackup">Download backup</button>
    <button type="button" id="recoverRaw" hidden>Save unverified text for manual recovery</button>
    <label>Check backup file<input id="backupFile" type="file" accept=".json,application/json"></label>
    <p id="backupStatus" role="status"></p>
    <button type="button" id="restoreBackup" disabled>Restore into empty workspace</button>
    <button type="button" class="minor" id="cancelRestore" hidden>Cancel restore</button>`
  document.querySelector('.storage').append(panel)
  const file=panel.querySelector('#backupFile'),save=panel.querySelector('#saveBackup')
  const status=panel.querySelector('#backupStatus'),restore=panel.querySelector('#restoreBackup')
  const recover=panel.querySelector('#recoverRaw')
  const cancel=panel.querySelector('#cancelRestore')
  let candidate=null,damaged=null,operation=null
  function cancelRestore(){
    if(!operation)return
    operation.abort()
    operation=null
    candidate=null
    restore.disabled=true
    cancel.hidden=true
    status.textContent='Restore cancelled. Check the file again to restore.'
  }
  cancel.onclick=cancelRestore
  // A page restored from history must not retain a checked file or queued write.
  addEventListener('pagehide',cancelRestore)
  function usage(raw){
    return ' · '+Math.floor(raw.length*100/workspaceLimit)+'% of workspace limit'
  }
  function download(blob,suffix){
    const link=document.createElement('a')
    link.href=URL.createObjectURL(blob)
    link.download=storageKey.split('.')[0]+suffix
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),2000)
  }
  async function checksum(raw){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(format+'\n'+raw))
    return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
  }
  function checkEmpty(){
    requireInput(localStorage.getItem(storageKey)===null&&pendingDrafts.size===0&&
      !Object.keys(localStorage).some(k=>k.startsWith(draftPrefix)),
      'Restore stopped. This profile already contains data or drafts.')
  }
  async function run(action){
    if(action!==saveDamaged)damaged=null
    recover.hidden=true
    file.disabled=save.disabled=restore.disabled=true
    status.textContent='Checking…'
    try{
      requireInput(navigator.locks&&crypto.subtle,'Use a secure browser with Web Locks.')
      await action()
    }catch(error){
      // Only a failed atomic write may retain a fully checked snapshot.
      if(error.name==='AbortError'){
        cancelRestore()
      }else if(error.name==='QuotaExceededError'&&candidate){
        status.textContent='Insufficient storage. Nothing restored. Free space and retry in this tab.'
      }else{
        candidate=null
        status.textContent=error.name==='Error'?error.message:'Cannot read backup or storage. Check the file and browser permissions.'
      }
    }finally{
      file.disabled=save.disabled=false
      recover.hidden=damaged===null
      restore.disabled=!candidate
      cancel.hidden=!candidate
      if(!candidate)operation=null
    }
  }
  async function saveDamaged(){
    const raw=damaged
    damaged=null
    await navigator.locks.request(storageKey,()=>{
      requireInput(raw!==null&&localStorage.getItem(storageKey)===raw,'Workspace changed. Start a new backup.')
      download(new Blob([raw],{type:'text/plain;charset=utf-8'}),'-unverified.txt')
      status.textContent='Unverified text saved for manual recovery only. Keep it private.'
    })
  }
  recover.onclick=()=>run(saveDamaged)
  save.onclick=()=>run(async()=>{
    candidate=null
    operation=null
    cancel.hidden=true
    const raw=await navigator.locks.request(storageKey,()=>localStorage.getItem(storageKey))
    requireInput(raw!==null,'No committed data to export.')
    let summary,canonical
    try{
      const workspace=JSON.parse(raw)
      canonical=JSON.stringify(workspace)
      requireInput(canonical.length<workspaceLimit,'Workspace is too large to restore.')
      summary=await validateBackup(workspace)
    }catch{
      damaged=raw
      throw Error('Stored data could not be verified. Save a private text copy for manual recovery before clearing anything.')
    }
    const digest=await checksum(canonical)
    // Avoid serializing the full workspace twice. Recheck after asynchronous work.
    const blob=new Blob(['{"format":',JSON.stringify(format),',"workspace":',canonical,
      ',"checksum":',JSON.stringify(digest),'}'],{type:'application/json'})
    await navigator.locks.request(storageKey,()=>{
      requireInput(localStorage.getItem(storageKey)===raw,'Workspace changed. Start a new backup.')
      download(blob,'-backup.json')
      status.textContent='Backup prepared · '+summary+usage(canonical)
    })
  })
  file.onchange=()=>run(async()=>{
    candidate=null
    operation=new AbortController()
    const {signal}=operation
    cancel.hidden=false
    const selected=file.files[0]
    file.value=''
    requireInput(selected&&selected.size<=6000000,'Choose a JSON backup up to 6 MB.')
    checkEmpty()
    let data
    try{
      data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer()))
    }catch{throw Error('Invalid backup file. Select a complete UTF-8 JSON backup.')}
    signal.throwIfAborted()
    requireInput(data?.format===format,'Wrong application or backup version.')
    const raw=JSON.stringify(data.workspace)
    requireInput(raw&&raw.length<workspaceLimit,'Invalid workspace size.')
    requireInput(data.checksum===await checksum(raw),'Backup checksum mismatch.')
    signal.throwIfAborted()
    const summary=await validateBackup(data.workspace)
    signal.throwIfAborted()
    checkEmpty()
    candidate=raw
    status.textContent='Ready to restore · '+summary+usage(raw)
  })
  restore.onclick=()=>run(async()=>{
    requireInput(candidate,'Check a backup first.')
    // Cancellation also withdraws a queued lock request before it can write.
    const {signal}=operation
    await navigator.locks.request(storageKey,{signal},()=>{
      signal.throwIfAborted()
      checkEmpty()
      localStorage.setItem(storageKey,candidate)
      requireInput(localStorage.getItem(storageKey)===candidate,
        'Storage did not confirm the restored data. Inspect this workspace before retrying.')
      candidate=null
      operation=null
    })
    location.assign('/')
  })
}
function backupField(value,max){
  return typeof value==='string'&&value.trim().length>0&&value.length<=max
}
function backupTime(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value))return false
  const iso=value.replace(' ','T')+'.000Z'
  return Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString()===iso
}
function backupShape(row,keys){
  return row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===keys.length&&keys.every(key=>Object.hasOwn(row,key))
}
async function validateBackup(db){
  requireInput(backupShape(db,['logs','alerts','reviews'])&&Array.isArray(db.logs)&&db.logs.length>0&&db.logs.length<=5000&&
    Array.isArray(db.alerts)&&Array.isArray(db.reviews),'Invalid event workspace.')
  const events=new Map(),evidence=new Set(),alerts=new Map(),latest=new Map()
  for(const e of db.logs){
    requireInput(backupShape(e,['id','actor','kind','ts'])&&[e.id,e.actor,e.kind].every(x=>backupField(x,120))&&
      Number.isFinite(e.ts)&&e.ts>=0&&e.ts<253402300800&&!events.has(e.id),'Invalid or duplicate event.')
    events.set(e.id,e)
  }
  for(const a of db.alerts){
    requireInput(backupShape(a,['id','actor','kind','ts','evidence','score','status'])&&
      a.id===db.alerts.length-alerts.size&&typeof a.evidence==='string','Invalid alert.')
    const ids=JSON.parse(a.evidence)
    const threshold=a.kind==='login_failure'?3:a.kind==='api_request'?10:0
    requireInput(threshold&&a.score===(threshold===3?80:60)&&Array.isArray(ids)&&ids.length===threshold&&
      new Set(ids).size===threshold&&!evidence.has(JSON.stringify(ids))&&ids.every(id=>{
        const e=events.get(id)
        return e&&e.kind===a.kind&&e.actor===a.actor&&e.ts<=a.ts&&a.ts-e.ts<=60
      })&&events.get(ids.at(-1)).ts===a.ts,'Invalid alert evidence.')
    evidence.add(JSON.stringify(ids))
    alerts.set(a.id,a)
  }
  // Older imports may have extra historical alerts after late events. Every
  // current detection must still have its evidence in the saved alert list.
  const replay={logs:[],alerts:[],reviews:[]}
  processRequest(replay,'events',{events:db.logs})
  requireInput(replay.alerts.every(a=>evidence.has(a.evidence)),'Missing detected alerts.')
  for(const r of db.reviews){
    requireInput(backupShape(r,['alert','decision','created','note'])&&alerts.has(r.alert)&&backupTime(r.created)&&
      ['Acknowledged','Open','False positive'].includes(r.decision)&&typeof r.note==='string'&&r.note.length<=500,'Invalid review.')
    if(!latest.has(r.alert))latest.set(r.alert,r.decision)
  }
  for(const a of alerts.values())requireInput(a.status===(latest.get(a.id)||'Open'),'Review status mismatch.')
  return events.size+' events · '+alerts.size+' alerts · '+db.reviews.length+' reviews'
}
setupBackup()
