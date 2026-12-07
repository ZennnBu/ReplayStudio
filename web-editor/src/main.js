import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import JSZip from 'jszip';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import './style.css';

const $ = (id) => document.getElementById(id);
const ui = {
  viewport:$('viewport'), empty:$('empty-state'), file:$('file-input'), emptyFile:$('empty-file-input'),
  status:$('status'), project:$('project-label'), replayName:$('replay-name'), duration:$('duration-stat'),
  events:$('events-stat'), samples:$('samples-stat'), world:$('world-stat'), play:$('play'),
  timeline:$('timeline'), time:$('time-readout'), durationLabel:$('duration-label'), speed:$('speed'),
  trimIn:$('trim-in'), trimOut:$('trim-out'), inValue:$('in-value'), outValue:$('out-value'),
  addKeyframe:$('add-keyframe'), keyframes:$('keyframes'), export:$('export'),
  exportMessage:$('export-message'), progress:$('export-progress'), progressBar:$('progress-bar'),
  resolution:$('resolution'), resetCamera:$('reset-camera')
};

let scene, camera, renderer, controls, player, playerHead, grid, replay=null, samples=[], blockEvents=[];
let duration=0, current=0, playing=false, lastFrame=0, trimStart=0, trimEnd=0, cameraKeys=[];
let blockMeshes=new Map(), blockCursor=0, lastBlockTime=-1, entityMeshes=new Map(), entitySamples=[], ffmpeg=null, ffmpegLoading=null;

function initScene(){
  scene=new THREE.Scene(); scene.background=new THREE.Color(0x0b101c); scene.fog=new THREE.Fog(0x0b101c,45,180);
  camera=new THREE.PerspectiveCamera(55,1,.1,500); camera.position.set(18,15,22);
  renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.5)); renderer.outputColorSpace=THREE.SRGBColorSpace;
  ui.viewport.prepend(renderer.domElement);
  controls=new OrbitControls(camera,renderer.domElement); controls.enableDamping=true; controls.dampingFactor=.07; controls.target.set(0,2,0);
  scene.add(new THREE.HemisphereLight(0xc8dcff,0x283044,2));
  const key=new THREE.DirectionalLight(0xffffff,2.1); key.position.set(10,25,12); scene.add(key);
  grid=new THREE.GridHelper(100,100,0x53627f,0x28344d); grid.position.y=0; scene.add(grid);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(200,200),new THREE.MeshStandardMaterial({color:0x101827,roughness:1}));
  floor.rotation.x=-Math.PI/2; floor.position.y=-.03; scene.add(floor);
  player=new THREE.Mesh(new THREE.BoxGeometry(.7,1.45,.45),new THREE.MeshStandardMaterial({color:0x38c8ed,roughness:.65}));
  playerHead=new THREE.Mesh(new THREE.BoxGeometry(.48,.48,.48),new THREE.MeshStandardMaterial({color:0xd6b18b}));
  player.add(playerHead); playerHead.position.y=.95; player.position.y=.75; scene.add(player);
  resize(); window.addEventListener('resize',resize); animate(0);
}
function resize(){
  if(!renderer)return; const w=ui.viewport.clientWidth,h=ui.viewport.clientHeight;
  camera.aspect=w/Math.max(1,h); camera.updateProjectionMatrix(); renderer.setSize(w,h,false);
}
function animate(now){
  requestAnimationFrame(animate);
  const dt=lastFrame?Math.min((now-lastFrame)/1000,.1):0; lastFrame=now;
  if(playing&&replay){current+=dt*1000*Number(ui.speed.value);if(current>=trimEnd){current=trimEnd;playing=false;ui.play.textContent='▶ Play';}renderAt(current);updateTime();}
  controls.update(); renderer.render(scene,camera);
}
function fmt(ms){const s=Math.max(0,ms)/1000;return String(Math.floor(s/60)).padStart(2,'0')+':'+(s%60).toFixed(1).padStart(4,'0');}
function updateTime(){
  ui.time.textContent=fmt(current)+' / '+fmt(duration);
  ui.timeline.value=duration?Math.round(current/duration*1000):0;
}
function clearBlocks(){for(const m of blockMeshes.values()){scene.remove(m);}blockMeshes.clear();blockCursor=0;lastBlockTime=-1;}
function interpolate(t){
  if(!samples.length)return null;
  let left=0,right=samples.length-1;
  while(left<right){const mid=(left+right)>>1;if(samples[mid].t<t)left=mid+1;else right=mid;}
  const hi=samples[left],lo=samples[Math.max(0,left-1)];
  if(!lo.data||!hi.data)return lo.data;
  const a=lo.data,b=hi.data,span=Math.max(1,hi.t-lo.t),f=Math.max(0,Math.min(1,(t-lo.t)/span));
  const yawA=Number(a.yaw)||0,yawB=Number(b.yaw)||0;
  const yawDelta=THREE.MathUtils.euclideanModulo(yawB-yawA+180,360)-180;
  return {x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f,z:a.z+(b.z-a.z)*f,yaw:yawA+yawDelta*f};
}
function rebuildBlocks(t){
  if(t<lastBlockTime){clearBlocks();}
  while(blockCursor<blockEvents.length&&blockEvents[blockCursor].t<=t){
    const ev=blockEvents[blockCursor++],d=ev.data||{},key=[d.world,d.x,d.y,d.z].join(':');
    if(ev.type==='block_break'){const old=blockMeshes.get(key);if(old){scene.remove(old);blockMeshes.delete(key);}continue;}
    if((ev.type==='block_place'||ev.type==='world_snapshot_block')&&Number.isFinite(d.x)&&Number.isFinite(d.y)&&Number.isFinite(d.z)){
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({color:materialColor(d.material),roughness:.9}));
      mesh.position.set(d.x,d.y+.5,d.z);scene.add(mesh);blockMeshes.set(key,mesh);
    }
  }
  lastBlockTime=t;
}
function materialColor(name=''){
  const n=String(name).toLowerCase();if(n.includes('diamond'))return 0x48d8e8;if(n.includes('gold'))return 0xf4c542;if(n.includes('iron'))return 0xb9c1cc;if(n.includes('wood')||n.includes('plank'))return 0x9b7048;if(n.includes('stone')||n.includes('cobble'))return 0x818995;if(n.includes('dirt')||n.includes('grass'))return 0x63864b;return 0x9c83dc;
}
function applyCamera(t){
  if(cameraKeys.length<2)return;
  const keys=[...cameraKeys].sort((a,b)=>a.t-b.t);let a=keys[0],b=keys[keys.length-1];
  for(let i=1;i<keys.length;i++){if(keys[i].t>=t){a=keys[i-1];b=keys[i];break;}}
  const f=b.t===a.t?0:THREE.MathUtils.clamp((t-a.t)/(b.t-a.t),0,1);
  camera.position.set(...a.position).lerp(new THREE.Vector3(...b.position),f);
  controls.target.set(...a.target).lerp(new THREE.Vector3(...b.target),f);
}
function renderEntities(t){
  const latest=new Map(), next=new Map(), removed=new Set();
  for(const ev of entitySamples){
    const id=ev.data.uuid;
    if(ev.t<=t){
      if(ev.type==='entity_remove'){latest.delete(id);removed.add(id);}
      else {latest.set(id,{data:ev.data,time:ev.t});removed.delete(id);}
    }else if(!next.has(id)) next.set(id,ev);
  }
  for(const [id,mesh] of entityMeshes){if(!latest.has(id)){scene.remove(mesh);entityMeshes.delete(id);}}
  for(const [id,state] of latest){
    const d=state.data, future=next.get(id);
    let x=Number(d.x)||0,y=Number(d.y)||0,z=Number(d.z)||0,yaw=Number(d.yaw)||0;
    if(future&&future.type!=='entity_remove'&&future.t>state.time){
      const f=THREE.MathUtils.clamp((t-state.time)/(future.t-state.time),0,1);
      x+=(Number(future.data.x)-x)*f;y+=(Number(future.data.y)-y)*f;z+=(Number(future.data.z)-z)*f;
      const targetYaw=Number(future.data.yaw)||0;
      yaw+=(THREE.MathUtils.euclideanModulo(targetYaw-yaw+180,360)-180)*f;
    }
    let mesh=entityMeshes.get(id);
    if(!mesh){
      const color=String(d.type||'').includes('PLAYER')?0xe2b36f:0x9b83dc;
      mesh=new THREE.Mesh(new THREE.BoxGeometry(.65,1.25,.65),new THREE.MeshStandardMaterial({color,roughness:.8}));
      scene.add(mesh);entityMeshes.set(id,mesh);
    }
    mesh.position.set(x,y+.62,z);
    mesh.rotation.y=-yaw*Math.PI/180;
  }
}
function renderAt(t){
  const p=interpolate(t);if(p){player.position.set(p.x,p.y+.75,p.z);player.rotation.y=-(p.yaw||0)*Math.PI/180;}
  rebuildBlocks(t);renderEntities(t);applyCamera(t);renderer.render(scene,camera);
}
function parseReplay(manifestText,eventsText,clientEventsText=null){
  const manifest=JSON.parse(manifestText);
  const events=eventsText.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  if(clientEventsText){
    const startedAt=Number(manifest.started_at)||0;
    const sidecar=clientEventsText.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line))
      .filter(event=>event.type==='client_player_sample'&&Number.isFinite(Number(event.timestamp_ms)))
      .map(event=>({...event,t:Math.max(0,Number(event.timestamp_ms)-startedAt)}));
    events.push(...sidecar);
  }
  events.sort((a,b)=>a.t-b.t);
  const ox=Number.isFinite(Number(manifest.origin_x))?Number(manifest.origin_x):0;
  const oy=Number.isFinite(Number(manifest.origin_y))?Number(manifest.origin_y):0;
  const oz=Number.isFinite(Number(manifest.origin_z))?Number(manifest.origin_z):0;
  for(const event of events){const d=event.data;if(d&&Number.isFinite(d.x)&&Number.isFinite(d.y)&&Number.isFinite(d.z)){d.x-=ox;d.y-=oy;d.z-=oz;}}
  replay={manifest,events};duration=Math.max(Number(manifest.duration_ms)||0,...events.map(e=>Number(e.t)||0));
  samples=events.filter(e=>(e.type==='player_sample'||e.type==='client_player_sample')&&e.data&&Number.isFinite(e.data.x));
  blockEvents=events.filter(e=>e.type==='block_place'||e.type==='block_break'||e.type==='world_snapshot_block').sort((a,b)=>a.t-b.t);
  entitySamples=events.filter(e=>(e.type==='entity_spawn'||e.type==='entity_sample'||e.type==='entity_remove')&&e.data&&e.data.uuid);
  trimStart=0;trimEnd=duration;current=0;playing=false;cameraKeys=[];clearBlocks();
  ui.empty.classList.add('hidden');ui.status.textContent='REPLAY LOADED';ui.status.style.color='#69dfb0';
  ui.project.textContent=manifest.replay_id||manifest.owner_name||'Imported replay';
  ui.replayName.textContent=manifest.display_name||manifest.replay_id||'Minecraft replay';
  ui.duration.textContent=fmt(duration);ui.events.textContent=events.length.toLocaleString();
  ui.samples.textContent=samples.length.toLocaleString();ui.world.textContent=manifest.world||'Unknown';
  ui.durationLabel.textContent=fmt(duration);
  [ui.play,ui.timeline,ui.trimIn,ui.trimOut,ui.addKeyframe,ui.export,ui.resetCamera].forEach(el=>el.disabled=false);
  ui.timeline.value=0;ui.trimIn.value=0;ui.trimOut.value=1000;ui.inValue.textContent='0.0s';ui.outValue.textContent=(duration/1000).toFixed(1)+'s';
  ui.play.textContent='▶ Play';renderAt(0);updateTime();
}
async function importFile(file){
  if(!file)return;
  try{
    let manifestText,eventsText,clientEventsText=null;
    if(file.name.toLowerCase().endsWith('.zip')){
      const zip=await JSZip.loadAsync(file);
      const manifestFile=Object.values(zip.files).find(f=>!f.dir&&f.name.endsWith('manifest.json'));
      const eventsFile=Object.values(zip.files).find(f=>!f.dir&&f.name.endsWith('events.ndjson'));
      const clientFile=Object.values(zip.files).find(f=>!f.dir&&f.name.endsWith('client-events.ndjson'));
      if(!manifestFile||!eventsFile)throw new Error('ZIP must contain manifest.json and events.ndjson.');
      [manifestText,eventsText]=await Promise.all([manifestFile.async('text'),eventsFile.async('text')]);
      if(clientFile)clientEventsText=await clientFile.async('text');
    }else throw new Error('Import a replay ZIP containing manifest.json and events.ndjson.');
    parseReplay(manifestText,eventsText,clientEventsText);
  }catch(err){alert('Could not open replay: '+err.message);}
}
function setTrim(){
  const a=Number(ui.trimIn.value)/1000*duration,b=Number(ui.trimOut.value)/1000*duration;
  trimStart=Math.min(a,b);trimEnd=Math.max(a,b);ui.inValue.textContent=(trimStart/1000).toFixed(1)+'s';ui.outValue.textContent=(trimEnd/1000).toFixed(1)+'s';
  if(current<trimStart||current>trimEnd){current=trimStart;renderAt(current);updateTime();}
}
async function loadFFmpeg(){
  if(ffmpeg)return ffmpeg;if(ffmpegLoading)return ffmpegLoading;
  ffmpegLoading=(async()=>{
    ffmpeg=new FFmpeg();
    ffmpeg.on('progress',({progress})=>{ui.progressBar.style.width=Math.round(progress*100)+'%';});
    const base='https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd';
    await ffmpeg.load({coreURL:await toBlobURL(base+'/ffmpeg-core.js','text/javascript'),wasmURL:await toBlobURL(base+'/ffmpeg-core.wasm','application/wasm')});
    return ffmpeg;
  })();
  return ffmpegLoading;
}
function downloadBlob(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
async function exportVideo(){
  if(!replay||!renderer)return;
  const width=Number(ui.resolution.value),height=Math.round(width*9/16),seconds=Math.max(.1,(trimEnd-trimStart)/1000);
  ui.export.disabled=true;ui.progress.classList.remove('hidden');ui.progressBar.style.width='0%';ui.exportMessage.textContent='Rendering replay frames… keep this tab open.';
  const oldSize=renderer.getSize(new THREE.Vector2());const oldRatio=renderer.getPixelRatio();
  try{
    renderer.setPixelRatio(1);renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();
    current=trimStart;renderAt(current);
    const stream=renderer.domElement.captureStream(30);
    const mimeType=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm','video/mp4'].find(type=>MediaRecorder.isTypeSupported(type));
    if(!mimeType)throw new Error('This browser does not support canvas video recording.');
    const recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:Math.min(width*height*5,12000000)});
    const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    const finished=new Promise((resolve,reject)=>{recorder.onstop=()=>resolve(new Blob(chunks,{type:mimeType}));recorder.onerror=reject;});
    recorder.start(250);
    const started=performance.now();
    await new Promise(resolve=>{
      const step=now=>{
        const elapsed=(now-started)/1000;current=Math.min(trimEnd,trimStart+elapsed*1000);renderAt(current);
        ui.progressBar.style.width=Math.min(85,elapsed/seconds*85)+'%';
        if(elapsed<seconds)requestAnimationFrame(step);else resolve();
      };requestAnimationFrame(step);
    });
    recorder.stop();const captured=await finished;stream.getTracks().forEach(t=>t.stop());
    if(mimeType.startsWith('video/mp4')){
      downloadBlob(captured,'ReplayStudio-Highlight.mp4');ui.progressBar.style.width='100%';ui.exportMessage.textContent='MP4 exported successfully. Your video is saved to your device.';
    }else{
      ui.exportMessage.textContent='Converting rendered video to MP4… this may take a while on mobile.';
      const engine=await loadFFmpeg();await engine.writeFile('replay.webm',await fetchFile(captured));
      const code=await engine.exec(['-i','replay.webm','-an','-c:v','libx264','-preset','ultrafast','-crf','23','-pix_fmt','yuv420p','-movflags','+faststart','replay.mp4']);
      if(code!==0)throw new Error('MP4 encoder failed.');
      const data=await engine.readFile('replay.mp4');downloadBlob(new Blob([data],{type:'video/mp4'}),'ReplayStudio-Highlight.mp4');
      ui.progressBar.style.width='100%';ui.exportMessage.textContent='MP4 exported successfully. Your video is saved to your device.';
      await engine.deleteFile('replay.webm');await engine.deleteFile('replay.mp4');
    }
  }catch(err){
    ui.exportMessage.textContent='MP4 export failed: '+err.message;
  }finally{
    renderer.setPixelRatio(oldRatio);renderer.setSize(oldSize.x,oldSize.y,false);camera.aspect=oldSize.x/Math.max(1,oldSize.y);camera.updateProjectionMatrix();current=trimStart;renderAt(current);updateTime();ui.export.disabled=false;
  }
}
ui.file.addEventListener('change',e=>importFile(e.target.files[0]));
ui.emptyFile.addEventListener('change',e=>importFile(e.target.files[0]));
ui.play.addEventListener('click',()=>{if(!replay)return;if(current>=trimEnd)current=trimStart;playing=!playing;ui.play.textContent=playing?'Ⅱ Pause':'▶ Play';if(!playing)renderAt(current);});
ui.timeline.addEventListener('input',()=>{if(!replay)return;playing=false;ui.play.textContent='▶ Play';current=Number(ui.timeline.value)/1000*duration;renderAt(current);updateTime();});
ui.trimIn.addEventListener('input',setTrim);ui.trimOut.addEventListener('input',setTrim);
ui.addKeyframe.addEventListener('click',()=>{if(!replay)return;cameraKeys.push({t:current,position:camera.position.toArray(),target:controls.target.toArray()});ui.keyframes.innerHTML='';cameraKeys.sort((a,b)=>a.t-b.t).forEach((k,i)=>{const row=document.createElement('div');row.className='keyframe-item';row.textContent='Keyframe '+(i+1)+' · '+fmt(k.t);ui.keyframes.append(row);});});
ui.resetCamera.addEventListener('click',()=>{camera.position.set(18,15,22);controls.target.set(0,2,0);controls.update();});
ui.export.addEventListener('click',exportVideo);
initScene();
