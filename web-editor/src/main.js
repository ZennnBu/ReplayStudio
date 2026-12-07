import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import JSZip from 'jszip';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import './style.css';
import './advanced.js';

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
let blockMeshes=new Map(), blockCursor=0, lastBlockTime=-1, blockEntityEvents=[], blockEntityMeshes=new Map(), tileCursor=0, lastTileTime=-1, entityMeshes=new Map(), entitySamples=[], ffmpeg=null, ffmpegLoading=null;
const trackVisibility={player:true,blocks:true,entities:true,camera:true};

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
  player.add(playerHead); playerHead.position.y=.95; player.position.y=.75; player.userData.playerModel=true; scene.add(player);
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
function clearTileEntities(){for(const mesh of blockEntityMeshes.values()){scene.remove(mesh);mesh.material?.map?.dispose();mesh.material?.dispose();}blockEntityMeshes.clear();tileCursor=0;lastTileTime=-1;}
function clearBlocks(){for(const m of blockMeshes.values()){scene.remove(m);}blockMeshes.clear();blockCursor=0;lastBlockTime=-1;clearTileEntities();}
function interpolate(t){
  if(!samples.length)return null;
  let left=0,right=samples.length-1;
  while(left<right){const mid=(left+right)>>1;if(samples[mid].t<t)left=mid+1;else right=mid;}
  const hi=samples[left],lo=samples[Math.max(0,left-1)];
  if(!lo.data||!hi.data)return lo.data;
  const a=lo.data,b=hi.data,span=Math.max(1,hi.t-lo.t),f=Math.max(0,Math.min(1,(t-lo.t)/span));
  const yawA=Number(a.yaw)||0,yawB=Number(b.yaw)||0;
  const yawDelta=THREE.MathUtils.euclideanModulo(yawB-yawA+180,360)-180;
  return {x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f,z:a.z+(b.z-a.z)*f,yaw:yawA+yawDelta*f,pitch:Number(a.pitch||0)+(Number(b.pitch||0)-Number(a.pitch||0))*f,sneaking:f<.5?Boolean(a.sneaking):Boolean(b.sneaking),swimming:f<.5?Boolean(a.swimming):Boolean(b.swimming),gliding:f<.5?Boolean(a.gliding):Boolean(b.gliding),equipment:f<.5?(a.equipment||{}):(b.equipment||{})};
}
function makeBlockMesh(data){
  const material=new THREE.MeshStandardMaterial({color:materialColor(data.material),roughness:.92});
  const state=String(data.block_data||'');
  const group=new THREE.Group();
  const add=(geometry,x=0,y=0,z=0)=>{const mesh=new THREE.Mesh(geometry,material);mesh.position.set(x,y,z);group.add(mesh);};
  if(state.includes('_slab[')){
    const top=/type=top/.test(state);add(new THREE.BoxGeometry(1,.5,1),0,top?.25:-.25,0);
  }else if(state.includes('_stairs[')){
    const facing=(state.match(/facing=(north|south|east|west)/)||[])[1]||'north';
    const half=(state.match(/half=(top|bottom)/)||[])[1]||'bottom';
    add(new THREE.BoxGeometry(1,.5,1),0,half==='top'?.25:-.25,0);
    const step=new THREE.Mesh(new THREE.BoxGeometry(1,.5,.5),material);
    step.position.set(0,half==='top'?-.25:.25,facing==='north'?.25:facing==='south'?-.25:0);
    if(facing==='east'||facing==='west'){step.geometry.dispose();step.geometry=new THREE.BoxGeometry(.5,.5,1);step.position.set(facing==='east'?.25:-.25,half==='top'?-.25:.25,0);}
    group.add(step);
  }else if(state.includes('_fence[')||state.includes('_wall[')){
    add(new THREE.BoxGeometry(.25,1,.25));
    const connections=['north','south','east','west'].filter(side=>new RegExp(side+'=true').test(state));
    for(const side of connections){
      if(side==='north'||side==='south'){
        const z=side==='north'?.34:-.34;
        add(new THREE.BoxGeometry(.16,.12,.42),0,.68,z);
        add(new THREE.BoxGeometry(.16,.12,.42),0,.36,z);
      }else{
        const x=side==='west'?.34:-.34;
        add(new THREE.BoxGeometry(.42,.12,.16),x,.68,0);
        add(new THREE.BoxGeometry(.42,.12,.16),x,.36,0);
      }
    }
  }else if(state.includes('_pane[')||state.includes('_iron_bars[')){
    const ns=/north=true|south=true/.test(state),ew=/east=true|west=true/.test(state);
    if(ns||!ew)add(new THREE.BoxGeometry(.08,1,1));
    if(ew||!ns)add(new THREE.BoxGeometry(1,1,.08));
  }else if(state.includes('_door[')){
    const facing=(state.match(/facing=(north|south|east|west)/)||[])[1]||'north';
    const hinge=(state.match(/hinge=(left|right)/)||[])[1]||'left';
    const slab=new THREE.Mesh(new THREE.BoxGeometry(.12,1,.94),material);
    slab.position.set(0,0,0);
    if(facing==='east'||facing==='west')slab.geometry=new THREE.BoxGeometry(.94,1,.12);
    slab.rotation.y=(hinge==='left'?1:-1)*(facing==='north'?0:facing==='south'?Math.PI:facing==='east'?Math.PI/2:-Math.PI/2);
    group.add(slab);
  }else if(state.includes('_trapdoor[')){
    const open=/open=true/.test(state),top=/half=top/.test(state);
    const plate=new THREE.Mesh(new THREE.BoxGeometry(1,.16,1),material);
    plate.position.y=open?0:top?.42:-.42;group.add(plate);
  }else if(state.includes('_carpet[')||state.includes('_pressure_plate[')){
    add(new THREE.BoxGeometry(1,.07,1),0,-.465,0);
  }else if(state.includes('_button[')){
    add(new THREE.BoxGeometry(.22,.1,.12),0,-.4,-.43);
  }else if(state.includes('_torch')||state.includes('_lantern')){
    add(new THREE.BoxGeometry(.16,.62,.16),0,-.18,0);
    if(state.includes('lantern'))add(new THREE.BoxGeometry(.38,.38,.38),0,.18,0);
  }else{
    add(new THREE.BoxGeometry(1,1,1));
  }
  return group;
}
function rebuildBlocks(t){
  if(t<lastBlockTime){clearBlocks();}
  while(blockCursor<blockEvents.length&&blockEvents[blockCursor].t<=t){
    const ev=blockEvents[blockCursor++],d=ev.data||{},key=[d.world,d.x,d.y,d.z].join(':');
    if(ev.type==='block_break'){const old=blockMeshes.get(key);if(old){scene.remove(old);blockMeshes.delete(key);}continue;}
    if((ev.type==='block_place'||ev.type==='world_snapshot_block')&&Number.isFinite(d.x)&&Number.isFinite(d.y)&&Number.isFinite(d.z)){
      const mesh=makeBlockMesh(d);
      mesh.position.set(d.x,d.y+.5,d.z);mesh.visible=trackVisibility.blocks;scene.add(mesh);blockMeshes.set(key,mesh);
    }
  }
  lastBlockTime=t;
}
function makeTileLabel(data){
  const canvas=document.createElement('canvas');canvas.width=512;canvas.height=256;const ctx=canvas.getContext('2d');
  ctx.fillStyle='rgba(12,16,26,.92)';ctx.fillRect(0,0,512,256);ctx.strokeStyle='#8b78d8';ctx.lineWidth=8;ctx.strokeRect(4,4,504,248);
  ctx.fillStyle='#f2f4fa';ctx.font='bold 30px sans-serif';
  const lines=Array.isArray(data.lines)?data.lines:(Array.isArray(data.items)?data.items.slice(0,5).map(item=>item.amount+'x '+item.material):[data.material||'Block entity']);
  lines.slice(0,5).forEach((line,index)=>ctx.fillText(String(line).slice(0,30),22,48+index*42));
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.SpriteMaterial({map:texture,transparent:true,depthWrite:false});
  const sprite=new THREE.Sprite(material);sprite.scale.set(1.7,.85,1);sprite.position.set(Number(data.x)+.5,Number(data.y)+1.55,Number(data.z)+.5);return sprite;
}
function rebuildTileEntities(t){
  if(t<lastTileTime)clearTileEntities();
  while(tileCursor<blockEntityEvents.length&&blockEntityEvents[tileCursor].t<=t){
    const event=blockEntityEvents[tileCursor++],data=event.data||{};
    if(data.kind!=='sign'&&data.kind!=='container')continue;
    const key=[data.world,data.x,data.y,data.z].join(':');
    const old=blockEntityMeshes.get(key);if(old){scene.remove(old);old.material?.map?.dispose();old.material?.dispose();}
    const label=makeTileLabel(data);label.visible=trackVisibility.blocks;scene.add(label);blockEntityMeshes.set(key,label);
  }
  lastTileTime=t;
}
function materialColor(name=''){
  const n=String(name).toLowerCase();if(n.includes('diamond'))return 0x48d8e8;if(n.includes('gold'))return 0xf4c542;if(n.includes('iron'))return 0xb9c1cc;if(n.includes('wood')||n.includes('plank'))return 0x9b7048;if(n.includes('stone')||n.includes('cobble'))return 0x818995;if(n.includes('dirt')||n.includes('grass'))return 0x63864b;return 0x9c83dc;
}
function catmullRomVector(p0,p1,p2,p3,t){
  const t2=t*t,t3=t2*t;
  return new THREE.Vector3(
    .5*((2*p1.x)+(-p0.x+p2.x)*t+(2*p0.x-5*p1.x+4*p2.x-p3.x)*t2+(-p0.x+3*p1.x-3*p2.x+p3.x)*t3),
    .5*((2*p1.y)+(-p0.y+p2.y)*t+(2*p0.y-5*p1.y+4*p2.y-p3.y)*t2+(-p0.y+3*p1.y-3*p2.y+p3.y)*t3),
    .5*((2*p1.z)+(-p0.z+p2.z)*t+(2*p0.z-5*p1.z+4*p2.z-p3.z)*t2+(-p0.z+3*p1.z-3*p2.z+p3.z)*t3)
  );
}
function applyCamera(t){
  if(!trackVisibility.camera||cameraKeys.length<1)return;
  const keys=[...cameraKeys].sort((a,b)=>a.t-b.t);
  if(keys.length===1){camera.position.fromArray(keys[0].position);controls.target.fromArray(keys[0].target);return;}
  let segment=0;
  while(segment<keys.length-2&&keys[segment+1].t<t)segment++;
  const a=keys[segment],b=keys[segment+1];
  const f=b.t===a.t?0:THREE.MathUtils.clamp((t-a.t)/(b.t-a.t),0,1);
  const p0=keys[Math.max(0,segment-1)],p3=keys[Math.min(keys.length-1,segment+2)];
  const position=catmullRomVector(new THREE.Vector3(...p0.position),new THREE.Vector3(...a.position),new THREE.Vector3(...b.position),new THREE.Vector3(...p3.position),f);
  const target=catmullRomVector(new THREE.Vector3(...p0.target),new THREE.Vector3(...a.target),new THREE.Vector3(...b.target),new THREE.Vector3(...p3.target),f);
  camera.position.copy(position);controls.target.copy(target);
}
function makeEntityModel(typeName){
  const type=String(typeName||'').toLowerCase();
  const group=new THREE.Group();
  const humanoid=/player|zombie|skeleton|villager|witch|pillager|piglin|husk|drowned|stray|enderman/.test(type);
  const animal=/cow|pig|sheep|wolf|cat|fox|horse|llama|goat|rabbit|chicken/.test(type);
  const color=type.includes('skeleton')||type.includes('stray')?0xd7d9d5:
    type.includes('zombie')||type.includes('drowned')||type.includes('husk')?0x668d64:
    type.includes('creeper')?0x4d9b4c:type.includes('spider')?0x29232b:
    type.includes('enderman')?0x25202f:type.includes('slime')?0x76c85b:
    type.includes('ghast')?0xe8e4e1:animal?0x9a7958:0xb18a68;
  const mat=new THREE.MeshStandardMaterial({color,roughness:.88});
  const dark=new THREE.MeshStandardMaterial({color:0x303342,roughness:.95});
  const accent=new THREE.MeshStandardMaterial({color:type.includes('spider')?0x9b263e:0x202638,roughness:.8});
  const part=(name,geometry,x,y,z,material=mat)=>{const pivot=new THREE.Group();pivot.name=name;pivot.position.set(x,y,z);const mesh=new THREE.Mesh(geometry,material);pivot.add(mesh);group.add(pivot);return pivot;};
  if(type.includes('creeper')){
    part('body',new THREE.BoxGeometry(.55,1.05,.55),0,.95,0);
    part('head',new THREE.BoxGeometry(.58,.58,.58),0,1.68,0);
    part('face',new THREE.BoxGeometry(.28,.16,.035),0,1.62,-.305,accent);
    const legs=[];for(const x of [-.19,.19])for(const z of [-.19,.19])legs.push(part('leg',new THREE.BoxGeometry(.23,.42,.23),x,.22,z));
    group.userData.limbs=legs;
  }else if(type.includes('spider')){
    part('abdomen',new THREE.SphereGeometry(.42,10,8),0,.72,.22);
    part('thorax',new THREE.SphereGeometry(.3,10,8),0,.72,-.25);
    part('head',new THREE.SphereGeometry(.22,10,8),0,.82,-.55);
    const legs=[];for(const side of [-1,1])for(let i=0;i<4;i++){const leg=part('leg',new THREE.BoxGeometry(.11,.11,.82),side*.25,.62,-.42+i*.28,accent);leg.rotation.z=side*(.55+i*.12);leg.userData.baseZ=leg.rotation.z;legs.push(leg);}
    group.userData.limbs=legs;group.userData.animationKind='spider';
  }else if(type.includes('slime')||type.includes('magma_cube')){
    part('body',new THREE.BoxGeometry(.85,.85,.85),0,.48,0);
    part('inner',new THREE.BoxGeometry(.48,.48,.48),0,.48,-.02,accent);
    part('eyes',new THREE.BoxGeometry(.12,.1,.035),-.2,.62,-.44,dark);
    part('eyes',new THREE.BoxGeometry(.12,.1,.035),.2,.62,-.44,dark);
    part('mouth',new THREE.BoxGeometry(.2,.05,.035),0,.38,-.44,dark);group.userData.animationKind='slime';
  }else if(type.includes('ghast')){
    part('body',new THREE.BoxGeometry(1.15,1.15,1.15),0,1.05,0);
    const tentacles=[];for(let i=0;i<9;i++)tentacles.push(part('tentacle',new THREE.BoxGeometry(.12,.55,.12),((i%3)-1)*.32,.28,(Math.floor(i/3)-1)*.32));
    group.userData.limbs=tentacles;group.userData.animationKind='tentacles';
  }else if(type.includes('bat')){
    part('body',new THREE.BoxGeometry(.28,.42,.24),0,.72,0,dark);
    part('head',new THREE.BoxGeometry(.3,.24,.28),0,.96,-.02,dark);
    part('earL',new THREE.BoxGeometry(.08,.2,.08),-.1,1.15,0,dark);part('earR',new THREE.BoxGeometry(.08,.2,.08),.1,1.15,0,dark);
    const wings=[part('wingL',new THREE.BoxGeometry(.55,.04,.34),-.32,.78,0,dark),part('wingR',new THREE.BoxGeometry(.55,.04,.34),.32,.78,0,dark)];
    wings[0].userData.side=-1;wings[1].userData.side=1;group.userData.wings=wings;group.userData.animationKind='wings';
  }else if(type.includes('bee')){
    part('body',new THREE.BoxGeometry(.62,.48,.72),0,.78,0,new THREE.MeshStandardMaterial({color:0xf0bd35,roughness:.72}));
    for(let i=0;i<2;i++)part('stripe',new THREE.BoxGeometry(.64,.12,.13),0,.8,-.2+i*.34,dark);
    part('head',new THREE.BoxGeometry(.34,.32,.3),0,.88,-.48,dark);
    const wingMat=new THREE.MeshStandardMaterial({color:0xd9f3ff,transparent:true,opacity:.65,side:THREE.DoubleSide});
    const wings=[part('wingL',new THREE.BoxGeometry(.36,.035,.48),-.2,1.08,0,wingMat),part('wingR',new THREE.BoxGeometry(.36,.035,.48),.2,1.08,0,wingMat)];
    wings[0].userData.side=-1;wings[1].userData.side=1;group.userData.wings=wings;group.userData.animationKind='wings';
  }else if(type.includes('warden')){
    part('body',new THREE.BoxGeometry(.95,1.15,.58),0,1.12,0,new THREE.MeshStandardMaterial({color:0x253f48,roughness:.9}));
    part('chest',new THREE.BoxGeometry(.7,.55,.16),0,1.12,-.36,new THREE.MeshStandardMaterial({color:0x48c5a6,emissive:0x123d35}));
    part('head',new THREE.BoxGeometry(.8,.55,.58),0,2.02,0,new THREE.MeshStandardMaterial({color:0x294c55}));
    part('hornL',new THREE.BoxGeometry(.16,.75,.16),-.48,2.48,.04,dark).rotation.z=-.35;
    part('hornR',new THREE.BoxGeometry(.16,.75,.16),.48,2.48,.04,dark).rotation.z=.35;
    const tendrils=[part('tendrilL',new THREE.BoxGeometry(.18,.7,.18),-.56,1.15,-.05,accent),part('tendrilR',new THREE.BoxGeometry(.18,.7,.18),.56,1.15,-.05,accent)];
    group.userData.limbs=tendrils;group.userData.animationKind='warden';
  }else if(type.includes('iron_golem')){
    part('body',new THREE.BoxGeometry(.9,1.05,.55),0,1.35,0,new THREE.MeshStandardMaterial({color:0xb8b5a5}));
    part('head',new THREE.BoxGeometry(.62,.55,.55),0,2.18,0,new THREE.MeshStandardMaterial({color:0xc8c3b4}));
    part('nose',new THREE.BoxGeometry(.13,.3,.18),0,2.08,-.34,new THREE.MeshStandardMaterial({color:0x8d7568}));
    const arms=[part('armL',new THREE.BoxGeometry(.28,1.05,.32),-.68,1.35,0),part('armR',new THREE.BoxGeometry(.28,1.05,.32),.68,1.35,0)];
    const legs=[part('legL',new THREE.BoxGeometry(.3,.72,.34),-.24,.36,0),part('legR',new THREE.BoxGeometry(.3,.72,.34),.24,.36,0)];
    group.userData.limbs=[...arms,...legs];
  }else if(type.includes('guardian')){
    part('body',new THREE.SphereGeometry(.58,8,6),0,.95,0,new THREE.MeshStandardMaterial({color:0x9aa9a0}));
    part('eye',new THREE.SphereGeometry(.14,8,6),0,1.02,-.55,new THREE.MeshStandardMaterial({color:0xf06a36,emissive:0x5b1607}));
    const spikes=[];for(let i=0;i<12;i++){const a=i*Math.PI/6;const spike=part('spike',new THREE.ConeGeometry(.09,.42,4),Math.cos(a)*.48,.95+Math.sin(a)*.38,Math.sin(a)*.48,accent);spike.rotation.z=Math.cos(a)*.9;spike.rotation.x=Math.sin(a)*.9;spikes.push(spike);}
    const tail=[part('tail1',new THREE.BoxGeometry(.18,.18,.42),0,.88,.72),part('tail2',new THREE.BoxGeometry(.14,.14,.38),0,.88,1.08)];
    group.userData.limbs=tail;group.userData.animationKind='guardian';
  }else if(type.includes('blaze')){
    part('core',new THREE.BoxGeometry(.5,.5,.5),0,1,0,new THREE.MeshStandardMaterial({color:0xf0a52b,emissive:0x8a3308}));
    const rods=[];for(let i=0;i<12;i++){const a=i*Math.PI/6;const rod=part('rod',new THREE.BoxGeometry(.12,.52,.12),Math.cos(a)*.55,1+Math.sin(i*1.7)*.55,Math.sin(a)*.55,new THREE.MeshStandardMaterial({color:0xf6d06a,emissive:0x7a3d08}));rod.userData.angle=a;rods.push(rod);}
    group.userData.rods=rods;group.userData.animationKind='blaze';
  }else if(type.includes('ender_dragon')){
    part('body',new THREE.BoxGeometry(.9,.75,1.35),0,1.5,0,new THREE.MeshStandardMaterial({color:0x25202f}));
    part('head',new THREE.BoxGeometry(.58,.55,.68),0,1.68,-1.05,new THREE.MeshStandardMaterial({color:0x30283b}));
    part('jaw',new THREE.BoxGeometry(.48,.16,.5),0,1.38,-1.28,dark);
    const neck=[];for(let i=0;i<3;i++)neck.push(part('neck',new THREE.BoxGeometry(.48,.48,.52),0,1.55,-.65-i*.38,dark));
    const wings=[part('wingL',new THREE.BoxGeometry(1.65,.06,1.2),-.95,1.72,.1,accent),part('wingR',new THREE.BoxGeometry(1.65,.06,1.2),.95,1.72,.1,accent)];
    wings[0].userData.side=-1;wings[1].userData.side=1;group.userData.wings=wings;group.userData.limbs=neck;group.userData.animationKind='dragon';
    const tail=[];for(let i=0;i<4;i++)tail.push(part('tail',new THREE.BoxGeometry(.34,.34,.52),0,1.42,1+i*.42,dark));group.userData.tail=tail;
  }else if(type.includes('phantom')){
    part('body',new THREE.BoxGeometry(.42,.34,.9),0,.82,0,new THREE.MeshStandardMaterial({color:0x687c9a}));
    part('head',new THREE.BoxGeometry(.38,.3,.36),0,.88,-.48,new THREE.MeshStandardMaterial({color:0x758da9}));
    const wings=[part('wingL',new THREE.BoxGeometry(.95,.05,.6),-.58,.88,.05,accent),part('wingR',new THREE.BoxGeometry(.95,.05,.6),.58,.88,.05,accent)];
    wings[0].userData.side=-1;wings[1].userData.side=1;group.userData.wings=wings;group.userData.animationKind='wings';
  }else if(humanoid){
    const scale=type.includes('enderman')?1.45:1;
    const body=part('body',new THREE.BoxGeometry(.48,.72,.28),0,1.05*scale,0);
    const head=part('head',new THREE.BoxGeometry(.42,.42,.42),0,1.64*scale,0);
    const leftArm=part('leftArm',new THREE.BoxGeometry(.2,.62*scale,.22),-.36,1.08*scale,0);
    const rightArm=part('rightArm',new THREE.BoxGeometry(.2,.62*scale,.22),.36,1.08*scale,0);
    const leftLeg=part('leftLeg',new THREE.BoxGeometry(.22,.62*scale,.24),-.13,.38*scale,0);
    const rightLeg=part('rightLeg',new THREE.BoxGeometry(.22,.62*scale,.24),.13,.38*scale,0);
    group.userData.limbs=[leftArm,rightArm,leftLeg,rightLeg];
    if(type.includes('skeleton')){body.children[0].material=dark;leftArm.children[0].material=dark;rightArm.children[0].material=dark;leftLeg.children[0].material=dark;rightLeg.children[0].material=dark;}
    if(type.includes('villager'))part('nose',new THREE.BoxGeometry(.1,.16,.16),0,1.61,-.28,mat);
    if(type.includes('enderman')){head.children[0].scale.set(1.05,1.15,1.05);group.userData.animationKind='enderman';}
  }else if(animal){
    const horseLike=/horse|llama|goat/.test(type);
    part('body',new THREE.BoxGeometry(horseLike?.55:.72,horseLike?.65:.55,horseLike?1.2:1.05),0,.72,0);
    part('head',new THREE.BoxGeometry(horseLike?.38:.48,horseLike?.58:.48,horseLike?.42:.48),0,1.12,-.62);
    if(type.includes('sheep'))part('wool',new THREE.BoxGeometry(.86,.68,1.16),0,.8,0,new THREE.MeshStandardMaterial({color:0xe5e2da,roughness:1}));
    if(type.includes('chicken'))part('beak',new THREE.BoxGeometry(.18,.12,.2),0,1.08,-.91,new THREE.MeshStandardMaterial({color:0xe6ad37}));
    const legs=[];for(const x of [-.23,.23])for(const z of [-.34,.34])legs.push(part('leg',new THREE.BoxGeometry(.17,.48,.17),x,.24,z));
    group.userData.limbs=legs;
  }else{
    part('body',new THREE.BoxGeometry(.7,.8,.55),0,.7,0);part('head',new THREE.BoxGeometry(.55,.55,.55),0,1.35,0);
  }
  group.userData.modelType=type;return group;
}
function applyEntityEquipment(mesh,equipment){
  const source=equipment&&typeof equipment==='object'?equipment:{};
  const signature=JSON.stringify(source);
  if(mesh.userData.equipmentSignature===signature)return;
  for(const node of mesh.userData.equipmentNodes||[]){mesh.remove(node);node.geometry?.dispose();node.material?.dispose();}
  mesh.userData.equipmentNodes=[];
  const add=(slot,geometry,position,materialName)=>{
    const node=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:materialColor(materialName),metalness:/iron|gold|diamond|netherite/.test(materialName.toLowerCase())?.35:0,roughness:.72}));
    node.position.set(...position);node.userData.slot=slot;mesh.add(node);mesh.userData.equipmentNodes.push(node);
  };
  for(const [slot,item] of Object.entries(source)){
    const material=String(item?.material||'');
    if(slot==='HEAD')add(slot,new THREE.BoxGeometry(.62,.22,.62),[0,mesh.userData.playerModel?1.02:1.98,0],material);
    else if(slot==='CHEST')add(slot,new THREE.BoxGeometry(.68,.72,.5),[0,mesh.userData.playerModel?.55:1.15,0],material);
    else if(slot==='LEGS')add(slot,new THREE.BoxGeometry(.55,.58,.44),[0,mesh.userData.playerModel?.16:.55,0],material);
    else if(slot==='FEET'){const footY=mesh.userData.playerModel?.02:.08;add(slot,new THREE.BoxGeometry(.3,.18,.42),[-.18,footY,-.04],material);add(slot,new THREE.BoxGeometry(.3,.18,.42),[.18,footY,-.04],material);}
    else if(slot==='HAND'||slot==='OFF_HAND'){
      const x=slot==='HAND'?.48:-.48;
      add(slot,new THREE.BoxGeometry(.14,.55,.14),[x,.88,-.12],material);
      if(/sword|axe|pickaxe|shovel|hoe|trident/.test(material.toLowerCase()))add(slot,new THREE.BoxGeometry(.12,.32,.12),[x,.52,-.12],material);
    }
  }
  mesh.userData.equipmentSignature=signature;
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
      mesh=makeEntityModel(d.type);mesh.visible=trackVisibility.entities;
      scene.add(mesh);entityMeshes.set(id,mesh);
    }
    applyEntityEquipment(mesh,d.equipment);
    mesh.position.set(x,y,z);
    mesh.rotation.y=-yaw*Math.PI/180;
    const limbs=mesh.userData.limbs||[];
    const speed=Math.hypot(Number(d.vx)||0,Number(d.vz)||0);
    const swing=Math.min(.75,speed*3.5)*Math.sin(t/90);
    limbs.forEach((limb,index)=>{
      if(mesh.userData.animationKind==='spider')limb.rotation.z=(limb.userData.baseZ||0)+swing*(index%2===0?1:-1)*.45;
      else if(mesh.userData.animationKind==='tentacles')limb.rotation.x=Math.sin(t/180+index)*.18;
      else limb.rotation.x=swing*(index%2===0?1:-1);
    });
    if(mesh.userData.animationKind==='slime'){const pulse=1+Math.sin(t/170)*.07;mesh.scale.set(1/pulse,pulse,1/pulse);}
    if(mesh.userData.animationKind==='wings'||mesh.userData.animationKind==='dragon'){
      (mesh.userData.wings||[]).forEach(wing=>{wing.rotation.z=(wing.userData.side||1)*(.15+Math.sin(t/75)*.55);});
    }
    if(mesh.userData.animationKind==='warden')limbs.forEach((limb,index)=>{limb.rotation.z=Math.sin(t/260+index)*.22;});
    if(mesh.userData.animationKind==='guardian')limbs.forEach((limb,index)=>{limb.rotation.y=Math.sin(t/180+index)*.18;});
    if(mesh.userData.animationKind==='blaze'){
      (mesh.userData.rods||[]).forEach(rod=>{const a=rod.userData.angle+t/850;rod.position.x=Math.cos(a)*.55;rod.position.z=Math.sin(a)*.55;rod.position.y=1+Math.sin(t/220+a)*.55;});
    }
    if(mesh.userData.animationKind==='dragon')(mesh.userData.tail||[]).forEach((part,index)=>{part.rotation.y=Math.sin(t/230-index*.45)*.18;});
  }
}
const trackSettings={player:{offset:0,start:0,end:Infinity},blocks:{offset:0,start:0,end:Infinity},entities:{offset:0,start:0,end:Infinity},camera:{offset:0,start:0,end:Infinity}};
function trackClock(name,masterTime){
  const settings=trackSettings[name]||{offset:0,start:0,end:Infinity};
  const local=masterTime-(Number(settings.offset)||0);
  return {time:local,active:local>=Math.max(0,Number(settings.start)||0)&&local<=Number(settings.end||Infinity)};
}
function renderAt(t){
  const playerClock=trackClock('player',t),blockClock=trackClock('blocks',t);
  const entityClock=trackClock('entities',t),cameraClock=trackClock('camera',t);
  player.visible=trackVisibility.player&&playerClock.active&&playerClock.time>=0;
  for(const mesh of blockMeshes.values())mesh.visible=trackVisibility.blocks&&blockClock.active;
  for(const mesh of entityMeshes.values())mesh.visible=trackVisibility.entities&&entityClock.active;
  const p=playerClock.active?interpolate(playerClock.time):null;
  if(p){applyEntityEquipment(player,p.equipment);player.position.set(p.x,p.y+(p.sneaking ? 0.62 : 0.75),p.z);player.rotation.y=-(p.yaw||0)*Math.PI/180;player.rotation.x=p.swimming?-.75:p.gliding?-.35:0;player.scale.y=p.sneaking ? 0.82 : 1;playerHead.rotation.x=-(p.pitch||0)*Math.PI/180;}
  rebuildBlocks(blockClock.active?blockClock.time:-1);
  rebuildTileEntities(blockClock.active?blockClock.time:-1);
  if(entityClock.active)renderEntities(entityClock.time);else renderEntities(-1);
  if(cameraClock.active&&trackVisibility.camera)applyCamera(cameraClock.time);
  renderer.render(scene,camera);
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
  samples=events.filter(e=>(e.type==='player_sample'||e.type==='client_player_sample')&&e.data&&Number.isFinite(e.data.x)).sort((a,b)=>a.t-b.t);
  blockEvents=events.filter(e=>e.type==='block_place'||e.type==='block_break'||e.type==='world_snapshot_block').sort((a,b)=>a.t-b.t);
  entitySamples=events.filter(e=>(e.type==='entity_spawn'||e.type==='entity_sample'||e.type==='entity_remove')&&e.data&&e.data.uuid).sort((a,b)=>a.t-b.t);
  blockEntityEvents=events.filter(e=>e.type==='block_entity_snapshot'&&e.data).sort((a,b)=>a.t-b.t);
  trimStart=0;trimEnd=duration;current=0;playing=false;cameraKeys=[];for(const setting of Object.values(trackSettings)){setting.offset=0;setting.start=0;setting.end=duration;}clearBlocks();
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
    window.dispatchEvent(new CustomEvent('replaystudio:loaded',{detail:{file,name:file.name}}));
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
window.ReplayStudioBridge={
  loadReplayFile(file){return importFile(file);},
  setTrackVisible(name,visible){if(!(name in trackVisibility))return;trackVisibility[name]=Boolean(visible);renderAt(current);},
  getEventLanes(){return (replay?.events||[]).filter(event=>event&&typeof event.type==='string'&&Number.isFinite(Number(event.t))).map(event=>({type:event.type,t:Number(event.t),data:event.data||{}}));},
  seek(time){current=Math.max(0,Math.min(duration,Number(time)||0));playing=false;ui.play.textContent='▶ Play';renderAt(current);updateTime();},
  addCameraKeyframe(){if(!replay)return null;cameraKeys.push({t:current,position:camera.position.toArray(),target:controls.target.toArray()});cameraKeys.sort((a,b)=>a.t-b.t);return cameraKeys.length-1;},
  getCameraKeyframes(){return cameraKeys.map((key,index)=>({index,t:key.t}));},
  seekCameraKeyframe(index){const key=cameraKeys[index];if(!key)return;current=key.t;renderAt(current);updateTime();},
  setCameraKeyframeTime(index,time){const key=cameraKeys[index];if(!key)return false;key.t=Math.max(0,Math.min(duration,Number(time)||0));cameraKeys.sort((a,b)=>a.t-b.t);renderAt(current);return true;},
  removeCameraKeyframe(index){if(index<0||index>=cameraKeys.length)return;cameraKeys.splice(index,1);renderAt(current);},
  setTrackTiming(name,offset,start,end){
    if(!(name in trackSettings))return false;
    const s=trackSettings[name];s.offset=Math.max(-duration,Math.min(duration,Number(offset)||0));
    s.start=Math.max(0,Math.min(duration,Number(start)||0));s.end=Math.max(s.start,Math.min(duration,Number(end)||duration));
    renderAt(current);return true;
  },
  getTrackSettings(){return Object.fromEntries(Object.entries(trackSettings).map(([name,s])=>[name,{...s}]));},
  exportProject(){return JSON.stringify({format:'ReplayStudioProject',version:1,replayId:replay?.manifest?.replay_id||null,trackSettings,cameraKeys,trimStart,trimEnd},null,2);},
  importProject(project){
    if(!project||project.format!=='ReplayStudioProject'||Number(project.version)!==1)return false;
    for(const name of Object.keys(trackSettings)){const s=project.trackSettings?.[name];if(s){trackSettings[name].offset=Number(s.offset)||0;trackSettings[name].start=Math.max(0,Number(s.start)||0);trackSettings[name].end=Math.min(duration,Math.max(trackSettings[name].start,Number(s.end)||duration));}}
    if(Array.isArray(project.cameraKeys))cameraKeys=project.cameraKeys.filter(k=>Number.isFinite(k.t)&&Array.isArray(k.position)&&Array.isArray(k.target));
    trimStart=Math.max(0,Math.min(duration,Number(project.trimStart)||0));trimEnd=Math.max(trimStart,Math.min(duration,Number(project.trimEnd)||duration));
    ui.trimIn.value=Math.round(trimStart/Math.max(1,duration)*1000);ui.trimOut.value=Math.round(trimEnd/Math.max(1,duration)*1000);
    renderAt(current);updateTime();return true;
  },
  getReplayInfo(){return replay?{id:replay.manifest.replay_id||replay.manifest.owner_name||'Replay',duration}:null;}
};
initScene();
