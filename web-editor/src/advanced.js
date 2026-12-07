const DB_NAME='ReplayStudioLibrary', DB_VERSION=1, STORE='replays';
const $=(id)=>document.getElementById(id);
function openLibrary(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,DB_VERSION);
    request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'id'});};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
}
async function saveReplay(file){
  if(!file||!file.name.toLowerCase().endsWith('.zip'))return;
  try{
    const db=await openLibrary();const id=(file.name+'-'+file.size+'-'+file.lastModified).replace(/[^a-zA-Z0-9._-]/g,'_');
    await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put({id,name:file.name,size:file.size,savedAt:Date.now(),blob:file});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
    db.close();await refreshLibrary();
  }catch(error){console.warn('ReplayStudio local library could not save this replay:',error);}
}
async function refreshLibrary(){
  const host=$('replay-library');if(!host)return;
  try{
    const db=await openLibrary();const rows=await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly');const req=tx.objectStore(STORE).getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});
    db.close();host.replaceChildren();
    if(!rows.length){host.textContent='No saved replays';host.classList.add('muted');return;}
    host.classList.remove('muted');
    rows.sort((a,b)=>b.savedAt-a.savedAt).forEach(row=>{
      const item=document.createElement('div');item.className='library-entry';
      const name=document.createElement('span');name.textContent=row.name+' · '+(row.size/1048576).toFixed(1)+' MB';
      const actions=document.createElement('div');actions.className='keyframe-actions';
      const load=document.createElement('button');load.className='button';load.textContent='Open';load.addEventListener('click',()=>window.ReplayStudioBridge?.loadReplayFile(new File([row.blob],row.name,{type:'application/zip'})));
      const remove=document.createElement('button');remove.className='button';remove.textContent='Delete';remove.addEventListener('click',async()=>{const db2=await openLibrary();await new Promise(resolve=>{const tx=db2.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(row.id);tx.oncomplete=resolve;});db2.close();refreshLibrary();});
      actions.append(load,remove);item.append(name,actions);host.append(item);
    });
  }catch(error){host.textContent='Local library is unavailable in this browser.';console.warn(error);}
}
function renderKeys(){
  const host=$('advanced-keyframes');if(!host)return;
  const keys=window.ReplayStudioBridge?.getCameraKeyframes?.()||[];host.replaceChildren();
  if(!keys.length){host.textContent='No camera keys';host.classList.add('muted');return;}
  host.classList.remove('muted');
  keys.forEach(key=>{
    const row=document.createElement('div');row.className='keyframe-item';
    const label=document.createElement('span');label.textContent='Camera key '+(key.index+1)+' · '+(key.t/1000).toFixed(1)+'s';
    const actions=document.createElement('div');actions.className='keyframe-actions';
    const go=document.createElement('button');go.className='button';go.textContent='Go';go.addEventListener('click',()=>window.ReplayStudioBridge?.seekCameraKeyframe(key.index));
    const del=document.createElement('button');del.className='button';del.textContent='×';del.setAttribute('aria-label','Delete camera key');del.addEventListener('click',()=>{window.ReplayStudioBridge?.removeCameraKeyframe(key.index);renderKeys();});
    actions.append(go,del);row.append(label,actions);host.append(row);
  });
}
document.querySelectorAll('[data-track]').forEach(input=>input.addEventListener('change',()=>window.ReplayStudioBridge?.setTrackVisible(input.dataset.track,input.checked)));
$('advanced-add-key')?.addEventListener('click',()=>{window.ReplayStudioBridge?.addCameraKeyframe();renderKeys();});
$('library-refresh')?.addEventListener('click',refreshLibrary);
window.addEventListener('replaystudio:loaded',event=>{saveReplay(event.detail?.file);$('advanced-add-key').disabled=false;renderKeys();});
refreshLibrary();
