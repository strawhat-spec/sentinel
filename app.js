'use strict';
const $ = id => document.getElementById(id);
const el = (tag, text = '') => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
async function api(route = 'state', data) {
  const res = await fetch('/api/' + route, data === undefined ? {} : {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || 'Unable to process request');
  return result;
}
function bind(control, action) {
  if (typeof control === 'string') control = $(control);
  control.onclick = async () => {
    control.disabled = true;
    $('status').textContent = 'Working…';
    try {
      const message = await action();
      $('status').textContent = typeof message === 'string' ? message : 'Updated';
    } catch (err) {
      $('status').textContent = err.message;
    } finally {
      control.disabled = false;
    }
  };
}
function button(text, action) {
  const b = el('button', text);
  b.className = 'minor';
  bind(b, action);
  return b;
}
function card(id, heading, text) {
  const item = el('article');
  item.append(el('h3', heading), el('p', text));
  $(id).append(item);
  return item;
}
function bytes(file) {
  if (file.size > 5242880) throw Error('Choose a file up to 5 MiB');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('File read failed'));
    reader.readAsDataURL(file);
  });
}
function save(name, content, type = 'text/plain') {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([content], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
const example = Array.from({length:13}, (_,i)=>({
  id:'sample-'+i,actor:i<3?'account-7':'client-8',time:1700000000+i,
  kind:i<3?'login_failure':'api_request'
}));
const sampleLog=JSON.stringify(example,null,2)
$('log').value=sampleLog;
// Keep summaries and exports scoped to all matches, independent of pagination.
const dashboard=el('details'),riskRows=el('div'),activity=el('div')
dashboard.id='riskDashboard'
dashboard.append(el('summary','Risk dashboard'),riskRows,activity)
$('brief').before(dashboard)
function renderRisk(visible){
  const groups=new Map(),actors=new Map()
  for(const a of visible){
    const group=groups.get(a.score)||{total:0,open:0}
    group.total++
    if(a.status==='Open')group.open++
    groups.set(a.score,group)
    actors.set(a.actor,(actors.get(a.actor)||0)+1)
  }
  riskRows.replaceChildren()
  activity.replaceChildren()
  if(!visible.length){
    riskRows.append(el('p','No alerts match the current filters.'))
    return
  }
  const selected=$('quickScope')
  for(const [score,{total,open}] of [...groups].sort((a,b)=>b[0]-a[0])){
    const active=selected.value===String(score)
    const pick=el('button',(active?'Clear risk ':'Risk ')+score+' · '+open+' open / '+total+' total')
    pick.className='minor'
    pick.disabled=![...selected.options].some(o=>o.value===String(score))
    pick.onclick=()=>{
      selected.value=active?'':String(score)
      applySearch()
      selected.focus()
    }
    const bar=el('progress')
    bar.value=total
    bar.max=visible.length
    bar.style.width='100%'
    bar.setAttribute('aria-label','Risk '+score+' · '+total+' of '+visible.length+' visible alerts')
    riskRows.append(pick,bar)
  }
  activity.append(el('p','Most frequent actors in this view'))
  for(const [actor,n] of [...actors].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,5)){
    activity.append(el('p',actor+' · '+n))
  }
}
const printable=el('button','Download printable report')
printable.id='printReport'
printable.className='minor'
$('saveBrief').after(printable)
function printReport(alerts,summary){
  // Build all user-controlled fields as text nodes in an inert document.
  const doc=document.implementation.createHTMLDocument('SENTINEL investigation report')
  const meta=el('meta')
  meta.charset='utf-8'
  doc.head.prepend(meta)
  doc.head.append(el('style',`
    @page{size:A4 landscape;margin:14mm}
    body{font:14px/1.5 system-ui;color:#142839;margin:4%;overflow-wrap:anywhere}
    header{border-top:5px solid #08796d;padding-top:14px}
    h1{font-size:28px;margin:0}strong{color:#08796d;letter-spacing:.1em}
    table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}
    td,th{text-align:left;vertical-align:top;padding:8px;border-bottom:1px solid #b7c6ce}
    th{background:#e9f2f2}tr{break-inside:avoid}
    th:first-child,th:nth-child(5){width:6%}th:last-child{width:24%}
    footer{margin-top:20px;color:#496171}@media print{body{margin:0}}
  `))
  const header=el('header'),table=el('table'),head=table.createTHead().insertRow()
  header.append(el('strong','SENTINEL'),el('h1','Alert investigation report'),
    el('p','Generated '+new Date().toISOString()+' · All filtered alerts, across all pages'))
  for(const line of summary)header.append(el('p',line))
  for(const title of ['ID','Status','Actor','Event type','Risk','Time (UTC)','Evidence IDs'])head.append(el('th',title))
  const body=table.createTBody()
  for(const a of alerts){
    const row=body.insertRow()
    for(const field of [a.id,a.status,a.actor,a.kind,a.score,new Date(a.ts*1000).toISOString(),JSON.parse(a.evidence).join(', ')]){
      row.insertCell().textContent=field
    }
  }
  doc.body.append(header,table,el('footer','Review notes are excluded. Keep actor and evidence identifiers private.'))
  save('sentinel-report.html','<!doctype html>'+doc.documentElement.outerHTML,'text/html;charset=utf-8')
}
function summarizeAlerts(visible){
  renderRisk(visible)
  const pending=visible.filter(a=>a.status==='Open')
  const actors=new Set(visible.map(a=>a.actor))
  const evidence=new Set(visible.flatMap(a=>JSON.parse(a.evidence)))
  const lead=pending.slice().sort((a,b)=>b.score-a.score||b.ts-a.ts||b.id-a.id)[0]
  const summary=[visible.length+' visible alerts · '+pending.length+' open',
    actors.size+' distinct actors · '+evidence.size+' distinct evidence IDs',
    lead?'Review first: #'+lead.id+' · '+lead.actor+' · risk '+lead.score+'/100':'No open alerts in this view.']
  $('briefText').innerText=summary.join('\n')
  printable.disabled=!visible.length
  printable.onclick=()=>printReport(visible,summary)
  $('saveBrief').disabled=!visible.length
  $('saveBrief').onclick=()=>save('investigation.txt',[
    'SENTINEL · Filtered alert summary',new Date().toISOString(),...summary,'',
    ...visible.map(a=>'#'+a.id+' | '+a.status+' | '+a.actor+' | '+a.kind+' | risk '+a.score+' | '+new Date(a.ts*1000).toISOString()+' | Evidence '+JSON.parse(a.evidence).join(', '))
  ].join('\n'),'text/plain')
}
const pageSize=50
const alertPages=el('div'),pageLabel=el('small')
alertPages.id='alertPages'
alertPages.className='rail'
alertPages.hidden=true
pageLabel.setAttribute('role','status')
$('alerts').before(alertPages)
let quickIndex=[],matches=[],offset=0
function pageControl(label,position){
  const control=el('button',label)
  control.className='minor'
  control.onclick=()=>{offset=position();drawAlerts()}
  return control
}
const first=pageControl('First page',()=>0)
const previous=pageControl('Previous page',()=>offset-pageSize)
const next=pageControl('Next page',()=>offset+pageSize)
const last=pageControl('Last page',()=>Math.floor((matches.length-1)/pageSize)*pageSize)
alertPages.append(pageLabel,first,previous,next,last)
function drawAlerts(){
  const end=Math.min(offset+pageSize,matches.length)
  alertPages.hidden=matches.length<=pageSize
  first.disabled=previous.disabled=offset===0
  next.disabled=last.disabled=end===matches.length
  pageLabel.textContent=matches.length?(offset+1)+'–'+end+' of '+matches.length+' alerts · Reports include all matches':''
  $('alerts').replaceChildren()
  for(const item of matches.slice(offset,end))renderAlert(item)
}
function applySearch(keepPage=false){
  const term=$('quickSearch').value.trim().toLowerCase()
  const scope=$('quickScope').value
  const byId=/^#\d+$/.test(term)
  const status=$('filter').selectedIndex?$('filter').value:''
  const queue=status?quickIndex.filter(({a})=>a.status===status):quickIndex
  matches=queue.filter(({a,text})=>(byId?'#'+a.id===term:text.includes(term))&&(!scope||String(a.score)===scope))
  if($('cooldown').checked){
    const last=new Map(),keep=new Set()
    for(const item of [...matches].sort((x,y)=>x.a.ts-y.a.ts||x.a.id-y.a.id)){
      const {actor,kind,ts}=item.a,key=JSON.stringify([actor,kind])
      if(last.has(key)&&ts-last.get(key)<=60)continue
      last.set(key,ts)
      keep.add(item)
    }
    matches=matches.filter(item=>keep.has(item))
  }
  if($('prioritize').checked)matches.sort(({a},{a:b})=>
    Number(b.status==='Open')-Number(a.status==='Open')||b.score-a.score||b.ts-a.ts||b.id-a.id)
  offset=keepPage===true?Math.min(offset,Math.max(0,Math.floor((matches.length-1)/pageSize)*pageSize)):0
  drawAlerts()
  summarizeAlerts(matches.map(item=>item.a))
  $('quickCount').textContent=(matches.length||!queue.length)?matches.length+' of '+queue.length+' alerts':'No matching alerts'
}
$('cooldown').onchange=$('prioritize').onchange=applySearch
$('quickSearch').oninput=applySearch
$('quickScope').onchange=applySearch
$('quickReset').onclick=()=>{
  $('filter').selectedIndex=0
  $('cooldown').checked=$('prioritize').checked=false
  $('quickSearch').value=''
  $('quickScope').value=''
  applySearch()
  $('quickSearch').focus()
}
const recovering=typeof draftRead==='function'
if(recovering){
  const draft=draftRead('intake')
  if(typeof draft==='string'){$('log').value=draft;draftNotice('Unsubmitted event draft restored.')}
  $('log').addEventListener('input',()=>draftWrite('intake',$('log').value))
  $('discardDraft').onclick=()=>{
    if(!draftRemove('intake'))return;$('log').value=sampleLog;draftNotice('Event draft discarded.')
  }
}
function renderAlert(item){
    const {a}=item
    const row = card('alerts', '#'+a.id+' · '+a.actor+' · '+a.status,
      a.kind+' • '+JSON.parse(a.evidence).length+' in 60 s • risk '+a.score+'/100\n'+
      new Date(a.ts*1000).toISOString()+'\nEvidence '+JSON.parse(a.evidence).join(', '));
    row.dataset.state=a.status;
    const note = el('input');
    note.placeholder = 'Review note';
    note.setAttribute('aria-label','Review note for alert '+a.id);
    if(recovering){
      note.maxLength=500
      const key='note-'+a.id,prior=item.note??draftRead(key)
      if(typeof prior==='string'&&prior.length<=500)note.value=prior
      note.addEventListener('input',()=>note.value?draftWrite(key,note.value):clearNoteDraft(key))
    }
    note.value=item.note??note.value
    note.addEventListener('input',()=>{item.note=note.value})
    row.append(note);
    for (const decision of ['Acknowledged','False positive','Open']) {
      row.append(button(decision,async ()=>{
        const submitted=note.value
        await api('reviews',{id:a.id,decision,note:submitted});
        if(recovering)draftRemove('note-'+a.id,submitted)
        await refresh(true);
      }));
    }
}
async function refresh(keepPage=false) {
  const s = await api();
  $('count').textContent = s.events + ' events';
  quickIndex=[]
  $('history').replaceChildren();
  const open=s.alerts.filter(a=>a.status==='Open').length;
  $('opened').textContent=open;
  $('reviewed').textContent=s.alerts.length-open;
  $('peak').textContent=s.alerts.length?Math.max(...s.alerts.map(a=>a.score)):'—';
  $('bars').replaceChildren();
  for(const a of [...s.alerts].sort((a,b)=>b.ts-a.ts).slice(0,30)){
    const bar=el('i');
    bar.style.height=a.score+'%';
    bar.title='Alert '+a.id+' · '+a.score+'/100';
    $('bars').append(bar);
  }
  for (const a of s.alerts) {
    quickIndex.push({a,text:[a.actor,a.kind,a.status].join(' ').toLowerCase()})
  }
  applySearch(keepPage)
  for (const r of s.reviews) card('history','#'+r.alert+' · '+r.decision,r.created+' UTC • '+r.note);
}
bind('import',async ()=>{
  const submitted=$('log').value
  const result = await api('events',{events:JSON.parse(submitted)});
  if(recovering&&draftRemove('intake',submitted)){draftNotice('Submitted event batch; matching draft cleared.')}
  await refresh();
  return result.inserted+' ingested • '+result.duplicates+' duplicates';
});

refresh().catch(err => $('status').textContent = err.message);

// The local browser workspace already holds all statuses in quickIndex.
$('filter').onchange=typeof draftRead==='function'?applySearch:()=>refresh().catch(e=>$('status').textContent=e.message);