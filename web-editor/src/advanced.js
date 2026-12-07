const DB_NAME='ReplayStudioLibrary', DB_VERSION=1, STORE='replays';
const $=(id)=>document.getElementById(id);
const trackNames={player:'Player',blocks:'World',entities:'Entities',camera:'Camera'};
let currentReplayFile=null;
function openLibrary(){return new Promise((resolve,reject)=>{const request=indexedDB.open(DB_NAME,DB_VERSION);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'id'});};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
async function saveReplay(file){
  if(!file||!file.name.toLowerCase().endsWith('.zip'))return;currentReplayFile=file;
  try{const db=await openLibrary();const id=(file.name+'-'+file.size+'-'+file.lastModified).replace(/[^a-zA-Z0-9._-]/g,'_');
    await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put({id,name:file.name,size:file.size,savedAt:Date.now(),blob:file});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
    db.close();await refreshLibrary();}catch(error){console.warn('ReplayStudio local library could not save:',error);}
  $('cloud-upload').disabled=false;
}
async function refreshLibrary(){
  const host=$('replay-library');if(!host)return;
  try{const db=await openLibrary();const rows=await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly');const req=tx.objectStore(STORE).getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});db.close();host.replaceChildren();
    if(!rows.length){host.textContent='No saved replays';host.classList.add('muted');return;}host.classList.remove('muted');
    rows.sort((a,b)=>b.savedAt-a.savedAt).forEach(row=>{const item=document.createElement('div');item.className='library-entry';const name=document.createElement('span');name.textContent=row.name+' · '+(row.size/1048576).toFixed(1)+' MB';
      const actions=document.createElement('div');actions.className='keyframe-actions';const load=document.createElement('button');load.className='button';load.textContent='Open';load.addEventListener('click',()=>window.ReplayStudioBridge?.loadReplayFile(new File([row.blob],row.name,{type:'application/zip'})));
      const remove=document.createElement('button');remove.className='button';remove.textContent='Delete';remove.addEventListener('click',async()=>{const db2=await openLibrary();await new Promise(resolve=>{const tx=db2.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(row.id);tx.oncomplete=resolve;});db2.close();refreshLibrary();});actions.append(load,remove);item.append(name,actions);host.append(item);});
  }catch(error){host.textContent='Local library is unavailable in this browser.';console.warn(error);}
}
function renderKeys(){
  const host=$('advanced-keyframes');if(!host)return;const keys=window.ReplayStudioBridge?.getCameraKeyframes?.()||[];host.replaceChildren();
  if(!keys.length){host.textContent='No camera keys';host.classList.add('muted');return;}host.classList.remove('muted');
  keys.forEach(key=>{const row=document.createElement('div');row.className='keyframe-item';const label=document.createElement('span');label.textContent='Key '+(key.index+1);const time=document.createElement('input');time.type='number';time.min='0';time.step='100';time.value=Math.round(key.t);time.title='Keyframe time in milliseconds';time.className='key-time-input';time.addEventListener('change',()=>{window.ReplayStudioBridge?.setCameraKeyframeTime(key.index,Number(time.value));renderKeys();});const actions=document.createElement('div');actions.className='keyframe-actions';
    const go=document.createElement('button');go.className='button';go.textContent='Go';go.addEventListener('click',()=>window.ReplayStudioBridge?.seekCameraKeyframe(key.index));
    const del=document.createElement('button');del.className='button';del.textContent='×';del.setAttribute('aria-label','Delete camera key');del.addEventListener('click',()=>{window.ReplayStudioBridge?.removeCameraKeyframe(key.index);renderKeys();});actions.append(go,del);row.append(label,time,actions);host.append(row);});
}
function renderTrackEditor(){
  const host=$('track-editor');if(!host)return;const settings=window.ReplayStudioBridge?.getTrackSettings?.();if(!settings)return;host.replaceChildren();
  Object.entries(trackNames).forEach(([key,label])=>{const value=settings[key]||{offset:0,start:0,end:0};const row=document.createElement('div');row.className='track-edit-row';
    const title=document.createElement('strong');title.textContent=label;row.append(title);
    [['Offset',value.offset],['In',value.start],['Out',Number.isFinite(value.end)?value.end:0]].forEach(([caption,initial])=>{const field=document.createElement('label');field.textContent=caption;const input=document.createElement('input');input.type='number';input.step='100';input.value=Math.round(initial);input.dataset.track=key;input.dataset.field=caption.toLowerCase();field.append(input);row.append(field);});
    row.querySelectorAll('input').forEach(input=>input.addEventListener('change',()=>{const all=[...row.querySelectorAll('input')];window.ReplayStudioBridge?.setTrackTiming(key,Number(all[0].value),Number(all[1].value),Number(all[2].value));renderTrackEditor();}));host.append(row);});
}
function renderEventLanes(){
  const host=$('event-lanes');if(!host)return;const events=window.ReplayStudioBridge?.getEventLanes?.()||[];host.replaceChildren();
  if(!events.length){host.textContent='No recorded event markers';host.classList.add('muted');return;}host.classList.remove('muted');
  const groups=[['World',events.filter(e=>/block_|world_|block_entity/.test(e.type))],['Entities',events.filter(e=>/entity_|damage/.test(e.type))],['Inventory',events.filter(e=>/inventory|item_|hand_|consume|pickup|drop/.test(e.type))],['Effects',events.filter(e=>/sound|particle|effect|camera/.test(e.type))],['Session',events.filter(e=>/record_|client_record/.test(e.type))]];
  for(const [name,items] of groups){if(!items.length)continue;const section=document.createElement('div');section.className='event-lane';const heading=document.createElement('strong');heading.textContent=name+' · '+items.length;section.append(heading);
    const markers=document.createElement('div');markers.className='event-markers';items.slice(0,120).forEach(item=>{const button=document.createElement('button');button.type='button';button.className='event-marker';button.title=item.type+' · '+(item.t/1000).toFixed(2)+'s';button.textContent=(item.t/1000).toFixed(1)+'s '+item.type.replaceAll('_',' ');button.addEventListener('click',()=>window.ReplayStudioBridge?.seek(item.t));markers.append(button);});section.append(markers);host.append(section);}
}
function cloudConfig(){return {endpoint:$('cloud-endpoint').value.trim().replace(/\/$/,''),token:$('cloud-token').value.trim()};}
function cloudHeaders(token){return token?{Authorization:'Bearer '+token}:{};}
async function cloudRequest(path,options={}){
  const {endpoint,token}=cloudConfig();if(!endpoint||!/^https:\/\//i.test(endpoint))throw new Error('Enter a valid HTTPS API base URL.');
  const apiPath=path.replace(/^\/replays/,'/api/replays');return fetch(endpoint+apiPath,{...options,headers:{...cloudHeaders(token),...(options.headers||{})}});
}
async function refreshCloud(){
  const host=$('cloud-library'),status=$('cloud-status');host.replaceChildren();status.textContent='Connecting…';
  try{const response=await cloudRequest('/replays');if(!response.ok)throw new Error('Library request failed ('+response.status+').');
    const payload=await response.json(),rows=Array.isArray(payload)?payload:(payload.replays||[]);status.textContent=rows.length+' remote replay(s) available.';
    rows.forEach(row=>{const id=String(row.id||row.replay_id||'');if(!id)return;const item=document.createElement('div');item.className='library-entry';const name=document.createElement('span');name.textContent=String(row.name||row.filename||id);
      const actions=document.createElement('div');actions.className='keyframe-actions';const open=document.createElement('button');open.className='button';open.textContent='Open';open.addEventListener('click',async()=>{try{const res=await cloudRequest('/replays/'+encodeURIComponent(id)+'/download');if(!res.ok)throw new Error('Download failed ('+res.status+').');const blob=await res.blob();const file=new File([blob],String(row.filename||row.name||id+'.zip'),{type:'application/zip'});window.ReplayStudioBridge?.loadReplayFile(file); }catch(e){status.textContent=e.message;}});
      const del=document.createElement('button');del.className='button';del.textContent='Delete';del.addEventListener('click',async()=>{try{const res=await cloudRequest('/replays/'+encodeURIComponent(id),{method:'DELETE'});if(!res.ok)throw new Error('Delete failed ('+res.status+').');await refreshCloud();}catch(e){status.textContent=e.message;}});actions.append(open,del);item.append(name,actions);host.append(item);});
  }catch(error){status.textContent='Cloud library error: '+error.message;}
}
async function uploadCloud(){
  const status=$('cloud-status');if(!currentReplayFile){status.textContent='Import a replay ZIP first.';return;}
  status.textContent='Uploading replay…';$('cloud-upload').disabled=true;
  try{const response=await cloudRequest('/replays',{method:'POST',body:currentReplayFile,headers:{'Content-Type':'application/zip','X-Replay-Filename':currentReplayFile.name}});if(!response.ok)throw new Error('Upload failed ('+response.status+').');const result=await response.json().catch(()=>({}));status.textContent='Uploaded: '+String(result.name||result.id||currentReplayFile.name);await refreshCloud();}
  catch(error){status.textContent='Cloud upload error: '+error.message;}finally{$('cloud-upload').disabled=!currentReplayFile;}
}
function exportProject(){const data=window.ReplayStudioBridge?.exportProject?.();if(!data)return;const blob=new Blob([data],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='ReplayStudio-Edit-Project.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);}
async function importProject(file){if(!file)return;try{const project=JSON.parse(await file.text());if(!window.ReplayStudioBridge?.importProject?.(project))throw new Error('This is not a supported ReplayStudio project file.');renderTrackEditor();renderKeys();}catch(error){alert('Could not import edit project: '+error.message);}}
document.querySelectorAll('[data-track]').forEach(input=>input.addEventListener('change',()=>window.ReplayStudioBridge?.setTrackVisible(input.dataset.track,input.checked)));
$('advanced-add-key')?.addEventListener('click',()=>{window.ReplayStudioBridge?.addCameraKeyframe();renderKeys();});
$('library-refresh')?.addEventListener('click',refreshLibrary);
$('project-export')?.addEventListener('click',exportProject);
$('project-import')?.addEventListener('change',event=>importProject(event.target.files?.[0]));
$('cloud-connect')?.addEventListener('click',refreshCloud);
$('cloud-upload')?.addEventListener('click',uploadCloud);
$('cloud-endpoint')?.addEventListener('change',event=>sessionStorage.setItem('replaystudio-cloud-endpoint',event.target.value));
$('cloud-token')?.addEventListener('change',event=>sessionStorage.setItem('replaystudio-cloud-token',event.target.value));
$('cloud-endpoint').value=sessionStorage.getItem('replaystudio-cloud-endpoint')||'';
$('cloud-token').value=sessionStorage.getItem('replaystudio-cloud-token')||'';
window.addEventListener('replaystudio:loaded',event=>{saveReplay(event.detail?.file);$('advanced-add-key').disabled=false;renderKeys();renderTrackEditor();renderEventLanes();});
refreshLibrary();
