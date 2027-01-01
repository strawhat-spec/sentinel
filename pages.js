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
  if(refreshing){feedback('Wait for the latest data before exporting.');return}
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([content], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

const route=location.pathname.slice(1);
const feedback=message=>$('status').textContent=message;
function option(select,label,value){
  const opt=el('option',label); opt.value=value; select.append(opt);
}
function renderList(items,draw){
  $('list').replaceChildren();
  for(const item of items)draw(item);
}
// Watch before the initial read so a second tab cannot race startup.
let refreshing=false,refreshView
if(typeof storageKey!=='undefined'){
  function invalidate(){
    refreshing=true
    if(refreshView)refreshView()
  }
  addEventListener('storage',event=>{
    if(event.key===storageKey||event.key===null)invalidate()
  })
  addEventListener('pageshow',event=>{if(event.persisted)invalidate()})
}
const retryRead=el('button','Retry loading')
retryRead.id='retryRead'
retryRead.hidden=true
const work=document.querySelector('.work')
work.before(retryRead)
function readFailed(error){
  // Preserve filters and page position, but prevent actions on stale rows.
  work.inert=true
  retryRead.hidden=false
  retryRead.disabled=false
  feedback(error.name==='SecurityError'
    ?'Browser storage is blocked. Allow site storage and retry.'
    :'Could not load the latest data. Retry before exporting.')
}
async function openView(){
  retryRead.disabled=true
  try{
    await start()
    if(!refreshing){
      work.inert=false
      retryRead.hidden=true
    }
  }catch(error){readFailed(error)}
}
retryRead.onclick=()=>refreshView?refreshView():openView()
function watchSnapshot(read,apply){
  let version=0,running=false
  refreshView=async()=>{
    version++
    if(running)return
    running=true
    retryRead.disabled=true
    try{
      // Coalesce changes while the previous locked read is in flight.
      for(;;){
        const current=version
        let snapshot
        try{snapshot=await read()}
        catch(error){
          // A newer notification supersedes failures as well as results.
          if(current!==version)continue
          throw error
        }
        if(current!==version)continue
        apply(snapshot)
        work.inert=false
        retryRead.hidden=true
        refreshing=false
        break
      }
    }catch(error){readFailed(error)}
    finally{running=false}
  }
  if(refreshing)refreshView()
}
async function start(){
  // The archive needs only the event list, not a second workspace read.
  const state=route==='events'?{}:await api();

  let logs=route==='events'?await api('events'):state.reviews;
  // Keep incident context separate from the filtered review export.
  const incident=el('section')
  incident.hidden=true
  incident.id='incident'
  incident.tabIndex=-1
  if(route==='audit')$('list').before(incident)
  const alerts=new Map((state.alerts||[]).map(a=>[a.id,a]))
  let eventIndex
  async function investigate(id,origin){
    const alert=alerts.get(id)
    if(!alert)return
    if(!eventIndex)eventIndex=new Map((await api('events')).map(e=>[e.id,e]))
    if(!origin.isConnected)return
    const evidence=JSON.parse(alert.evidence)
    const entries=[]
    for(const key of evidence){
      const e=eventIndex.get(key)
      if(e)entries.push({time:e.ts*1000,label:e.kind+' · '+key,type:'Event'})
    }
    const related=el('details'),nearby=el('div'),period=el('div')
    related.id='relatedEvents'
    related.append(el('summary','Other activity by this actor'),period,nearby)
    const ids=new Set(evidence)
    const candidates=[...eventIndex.values()].filter(e=>e.actor===alert.actor&&!ids.has(e.id))
      .sort((a,b)=>a.ts-b.ts)
    function showWindow(minutes){
      const rows=candidates.filter(e=>Math.abs(e.ts-alert.ts)<=minutes*60)
      nearby.replaceChildren(el('p',rows.length+' additional events within '+minutes+' min before or after alert #'+id+' · UTC'))
      for(const control of period.children)control.setAttribute('aria-pressed',String(control.value===String(minutes)))
      const more=el('button','Show next 25')
      const list=el('ol')
      let cursor=0
      function draw(){
        for(const e of rows.slice(cursor,cursor+25)){
          const item=el('li')
          item.append(el('strong',e.kind+' · '+e.id),el('p',new Date(e.ts*1000).toISOString()))
          list.append(item)
        }
        cursor+=25
        more.hidden=cursor>=rows.length
      }
      more.onclick=draw
      draw()
      nearby.append(list,more)
    }
    for(const minutes of [1,5,60]){
      const control=el('button','±'+minutes+' min')
      control.value=String(minutes)
      control.className='minor'
      control.onclick=()=>showWindow(minutes)
      period.append(control)
    }
    showWindow(5)
    const found=entries.length
    entries.push({time:alert.ts*1000,label:'Risk '+alert.score+'/100',type:'Alert'})
    // Visit oldest reviews first without copying the entire history.
    for(let i=logs.length-1;i>=0;i--){
      const r=logs[i]
      if(r.alert===id)entries.push({time:Date.parse(r.created.replace(' ','T')+'Z'),type:'Review',label:r.decision+' · '+r.note})
    }
    entries.sort((a,b)=>a.time-b.time)
    const kind=el('select'),list=el('ol'),close=el('button','Close incident')
    kind.setAttribute('aria-label','Timeline entries')
    for(const value of ['All','Event','Alert','Review'])option(kind,value,value)
    kind.onchange=()=>{
      list.replaceChildren()
      for(const e of entries){
        if(kind.value!=='All'&&kind.value!==e.type)continue
        const item=el('li')
        item.append(el('strong',e.type),el('p',Number.isFinite(e.time)?new Date(e.time).toISOString():'Time unavailable'),el('p',e.label))
        list.append(item)
      }
    }
    close.onclick=()=>{incident.hidden=true;incident.replaceChildren();origin.focus()}
    incident.replaceChildren(el('h3','Incident #'+id+' · '+alert.actor),
      el('p','All saved activity for this alert · '+found+' of '+evidence.length+' events · UTC'),kind,list,related,close)
    kind.onchange()
    incident.hidden=false
    incident.focus()
  }
  const terms=new Map()
  const orders=new Map()
  function indexLogs(){
    terms.clear()
    orders.clear()
    orders.set('',logs)
    for(const x of logs){
      const fields=route==='events'
        ? [x.actor,x.kind,x.id,new Date(x.ts*1000).toISOString()]
        : ['#'+x.alert,x.decision,x.created+' UTC',x.note]
      terms.set(x,(fields.join(' ')+' '+JSON.stringify(x)).toLowerCase())
    }
  }
  indexLogs()
  function orderedLogs(sort){
    if(!orders.has(sort)){
      const direction=sort==='desc'?-1:1
      orders.set(sort,[...logs].sort((a,b)=>direction*(a.ts-b.ts)))
    }
    return orders.get(sort)
  }
  let visible=[],offset=0
  const timeline=el('details'),bars=el('div')
  timeline.append(el('summary','Activity timeline · UTC'),bars)
  if(route==='events')$('breakdown').after(timeline)
  let interval=null
  const leaveInterval=el('button')
  leaveInterval.className='minor'
  leaveInterval.hidden=true
  const earlier=el('button','Earlier activity'),later=el('button','Later activity')
  const utcLabel=t=>new Date(t*1000).toISOString().replace('T',' ').replace('.000Z',' UTC')
  function shift(ts){
    const width=interval.end-interval.start
    const start=interval.start+Math.floor((ts-interval.start)/width)*width
    interval={start,end:start+width}
    leaveInterval.textContent='Clear interval · '+utcLabel(start)+' to '+utcLabel(interval.end-1)
    filter()
    leaveInterval.focus()
  }
  if(route==='events')timeline.before(earlier,leaveInterval,later)
  leaveInterval.onclick=()=>{interval=null;filter();$('find').focus()}
  function plot(times,utc){
    bars.replaceChildren()
    const step=Math.max(1,Math.ceil((times.at(-1)-times[0]+1)/12))
    const bins=new Array(12).fill(0)
    for(const ts of times)bins[Math.floor((ts-times[0])/step)]++
    const max=Math.max(...bins)
    bins.forEach((count,i)=>{
      const start=times[0]+step*i
      if(start>times.at(-1))return
      const row=el('button',utc(start)+' · '+count+' events')
      row.className='minor'
      row.disabled=!count
      const bar=el('progress')
      bar.value=count;bar.max=max
      bar.setAttribute('aria-label','Relative event volume')
      row.append(el('br'),bar)
      row.onclick=()=>{
        const chosen=visible.filter(e=>e.ts>=start&&e.ts<start+step)
        const actors=new Set(chosen.map(e=>e.actor))
        for(const b of bars.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===row))
        list.replaceChildren()
        const top=new Map()
        for(const e of chosen)top.set(e.actor,(top.get(e.actor)||0)+1)
        for(const [actor,n] of [...top].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,5)){
          const focus=el('button',actor+' · '+n)
          focus.className='minor'
          focus.onclick=()=>{$('actor').value=actor;filter();$('actor').focus()}
          list.append(focus)
        }
        const download=el('button','Save interval JSON')
        download.onclick=()=>save('interval-'+start+'.json',JSON.stringify(chosen,null,2),'application/json')
        const zoom=el('button','Inspect interval')
        zoom.onclick=()=>{
          interval={start,end:start+step}
          leaveInterval.textContent='Clear interval · '+utc(start)+' to '+utc(start+step-1)
          filter()
          leaveInterval.focus()
        }
        list.append(download,zoom)
        const kinds=new Set(chosen.map(e=>e.kind))
        detail.textContent=utc(start)+' to '+utc(Math.min(start+step-1,times.at(-1)))+
          ' · '+chosen.length+' events · '+actors.size+' actors · '+[...kinds].slice(0,5).join(', ')
      }
      bars.append(row)
    })
    const detail=el('p','Choose an interval to inspect its actors and event types.')
    detail.setAttribute('role','status')
    const list=el('div')
    list.setAttribute('aria-label','Filter archive by top actor')
    list.setAttribute('role','group')
    bars.append(detail,list)
  }
  const controls=el('div'),label=el('span')
  controls.className='rail'
  const previous=el('button','Previous')
  previous.className='minor'
  previous.onclick=()=>{offset-=50;render()}
  const next=el('button','Next')
  next.className='minor'
  next.onclick=()=>{offset+=50;render()}
  const first=el('button','First page'),last=el('button','Last page')
  first.className=last.className='minor'
  first.onclick=()=>{offset=0;render()}
  last.onclick=()=>{offset=Math.floor((visible.length-1)/50)*50;render()}
  label.setAttribute('role','status')
  controls.append(first,previous,label,next,last)
  if(route==='events'){
    const savePage=el('button','Save current page')
    savePage.onclick=()=>save('events-page-'+(offset/50+1)+'.json',
      JSON.stringify(visible.slice(offset,offset+50),null,2),'application/json')
    controls.append(savePage)
  }
  $('list').before(controls)
  function render(){
    incident.hidden=true
    incident.replaceChildren()
    controls.hidden=visible.length<=50
    first.disabled=previous.disabled=offset===0
    last.disabled=next.disabled=offset+50>=visible.length
    label.textContent=(offset+1)+'–'+Math.min(offset+50,visible.length)+' of '+visible.length
    renderList(visible.slice(offset,offset+50),x=>{
      if(route==='events'){
        const row=card('list',x.actor+' · '+x.kind,x.id+' / '+new Date(x.ts*1000).toISOString())
        const selected=$('actor').value.trim()===x.actor
        const focus=el('button',selected?'Clear actor filter':'Filter this actor')
        focus.className='minor'
        focus.onclick=()=>{
          $('actor').value=selected?'':x.actor
          filter()
          $('actor').focus()
        }
        row.append(focus)
      }
      else{
        const row=card('list','#'+x.alert+' · '+x.decision,x.created+' UTC · '+x.note)
        if(alerts.has(x.alert)){
          const view=button('Incident timeline',()=>investigate(x.alert,view))
          row.append(view)
        }
      }
    })
  }
  const filter=(keepPage=false)=>{
    const query=$('find').value.trim().toLowerCase()
    const actor=$('actor')?.value.trim()
    const decision=$('decision')?.value,kind=$('kind')?.value,day=$('day')?.value
    const until=$('until')?.value
    const invalid=day&&until&&day>until
    const start=day?Date.parse(day)/1000:-Infinity
    const end=until?Date.parse(until)/1000+86400:Infinity
    const sort=$('sort')?.value||''
    visible=invalid?[]:orderedLogs(sort).filter(entry=>terms.get(entry).includes(query)&&
      (!actor||entry.actor===actor)&&(!decision||entry.decision===decision)&&(!kind||entry.kind===kind)&&(route!=='events'||(entry.ts>=start&&entry.ts<end)))
    if(route==='events'){
      leaveInterval.hidden=!interval
      earlier.hidden=later.hidden=!interval
      if(interval){
        let before=-Infinity,after=Infinity
        visible=visible.filter(({ts})=>{
          if(ts<interval.start)before=Math.max(before,ts)
          else if(ts>=interval.end)after=Math.min(after,ts)
          else return true
          return false
        })
        earlier.disabled=!Number.isFinite(before)
        later.disabled=!Number.isFinite(after)
        earlier.onclick=()=>shift(before)
        later.onclick=()=>shift(after)
      }
      timeline.ontoggle=null
      timeline.hidden=!visible.length
      bars.replaceChildren()
      const minutes=new Map()
      let peakMinute=Infinity,peakCount=0
      let earliest=Infinity,latest=-Infinity
      const kinds=new Map(),actors=new Map()
      for(const event of visible){
        const minute=Math.floor(event.ts/60)*60
        const n=(minutes.get(minute)||0)+1
        minutes.set(minute,n)
        if(n>peakCount||(n===peakCount&&minute<peakMinute)){
          peakMinute=minute;peakCount=n
        }
        earliest=Math.min(earliest,event.ts)
        latest=Math.max(latest,event.ts)
        actors.set(event.actor,(actors.get(event.actor)||0)+1)
        kinds.set(event.kind,(kinds.get(event.kind)||0)+1)
      }
      const top=[...kinds].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,3)
      let busiest='',peak=0
      for(const [name,count] of actors){
        if(count>peak||(count===peak&&name<busiest)){busiest=name;peak=count}
      }
      $('breakdown').textContent=visible.length?
        'Unique actors: '+actors.size+' · Most active: '+busiest+' ('+peak+') · Top event types: '+top.map(([type,n])=>type+' ('+n+')').join(', '):''
      if(visible.length){
        const utc=t=>new Date(t*1000).toISOString().replace('T',' ').replace('.000Z',' UTC')
        $('breakdown').append(el('span',' · Busiest minute: '+utc(peakMinute)+' ('+peakCount+')'))
        // Count [start, start + 60) independently of calendar boundaries.
        const times=visible.map(event=>event.ts)
        if(sort==='desc')times.reverse()
        else if(!sort)times.sort((a,b)=>a-b)
        if(timeline.open)plot(times,utc)
        timeline.ontoggle=()=>{
          if(timeline.open&&!bars.childElementCount)plot(times,utc)
        }
        let start=0,best=0,at=0
        for(let end=0;end<times.length;end++){
          while(times[end]-times[start]>=60)start++
          const size=end-start+1
          if(size>best){best=size;at=times[start]}
        }
        $('breakdown').append(el('span',' · Peak 60 seconds from '+utc(at)+' ('+best+')'))
        const peakExport=el('button','Download peak events')
        peakExport.className='minor'
        peakExport.onclick=()=>{
          const burst=visible.filter(e=>e.ts>=at&&e.ts<at+60)
          save('peak-events.json',JSON.stringify(burst,null,2),'application/json')
        }
        $('breakdown').append(peakExport)
        $('breakdown').append(el('span',' · Event window: '+utc(earliest)+
          (latest===earliest?'':' to '+utc(latest)+' · '+(latest-earliest)+' seconds elapsed')))
      }
    }
    offset=keepPage===true?Math.min(offset,Math.floor(Math.max(0,visible.length-1)/50)*50):0
    render()
    $('export').disabled=!visible.length;
    feedback(invalid?'Choose an end date on or after the start date.':visible.length?'':logs.length?'No matches. Clear your search to see all entries.':'No entries yet. Import events in the dashboard first.');
    $('count').textContent=visible.length+' of '+logs.length;
  };
  if(route==='events'){
    function updateKinds(){
      const field=$('kind'),selected=field.value
      const kinds=new Set(logs.map(e=>e.kind))
      if(selected)kinds.add(selected)
      field.options.length=1
      for(const kind of [...kinds].sort())option(field,kind,kind)
      field.value=selected
    }
    updateKinds()
    watchSnapshot(()=>api('events'),entries=>{
      logs=entries
      indexLogs()
      updateKinds()
      filter(true)
    })
    $('actor').oninput=$('sort').onchange=filter
    $('kind').onchange=$('day').onchange=$('until').onchange=filter
  }else{
    $('decision').onchange=filter
    watchSnapshot(()=>api(),latest=>{
      logs=latest.reviews
      eventIndex=null
      alerts.clear()
      for(const alert of latest.alerts)alerts.set(alert.id,alert)
      indexLogs()
      filter(true)
    })
  }
  $('reset').onclick=()=>{
    interval=null
    for(const field of ['find','kind','day','until','decision','actor','sort'])if($(field))$(field).value=''
    filter()
  }
  $('find').oninput=filter;filter();
  $('export').onclick=()=>save(route+'.json',JSON.stringify(visible,null,2),'application/json');

}
openView()


