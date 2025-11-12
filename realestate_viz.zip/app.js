/* Site Sketch Pro — Renovation + Pro Baseline + Collaboration/Governance (Three r128, CDN) */

/* -------------------- DOM helpers / status -------------------- */
const $ = (id) => document.getElementById(id);
const get = (id) => document.getElementById(id);
const getVal = (id, fallback = null) => (get(id) ? get(id).value : fallback);
const getNum = (id, fallback) => {
  const v = getVal(id, null);
  const n = v === null ? NaN : +v;
  return Number.isFinite(n) ? n : fallback;
};
const statusEl = (() => document.getElementById("status"))();
const setStatus = (t) => { if(!statusEl) return; statusEl.textContent = t; setTimeout(()=>{ if(statusEl && statusEl.textContent===t) statusEl.textContent=""; }, 2600); };
let READ_ONLY = false;

/* -------------------- Three setup -------------------- */
const canvas = $("c");
const renderer = new THREE.WebGLRenderer({ canvas, antialias:true, preserveDrawingBuffer:true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio||1));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.localClippingEnabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0f22);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth/window.innerHeight, 0.01, 2000);
camera.position.set(9,6,9);
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0,0,0);

/* -------------------- Sun / lights -------------------- */
const sun = new THREE.DirectionalLight(0xffffff, 1.0);
sun.position.set(10,20,-6);
sun.castShadow = false;
sun.shadow.mapSize.set(2048,2048);
scene.add(sun);
scene.add(new THREE.AmbientLight(0x88aaff, 0.35));
function updateSun(az, el){
  const rAz = THREE.Math.degToRad(+az), rEl = THREE.Math.degToRad(+el), r=80;
  sun.position.set(r*Math.cos(rEl)*Math.cos(rAz), r*Math.sin(rEl), r*Math.cos(rEl)*Math.sin(rAz));
  sun.lookAt(0,0,0);
}

/* -------------------- Grid / Ground -------------------- */
let grid, ground;
function buildGrid(size=30, cell=0.5){
  if(grid) scene.remove(grid);
  if(ground) scene.remove(ground);
  grid = new THREE.GridHelper(size, Math.max(2, Math.round(size/cell)), 0x3b437a, 0x1b235a);
  grid.position.y = 0.001; scene.add(grid);
  const g = new THREE.PlaneGeometry(size, size);
  const m = new THREE.MeshPhongMaterial({color:0x0f1433, side:THREE.DoubleSide});
  ground = new THREE.Mesh(g, m);
  ground.rotation.x = -Math.PI/2; ground.receiveShadow = true; ground.userData.kind="ground";
  scene.add(ground);
}
buildGrid(30, 0.5);

/* -------------------- Ray / picking -------------------- */
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
function pointerToNDC(ev){
  const r = renderer.domElement.getBoundingClientRect();
  mouse.x = ((ev.clientX - r.left)/r.width)*2 - 1;
  mouse.y = -((ev.clientY - r.top)/r.height)*2 + 1;
}
function intersect(objs){ ray.setFromCamera(mouse, camera); return ray.intersectObjects(objs, true); }
function hitGround(ev){
  pointerToNDC(ev);
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects([ground], false)[0];
  return hit ? hit.point : null;
}

// Plane fallback when ground miss (y=0 plane)
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); // y = 0
const _groundRay = new THREE.Ray();
function hitGroundOrPlane(ev) {
  const p = hitGround(ev);
  if (p) return p;
  pointerToNDC(ev);
  ray.setFromCamera(mouse, camera);
  _groundRay.origin.copy(ray.ray.origin);
  _groundRay.direction.copy(ray.ray.direction);
  const out = new THREE.Vector3();
  return _groundRay.intersectPlane(_groundPlane, out) ? out : null;
}


/* -------------------- Global state -------------------- */
let selected = null;
let isDragging = false;
let drawWallArmed = false;
let wallStartPoint = null;
let addingKind = null; // "room" | "door" | "window"
const entities = new Map(); // id -> mesh/group
let nextId = 1;

/* -------------------- Layers / Views -------------------- */
let layerOrder = ["Shell","Structure","MEP","Furniture","Annotation","Imports"];
const layerState = {
  Shell:{visible:true, locked:false},
  Structure:{visible:true, locked:false},
  MEP:{visible:true, locked:false},
  Furniture:{visible:true, locked:false},
  Annotation:{visible:true, locked:false},
  Imports:{visible:true, locked:false}
};
const savedViews = []; // kept for future use

/* -------------------- Underlay -------------------- */
let underlay = null;
let underlayScaleMode = false;
let underlayScaleA = null, underlayScaleB = null;

/* -------------------- Overlay (SVG) -------------------- */
const overlaySVG = $("overlay2d");
if (overlaySVG) overlaySVG.style.pointerEvents = "none"; 
let dims = []; // [{a:Vec3,b:Vec3}]
let showAreas = false;
let comments = []; // [{p:Vec3,text,visible:true}]
let commentsVisible = true;
function clearSVG(){ if(overlaySVG) overlaySVG.innerHTML=""; }

/* -------------------- Materials -------------------- */
function colorMat(hex){ return new THREE.MeshStandardMaterial({color:new THREE.Color(hex), roughness:.8, metalness:.02}); }
function glassMat(){
  const m = new THREE.MeshPhysicalMaterial({
    color:0x88c7ff, roughness:0.05, metalness:0,
    transparent:true, opacity:0.35, transmission:0.0,
    thickness:0.01, clearcoat:1.0, clearcoatRoughness:0.05, side:THREE.DoubleSide
  }); m.depthWrite=false; return m;
}
function metalMat(){ return new THREE.MeshStandardMaterial({color:0xb0b7c3, roughness:.35, metalness:.85}); }
function makeFloorTexture(style="plain"){
  const c=document.createElement("canvas"); c.width=c.height=256;
  const ctx=c.getContext("2d"); ctx.fillStyle="#1d2347"; ctx.fillRect(0,0,256,256);
  if(style==="wood"){ ctx.fillStyle="#6d543e"; for(let y=0;y<256;y+=16) ctx.fillRect(0,y,256,8);
    ctx.strokeStyle="#513e2d"; for(let y=0;y<256;y+=16){ ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(256,y); ctx.stroke(); } }
  else if(style==="tile"){ ctx.fillStyle="#21305a"; ctx.fillRect(0,0,256,256);
    ctx.strokeStyle="#11192e"; ctx.lineWidth=2;
    for(let y=0;y<=256;y+=24){ ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(256,y); ctx.stroke(); }
    for(let x=0;x<=256;x+=24){ ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,256); ctx.stroke(); } }
  else if(style==="checker"){ for(let y=0;y<8;y++) for(let x=0;x<8;x++){
    ctx.fillStyle=(x+y)%2?"#2a366c":"#101737"; ctx.fillRect(x*32,y*32,32,32);
  }}
  const tex=new THREE.CanvasTexture(c); tex.wrapS=tex.wrapT=THREE.RepeatWrapping; tex.repeat.set(4,4);
  const m=new THREE.MeshStandardMaterial({map:tex, roughness:.8, metalness:.05}); m.map.image._style=style; return m;
}

/* -------------------- Builders -------------------- */
function addEntity(obj, kind, data={}, layer="Shell"){
  const id = nextId++; obj.userData = Object.assign({id,kind,layer}, obj.userData||{}, data);
  entities.set(id, obj); scene.add(obj); applyLayerVisibility(obj); return obj;
}
function makeRoomShell(w=4,d=3,h=2.4,t=0.12){
  const g = new THREE.Group(); g.userData.kind="room"; g.userData.layer="Shell";
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w,d), makeFloorTexture("plain"));
  floor.rotation.x=-Math.PI/2; floor.receiveShadow=true; floor.userData.sub="floor"; floor.userData.layer="Shell"; g.add(floor);
  const wallMat=colorMat("#d9e1f2"); const HH=h;
  const m1=new THREE.Mesh(new THREE.BoxGeometry(w,HH,t), wallMat); m1.position.set(0,HH/2,d/2); m1.userData.sub="wall"; m1.userData.layer="Shell";
  const m2=new THREE.Mesh(new THREE.BoxGeometry(w,HH,t), wallMat); m2.position.set(0,HH/2,-d/2); m2.userData.sub="wall"; m2.userData.layer="Shell";
  const m3=new THREE.Mesh(new THREE.BoxGeometry(t,HH,d), wallMat); m3.position.set(w/2,HH/2,0); m3.userData.sub="wall"; m3.userData.layer="Shell";
  const m4=new THREE.Mesh(new THREE.BoxGeometry(t,HH,d), wallMat); m4.position.set(-w/2,HH/2,0); m4.userData.sub="wall"; m4.userData.layer="Shell";
  [m1,m2,m3,m4].forEach(m=>{ m.castShadow=true; g.add(m); });
  g.userData.dim={w,d,h,t}; return g;
}
function makeWall(p1,p2,t=0.12,h=2.4){
  const len=p1.distanceTo(p2); const geo=new THREE.BoxGeometry(len,h,t);
  const m=new THREE.Mesh(geo, colorMat("#e5e9f4"));
  m.position.copy(p1.clone().add(p2).multiplyScalar(0.5));
  const dir=new THREE.Vector3().subVectors(p2,p1); m.rotation.y = -Math.atan2(dir.z, dir.x);
  m.castShadow=true; m.userData.kind="wall"; m.userData.dim={w:len,d:t,h:h}; m.userData.layer="Shell"; return m;
}
function makeDoor(w=0.8,h=2.0,d=0.04){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d), colorMat("#c7cbd6")); m.castShadow=true; m.userData.kind="door"; m.userData.dim={w,d,h}; m.userData.layer="Structure"; return m; }
function makeWindow(w=1.2,h=1.0,d=0.06){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d), glassMat()); m.userData.kind="window"; m.userData.dim={w,d,h}; m.userData.layer="Structure"; return m; }
function makeCommentPin(){ const g=new THREE.Group(); const s=new THREE.Mesh(new THREE.SphereGeometry(0.05,12,12), new THREE.MeshBasicMaterial({color:0xffcc66})); g.add(s); g.userData.kind="comment"; g.userData.layer="Annotation"; return g; }

/* -------------------- Layers UI -------------------- */
function applyLayerVisibility(obj){
  const layer=obj.userData?.layer||"Shell";
  const st=layerState[layer]||{visible:true, locked:false};
  obj.visible=st.visible;
  obj.traverse?.(n=>{ if(n.isMesh) n.visible=st.visible; });
}
function rebuildLayerUI(){
  const cont = document.getElementById("layerList");
  const sel  = document.getElementById("selLayer");
  if(!cont || !sel) return;
  cont.innerHTML=""; sel.innerHTML="";
  layerOrder.forEach(L=>{
    const st=layerState[L];
    const row=document.createElement("div");
    row.style.display="flex"; row.style.gap="8px"; row.style.alignItems="center"; row.style.margin="3px 0";
    const vis=document.createElement("input"); vis.type="checkbox"; vis.checked=st.visible;
    vis.onchange=()=>{ st.visible=vis.checked; entities.forEach(o=>{ if((o.userData?.layer||"Shell")===L) applyLayerVisibility(o); }); };
    const lock=document.createElement("input"); lock.type="checkbox"; lock.checked=st.locked;
    lock.onchange=()=>{ st.locked=lock.checked; };
    const lbl=document.createElement("span"); lbl.textContent=L; lbl.style.flex="1";
    row.appendChild(vis); row.appendChild(lock); row.appendChild(lbl); cont.appendChild(row);
    const opt=document.createElement("option"); opt.value=L; opt.textContent=L; sel.appendChild(opt);
  });
}

/* -------------------- Wall collection & snapping -------------------- */
// Collect **mesh** walls from all entities (including room child walls and carved segments)
function collectWalls(){
  const walls=[];
  for(const root of entities.values()){
    root.traverse?.(n=>{
      if(n.isMesh && (n.userData?.kind==="wall" || n.userData?.sub==="wall")){
        walls.push(n);
      }
    });
  }
  return walls;
}
function snapToNearestWall(obj, maxDist=0.6){
  const walls=collectWalls(); if(!walls.length) return false;
  let best=null, bestDist=Infinity, bestInfo=null;
  const objWorldPos=new THREE.Vector3(); obj.getWorldPosition(objWorldPos);
  for(const wall of walls){
    wall.updateMatrixWorld(true);
    const wallPos=new THREE.Vector3().setFromMatrixPosition(wall.matrixWorld);
    const wallQuat=new THREE.Quaternion().setFromRotationMatrix(wall.matrixWorld);
    const along=new THREE.Vector3(1,0,0).applyQuaternion(wallQuat).normalize();
    const normal=new THREE.Vector3(0,0,1).applyQuaternion(wallQuat).normalize();
    const g=wall.geometry?.parameters||{};
    const wallLen = wall.userData?.dim?.w ?? g.width ?? 2;
    const wallTh  = wall.userData?.dim?.d ?? g.depth ?? 0.12;
    const delta=objWorldPos.clone().sub(wallPos);
    const distNormal=Math.abs(delta.dot(normal));
    const s=delta.dot(along); const halfLen=wallLen*0.5;
    const clampedS=THREE.Math.clamp(s, -halfLen+0.05, halfLen-0.05);
    const dist = Math.hypot(distNormal, (s - clampedS));
    if(dist<bestDist && dist<=maxDist){ bestDist=dist; best=wall; bestInfo={wallPos,wallQuat,along,normal,clampedS,faceOffset:wallTh*0.5}; }
  }
  if(!best) return false;
  const objDepth = (obj.userData?.dim?.d) || (obj.geometry?.parameters?.depth) || 0.06;
  const pushOut = bestInfo.faceOffset + objDepth*0.5 + 0.001;
  const side = Math.sign(bestInfo.normal.dot(objWorldPos.clone().sub(bestInfo.wallPos)))||1;
  const snapped = bestInfo.wallPos.clone().add(bestInfo.along.clone().multiplyScalar(bestInfo.clampedS)).add(bestInfo.normal.clone().multiplyScalar(side*pushOut));
  obj.position.set(snapped.x, obj.position.y, snapped.z);
  const e = new THREE.Euler().setFromQuaternion(bestInfo.wallQuat,'YXZ'); obj.rotation.y = e.y;
  if (obj.userData.kind === "door")  obj.position.y = (obj.userData.dim?.h || 2.0)/2;
  if (obj.userData.kind === "window") obj.position.y = 1.2;
  if (obj.__edge) { obj.__edge.position.copy(obj.position); obj.__edge.rotation.copy(obj.rotation); }
  return true;
}

/* ---------- Wall math + opening carving ---------- */
// Extract world-space basis for a wall mesh (works for wall boxes)
function _wallInfo(wall) {
  wall.updateMatrixWorld(true);
  const center = new THREE.Vector3().setFromMatrixPosition(wall.matrixWorld);
  const quat   = new THREE.Quaternion().setFromRotationMatrix(wall.matrixWorld);
  // Along = local +X, Normal = local +Z, Up = +Y (BoxGeometry default orientation)
  const along  = new THREE.Vector3(1,0,0).applyQuaternion(quat).normalize();
  const normal = new THREE.Vector3(0,0,1).applyQuaternion(quat).normalize();
  const up     = new THREE.Vector3(0,1,0).applyQuaternion(quat).normalize();
  const dim = wall.userData?.dim || {};
  const length = dim.w ?? wall.geometry?.parameters?.width ?? 2;
  const thick  = dim.d ?? wall.geometry?.parameters?.depth ?? 0.12;
  const height = dim.h ?? wall.geometry?.parameters?.height ?? 2.4;
  return {center, quat, along, normal, up, length, thick, height, wall};
}
// Project a world point to wall coordinates
function _projectToWall(wi, worldPoint) {
  const v = worldPoint.clone().sub(wi.center);
  const s = v.dot(wi.along);   // along-length
  const n = v.dot(wi.normal);  // normal
  const y = v.dot(wi.up);      // vertical
  return { s, n, y };
}
// Find best wall near a point
function findNearbyWall(point, maxFaceDist = 0.5) {
  const walls = collectWalls();
  let best = null, bestDist = Infinity, bestWi = null, bestProj = null;
  for (const w of walls) {
    const wi = _wallInfo(w);
    const proj = _projectToWall(wi, point);
    const faceDist = Math.abs(proj.n) - wi.thick * 0.5;
    const okFace = faceDist <= maxFaceDist;
    const okHeight = proj.y >= 0 && proj.y <= wi.height;
    if (!okFace || !okHeight) continue;
    const alongClamped = THREE.Math.clamp(proj.s, -wi.length/2, wi.length/2);
    const edgePenalty = Math.abs(proj.s - alongClamped);
    const score = Math.max(0, faceDist) + edgePenalty;
    if (score < bestDist) { best = w; bestDist = score; bestWi = wi; bestProj = proj; }
  }
  if (!best) return null;
  return { wall: best, wi: bestWi, proj: bestProj };
}
// Carve a rectangular opening in a wall by replacing it with segments
function carveWallOpening(wi, centerS, openW, openH, baseY) {
  const { wall } = wi;
  const margin = 0.03;
  const halfLen = wi.length / 2;
  const halfOpen = openW / 2;

  const leftEdge = -halfLen, rightEdge = halfLen;
  const leftSplit = centerS - halfOpen;
  const rightSplit = centerS + halfOpen;
  if (leftSplit <= leftEdge + margin || rightSplit >= rightEdge - margin) {
    return { ok:false, reason:"Opening too close to wall edge" };
  }
  const head = baseY + openH;
  if (baseY < 0 || head > wi.height) {
    return { ok:false, reason:"Opening exceeds wall height" };
  }

  const grp = new THREE.Group();
  grp.userData = { ...wall.userData, openings: [...(wall.userData.openings||[]), {centerS, openW, openH, baseY}] };

  const makeSeg = (len, h, d, alongCenter, yCenter) => {
    const geo = new THREE.BoxGeometry(len, h, d);
    const mesh = new THREE.Mesh(geo, wall.material.clone());
    mesh.castShadow = true; mesh.receiveShadow = true;
    const pos = wi.center.clone()
      .add(wi.along.clone().multiplyScalar(alongCenter))
      .add(wi.up.clone().multiplyScalar(yCenter));
    mesh.position.copy(pos);
    mesh.setRotationFromQuaternion(wi.quat);
    mesh.userData = { kind:"wall", dim:{ w:len, h:h, d:d }, layer: wall.userData?.layer || "Shell" };
    return mesh;
  };

  // Left segment
  const leftLen = (centerS - halfOpen) - leftEdge;
  const leftCenter = leftEdge + leftLen/2;
  const leftSeg = makeSeg(leftLen, wi.height, wi.thick, leftCenter, wi.height/2);
  grp.add(leftSeg);

  // Right segment
  const rightLen = rightEdge - (centerS + halfOpen);
  const rightCenter = (centerS + halfOpen) + rightLen/2;
  const rightSeg = makeSeg(rightLen, wi.height, wi.thick, rightCenter, wi.height/2);
  grp.add(rightSeg);

  // Head over opening
  const headH = Math.max(0.02, wi.height - (baseY + openH));
  if (headH > 0.001) {
    const headCenterY = baseY + openH + headH/2;
    const headSeg = makeSeg(openW, headH, wi.thick, centerS, headCenterY);
    grp.add(headSeg);
  }

  // Sill (for windows)
  if (baseY > 0.001) {
    const sillH = Math.max(0.02, baseY);
    const sillCenterY = sillH / 2;
    const sillSeg = makeSeg(openW, sillH, wi.thick, centerS, sillCenterY);
    grp.add(sillSeg);
  }

  // Swap in scene
  const id = wall.userData?.id;
  wall.parent?.remove(wall);         // remove child from its parent (room or scene)
  if (id) entities.delete(id);       // drop old entity id if it had one
  addEntity(grp, "wall", { dim:{ w:wi.length, h:wi.height, d:wi.thick } }, wall.userData?.layer || "Shell");

  return { ok:true, group: grp };
}

/* -------------------- Overlay helpers -------------------- */
function worldToScreen(v){
  const vec=v.clone().project(camera);
  const panelW=420;
  const x = (vec.x*0.5+0.5)*renderer.domElement.clientWidth + panelW;
  const y = (-vec.y*0.5+0.5)*renderer.domElement.clientHeight;
  return {x,y};
}
function addDim(a,b){ dims.push({a:a.clone(), b:b.clone()}); }
function redrawOverlay(){
  if(!overlaySVG) return;
  clearSVG();
  overlaySVG.setAttribute("width", window.innerWidth-420);
  overlaySVG.setAttribute("height", window.innerHeight);
  // dims
  dims.forEach(d=>{
    const A=worldToScreen(d.a), B=worldToScreen(d.b);
    const line=document.createElementNS("http://www.w3.org/2000/svg","line");
    line.setAttribute("x1",A.x-420); line.setAttribute("y1",A.y);
    line.setAttribute("x2",B.x-420); line.setAttribute("y2",B.y);
    line.setAttribute("stroke","#cfe0ff"); line.setAttribute("stroke-width","2");
    overlaySVG.appendChild(line);
    const dist = d.a.distanceTo(d.b).toFixed(2)+" m";
    const midx=(A.x+B.x)/2-420, midy=(A.y+B.y)/2;
    const txt=document.createElementNS("http://www.w3.org/2000/svg","text");
    txt.setAttribute("x",midx); txt.setAttribute("y",midy-6); txt.setAttribute("fill","#fff"); txt.setAttribute("font-size","12");
    txt.textContent=dist; overlaySVG.appendChild(txt);
  });
  // areas
  if(showAreas){
    for(const obj of entities.values()){
      if(obj.userData?.kind==="room"){
        const dim=obj.userData.dim||{w:1,d:1}; const area=(dim.w*dim.d).toFixed(2)+" m²";
        const p = obj.localToWorld(new THREE.Vector3(0,0.05,0));
        const s = worldToScreen(p);
        const txt=document.createElementNS("http://www.w3.org/2000/svg","text");
        txt.setAttribute("x",s.x-420); txt.setAttribute("y",s.y); txt.setAttribute("fill","#9fe29f"); txt.setAttribute("font-size","12");
        txt.textContent=area; overlaySVG.appendChild(txt);
      }
    }
  }
  // comments
  comments.filter(c=>c.visible!==false).forEach(c=>{
    const s=worldToScreen(c.p);
    const circ=document.createElementNS("http://www.w3.org/2000/svg","circle");
    circ.setAttribute("cx",s.x-420); circ.setAttribute("cy",s.y); circ.setAttribute("r","6"); circ.setAttribute("fill","#ffcc66"); overlaySVG.appendChild(circ);
    const t=document.createElementNS("http://www.w3.org/2000/svg","text");
    t.setAttribute("x",s.x-410); t.setAttribute("y",s.y-8); t.setAttribute("fill","#ffdca0"); t.setAttribute("font-size","12"); t.textContent=c.text||"Comment"; overlaySVG.appendChild(t);
  });
}

/* -------------------- Interop functions -------------------- */
function exportSVG(){
  redrawOverlay();
  const blob = new Blob([overlaySVG.outerHTML], {type:"image/svg+xml"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="plan.svg"; a.click(); URL.revokeObjectURL(a.href);
}
function exportDXF(){
  let dxf="0\nSECTION\n2\nENTITIES\n";
  dims.forEach(d=>{
    const a=d.a, b=d.b;
    dxf += `0\nLINE\n8\nDIM\n10\n${a.x}\n20\n${a.y}\n30\n${a.z}\n11\n${b.x}\n21\n${b.y}\n31\n${b.z}\n`;
  });
  dxf += "0\nENDSEC\n0\nEOF";
  const blob=new Blob([dxf],{type:"application/dxf"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="plan.dxf"; a.click(); URL.revokeObjectURL(a.href);
}
function exportGLTF(){
  const ex=new THREE.GLTFExporter();
  ex.parse(scene,(gltf)=>{
    const data=JSON.stringify(gltf);
    const blob=new Blob([data],{type:"model/gltf+json"});
    const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="scene.gltf"; a.click(); URL.revokeObjectURL(a.href);
    setStatus("Exported glTF");
  },{binary:false, onlyVisible:true});
}
function exportBOM(){
  const COST={ wall_per_m:50, floor_per_m2:30, door_each:150, window_each:180 };
  let rows=[["Kind","Qty","Unit","Cost"]], total=0;
  let wallLen=0; entities.forEach(o=>{ o.traverse?.(n=>{ if(n.isMesh && (n.userData?.kind==="wall")) wallLen += (n.userData.dim?.w||0); }); });
  if(wallLen>0){ const c=wallLen*COST.wall_per_m; total+=c; rows.push(["Walls", wallLen.toFixed(2), "m", c.toFixed(2)]); }
  let floorArea=0; entities.forEach(o=>{ if(o.userData?.kind==="room"){ const d=o.userData.dim||{w:0,d:0}; floorArea+=d.w*d.d; } });
  if(floorArea>0){ const c=floorArea*COST.floor_per_m2; total+=c; rows.push(["Floors", floorArea.toFixed(2), "m2", c.toFixed(2)]); }
  let doors=0, windows=0; entities.forEach(o=>{ o.traverse?.(n=>{ if(n.isMesh && n.userData?.kind==="door") doors++; if(n.isMesh && n.userData?.kind==="window") windows++; }); });
  if(doors>0){ const c=doors*COST.door_each; total+=c; rows.push(["Doors", doors, "each", c.toFixed(2)]); }
  if(windows>0){ const c=windows*COST.window_each; total+=c; rows.push(["Windows", windows, "each", c.toFixed(2)]); }
  rows.push(["Total","","",total.toFixed(2)]);
  const csv = rows.map(r=>r.join(",")).join("\n");
  const blob=new Blob([csv],{type:"text/csv"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="bom_costs.csv"; a.click(); URL.revokeObjectURL(a.href);
}
function shareReadOnly(){
  const payload=btoa(unescape(encodeURIComponent(JSON.stringify(serialize()))));
  const url = location.origin + location.pathname + "?scene="+payload+"&ro=1";
  navigator.clipboard?.writeText(url);
  alert("Shareable link copied to clipboard.");
}

/* -------------------- Assistant -------------------- */
const COLOR_NAMES={ red:"#ff4d4d", blue:"#4d7aff", green:"#43d17a", white:"#ffffff", black:"#111111", grey:"#aaaaaa", gray:"#aaaaaa", yellow:"#ffd166", orange:"#ffa24d", purple:"#b570ff", pink:"#ff8fcf", beige:"#f5f1dc", cream:"#f3f0d0", teal:"#4dc2b3", brown:"#9b6b4d" };
function parseColor(s){ if(!s) return null; s=s.trim().toLowerCase(); if(COLOR_NAMES[s]) return COLOR_NAMES[s]; if(/^#?[0-9a-f]{6}$/.test(s)) return s.startsWith('#')?s:'#'+s; return null; }
function parseNumberWithUnits(s){ if(!s) return null; s=s.replace(',', '.').trim().toLowerCase(); const m=s.match(/^([-+]?\d*\.?\d+)\s*(m|cm|mm|deg|°)?$/); if(!m) return null; let v=parseFloat(m[1]); const u=m[2]||''; if(u==='cm') v/=100; else if(u==='mm') v/=1000; else if(u==='deg'||u==='°') v={deg:true,value:v}; return v; }
async function applyActions(actions){
  for(const a of actions){ try{
    switch(a.type){
      case 'paint': {
        const col=parseColor(a.color); if(!col||!selected||READ_ONLY) break;
        if(selected.userData.kind==="room") selected.children.forEach(ch=>{ if(ch.userData.sub==="wall") ch.material = colorMat(col); });
        else { selected.traverse?.(n=>{ if(n.isMesh) n.material = colorMat(col); }); if(selected.isMesh) selected.material=colorMat(col); }
        setStatus("Painted"); break;
      }
      case 'extrude': {
        if(!selected?.isMesh||READ_ONLY) break;
        const amt = typeof a.by==='number'?a.by:parseNumberWithUnits(a.by); if(!amt||amt.deg) break;
        const dim=selected.userData.dim||{}, w=dim.w||1, h=dim.h||1, d=(dim.d||1)+amt;
        selected.geometry.dispose(); selected.geometry=new THREE.BoxGeometry(w,h,d); selected.userData.dim={w,h,d}; setStatus("Extruded"); break;
      }
      case 'resize': {
        if(!selected?.isMesh||READ_ONLY) break;
        const dim=selected.userData.dim||{};
        const w=a.w!=null?(typeof a.w==='number'?a.w:parseNumberWithUnits(a.w)):(dim.w||1);
        const d=a.d!=null?(typeof a.d==='number'?a.d:parseNumberWithUnits(a.d)):(dim.d||1);
        const h=a.h!=null?(typeof a.h==='number'?a.h:parseNumberWithUnits(a.h)):(dim.h||1);
        if(w?.deg||d?.deg||h?.deg) break;
        selected.geometry.dispose(); selected.geometry=new THREE.BoxGeometry(w,h,d); selected.userData.dim={w,d,h}; selected.position.y=h/2; setStatus("Resized"); break;
      }
      case 'move': {
        if(!selected||READ_ONLY) break;
        const dx=typeof a.dx==='number'?a.dx:parseNumberWithUnits(a.dx)||0;
        const dy=typeof a.dy==='number'?a.dy:parseNumberWithUnits(a.dy)||0;
        const dz=typeof a.dz==='number'?a.dz:parseNumberWithUnits(a.dz)||0;
        if(dx.deg||dy.deg||dz.deg) break;
        selected.position.x += dx||0; selected.position.y += dy||0; selected.position.z += dz||0;
        if(selected.__edge) selected.__edge.position.copy(selected.position);
        setStatus("Moved"); break;
      }
      case 'rotate': {
        if(!selected||READ_ONLY) break;
        let ang=(typeof a.y==='number'?a.y:parseNumberWithUnits(a.y)); if(ang&&ang.deg) ang=THREE.Math.degToRad(ang.value);
        if(!ang) break; selected.rotation.y += ang; if(selected.__edge) selected.__edge.rotation.copy(selected.rotation); setStatus("Rotated"); break;
      }
      case 'add_room': {
        if(READ_ONLY) break;
        const w=typeof a.w==='number'?a.w:parseNumberWithUnits(a.w)||4;
        const d=typeof a.d==='number'?a.d:parseNumberWithUnits(a.d)||3;
        const h=typeof a.h==='number'?a.h:parseNumberWithUnits(a.h)||2.4;
        const t=typeof a.t==='number'?a.t:parseNumberWithUnits(a.t)||0.12;
        const room=makeRoomShell(w,d,h,t); addEntity(room,"room",{dim:{w,d,h,t}},"Shell"); select(room); setStatus("Room added"); break;
      }
      case 'sun': {
        const az=(typeof a.az==='number'?a.az:(parseNumberWithUnits(a.az)?.value)??getNum("sunAz",135));
        const el=(typeof a.el==='number'?a.el:(parseNumberWithUnits(a.el)?.value)??getNum("sunEl",45));
        updateSun(az,el); if($("sunAz")) $("sunAz").value=az; if($("sunEl")) $("sunEl").value=el; setStatus("Sun updated"); break;
      }
    }
  }catch(e){ console.error(e); }}
}
function parseLocalNL(text){
  const t=text.trim().toLowerCase();
  if(t.startsWith("paint")){ const hex=(t.match(/#([0-9a-f]{6})/)||[])[1]; const word=(t.match(/\b(red|blue|green|white|black|grey|gray|yellow|orange|purple|pink|beige|cream|teal|brown)\b/)||[])[1]; const color=hex?('#'+hex):(word||null); return color?[{type:'paint', color}]:[]; }
  let m=t.match(/(extrude|deepen|thicken).*(?:by\s+)?([-+]?\d*\.?\d+\s*(?:m|cm|mm)?)/); if(m) return [{type:'extrude', by:m[2]}];
  m=t.match(/(?:resize|make).*(\d*\.?\d+\s*(?:m|cm|mm))\s*(?:x|by)\s*(\d*\.?\d+\s*(?:m|cm|mm))(?:\s*(?:x|by)\s*(\d*\.?\d+\s*(?:m|cm|mm)))?/); if(m) return [{type:'resize', w:m[1], d:m[2], h:m[3]}];
  m=t.match(/add\s+(?:a\s+)?(\d*\.?\d+)\s*(?:m)?\s*(?:x|by)\s*(\d*\.?\d+)\s*(?:m)?(?:\s*(?:x|by)\s*(\d*\.?\d+)\s*m)?\s*room/); if(m) return [{type:'add_room', w:+m[1], d:+m[2], h:m[3]?+m[3]:2.4}];
  if(t.startsWith("move")){ const dx=(t.match(/([-+]\d*\.?\d+\s*(?:m|cm|mm))\s*x/)||[])[1]; const dy=(t.match(/([-+]\d*\.?\d+\s*(?:m|cm|mm))\s*y/)||[])[1]; const dz=(t.match(/([-+]\d*\.?\d+\s*(?:m|cm|mm))\s*z/)||[])[1]; return [{type:'move', dx, dy, dz}]; }
  m=t.match(/rotate\s+([-+]?\d*\.?\d+)\s*(?:deg|°)?/); if(m) return [{type:'rotate', y:{deg:true,value:+m[1]}}];
  m=t.match(/sun.*(?:azimuth|az)\s+(\d+).*(?:elevation|el)\s+(\d+)/); if(m) return [{type:'sun', az:+m[1], el:+m[2]}];
  if(/paint\s+walls?/.test(t)){ const word=(t.match(/\b(red|blue|green|white|black|grey|gray|yellow|orange|purple|pink|beige|cream|teal|brown)\b/)||[])[1]; const hex=(t.match(/#([0-9a-f]{6})/)||[])[1]; const color=hex?('#'+hex):(word||null); if(color) return [{type:'paint', color}]; }
  return [];
}

/* -------------------- UI Actions that need DOM -------------------- */
function applyDims(){
  if(!selected||READ_ONLY) return;
  const w=getNum("sW", 0), d=getNum("sD", 0), h=getNum("sH", 0);
  if(selected.userData.kind==="room"){
    const t=selected.userData.dim?.t ?? getNum("wallT", 0.12), pos=selected.position.clone();
    scene.remove(selected); entities.delete(selected.userData.id);
    const room=makeRoomShell(w,d,h,t); room.position.copy(pos); addEntity(room,"room",{dim:{w,d,h,t}},"Shell"); select(room);
  } else if(selected.isMesh && selected.userData.kind && selected.userData.kind!=="window" && selected.userData.kind!=="door"){
    selected.geometry.dispose(); selected.geometry = new THREE.BoxGeometry(w,h,d);
    selected.userData.dim={w,d,h}; selected.position.y=h/2; if(selected.__edge){ scene.remove(selected.__edge); selected.__edge=null; } select(selected);
  }
}
function onUnderlayFile(e){
  const file=e.target.files?.[0]; if(!file) return;
  const url=URL.createObjectURL(file);
  const img=new Image(); img.onload=()=>{
    if(underlay) scene.remove(underlay);
    const ratio=img.width/img.height; const base=10;
    const geo=new THREE.PlaneGeometry(base, base/ratio);
    const tex=new THREE.Texture(img); tex.needsUpdate=true; tex.encoding=THREE.sRGBEncoding;
    const mat=new THREE.MeshBasicMaterial({map:tex, transparent:true, opacity:0.8, side:THREE.DoubleSide});
    underlay=new THREE.Mesh(geo,mat); underlay.rotation.x=-Math.PI/2; underlay.position.set(0,0.0005,0);
    underlay.userData.kind="underlay"; underlay.userData.layer="Imports";
    addEntity(underlay,"underlay",{},"Imports");
    underlayScaleMode=true; underlayScaleA=null; underlayScaleB=null;
    setStatus("Underlay loaded. Click two points and enter real length (m).");
  }; img.src=url;
}
async function onRunNL(){
  const q=getVal("nlq","")?.trim(); if(!q) return;
  if(get("useLLM")?.checked){
    try{
      const res=await fetch('/ai/interpret',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:q})});
      const json=await res.json(); if(Array.isArray(json.actions)) await applyActions(json.actions); else setStatus("No actions");
    }catch(e){ console.error(e); setStatus("LLM error"); }
  } else {
    const actions=parseLocalNL(q); if(!actions.length){ setStatus("Didn't understand"); return; } await applyActions(actions);
  }
}
function addComment(){
  if(READ_ONLY) return;
  const txt = prompt("Comment text", "Check clearance here");
  if(!txt) return;
  const pin=makeCommentPin(); addEntity(pin,"comment",{},"Annotation");
  pin.position.copy((selected?.position)||new THREE.Vector3(0,0,0));
  comments.push({p:pin.position.clone(), text:txt, visible:true});
  redrawOverlay(); setStatus("Comment added");
}

/* -------------------- UI wiring after DOM is ready -------------------- */
function initUI(){
  // initial sun/grid from UI (if present)
  buildGrid(getNum("gridSize", 30), getNum("cellSize", 0.5));
  updateSun(getNum("sunAz", 135), getNum("sunEl", 45));

  rebuildLayerUI();
  const bind = (id, fn) => { const el=$(id); if(el) el.onclick = fn; };

  // Scene / sun
  bind("applyGrid", ()=> buildGrid(getNum("gridSize", 30), getNum("cellSize", 0.5)));
  bind("resetView", ()=> { camera.position.set(9,6,9); controls.target.set(0,0,0); controls.update(); });
  bind("readOnlyToggle", ()=> { READ_ONLY=!READ_ONLY; setStatus(READ_ONLY?"Read-only":"Editable"); });

  const sunAzEl = get("sunAz"), sunElEl = get("sunEl");
  if(sunAzEl) sunAzEl.oninput = ()=> updateSun(getNum("sunAz",135), getNum("sunEl",45));
  if(sunElEl) sunElEl.oninput = ()=> updateSun(getNum("sunAz",135), getNum("sunEl",45));
  const sh = get("shadowToggle"); if(sh) sh.onchange = (e)=> renderer.shadowMap.enabled = e.target.checked;

  // Add basics
  bind("addRoom", ()=>{ if(READ_ONLY) return; addingKind="room"; setStatus("Click ground to place room"); });
  bind("startWall", ()=>{ if(READ_ONLY) return; drawWallArmed=true; wallStartPoint=null; setStatus("Click start, then end, to draw wall"); });
  bind("addDoor", ()=>{ if(READ_ONLY) return; addingKind="door"; setStatus("Click near a wall to place door"); });
  bind("addWindow", ()=>{ if(READ_ONLY) return; addingKind="window"; setStatus("Click near a wall to place window"); });

  // Decor
  bind("applyPaint", ()=> {
    if(!selected||READ_ONLY) return;
    const col=getVal("paintCol", "#ffffff");
    if(selected.userData.kind==="room") selected.children.forEach(ch=>{ if(ch.userData.sub==="wall") ch.material = colorMat(col); });
    else { selected.traverse?.(n=>{ if(n.isMesh) n.material = colorMat(col); }); if(selected.isMesh) selected.material = colorMat(col); }
  });
  bind("applyFloor", ()=>{
    if(!selected||READ_ONLY) return; if(selected.userData.kind!=="room") return;
    const style=getVal("floorStyle","plain");
    const floor=selected.children.find(ch=>ch.userData.sub==="floor");
    if(floor) floor.material = makeFloorTexture(style);
  });

  // Selection props
  const selLayer = get("selLayer");
  if(selLayer) selLayer.onchange = ()=>{ if(!selected) return; selected.userData.layer = selLayer.value; applyLayerVisibility(selected); };
  bind("applyDims", applyDims);
  bind("deleteSel", ()=>{ if(!selected||READ_ONLY) return; scene.remove(selected.__edge); scene.remove(selected); entities.delete(selected.userData.id); select(null); });
  bind("lockSel", ()=>{ if(!selected) return; const L=selected.userData?.layer||"Shell"; layerState[L].locked=!layerState[L].locked; rebuildLayerUI(); });
  bind("hideSel", ()=>{ if(!selected) return; const L=selected.userData?.layer||"Shell"; layerState[L].visible=!layerState[L].visible; rebuildLayerUI(); applyLayerVisibility(selected); });

  // Underlay
  const ulBtn = get("underlayBtn"); if(ulBtn) ulBtn.onclick = ()=> get("underlayFile").click();
  const ulFile = get("underlayFile"); if(ulFile) ulFile.onchange = onUnderlayFile;
  bind("underlayClear", ()=>{ if(underlay){ scene.remove(underlay); entities.delete(underlay.userData.id); underlay=null; } });

  // Dimensions / overlay
  bind("dimStart", ()=>{ dimMode=!dimMode; dimA=null; setStatus(dimMode?"Click two points":"Dim tool off"); });
  bind("dimClear", ()=>{ dims=[]; redrawOverlay(); });
  bind("toggleAreas", ()=>{ showAreas=!showAreas; redrawOverlay(); });
  bind("exportSVG", exportSVG);
  bind("exportDXF", exportDXF);

  // Flythrough / Section
  bind("flyPlay", ()=>{ flyActive=true; flyT=0; setStatus("Flythrough…"); });
  bind("flyStop", ()=>{ flyActive=false; setStatus("Stopped"); });
  const clipY = get("clipY"); if(clipY) clipY.oninput = ()=>{ clipPlane.constant=getNum("clipY", 1.2); applyClipping(); };
  bind("clipToggle", ()=>{ clippingEnabled=!clippingEnabled; applyClipping(); setStatus(clippingEnabled?"Section ON":"Section OFF"); });

  // Interop
  bind("exportGLTF", exportGLTF);
  const importBtn=get("importBtn"); if(importBtn) importBtn.onclick = ()=> get("importGLTF").click();
  const importGLTF=get("importGLTF"); if(importGLTF) importGLTF.addEventListener("change", e=>{
    const f=e.target.files?.[0]; if(!f) return; const url=URL.createObjectURL(f);
    const loader=new THREE.GLTFLoader();
    loader.load(url,(gltf)=>{ const root=gltf.scene||gltf.scenes?.[0]; if(root){ addEntity(root,"import",{},"Imports"); root.position.set(0,0,0); select(root); setStatus("Imported glTF"); } URL.revokeObjectURL(url); },undefined,(err)=>{ console.error(err); setStatus("Import failed"); URL.revokeObjectURL(url); });
  });

  // BOM / sharing / data
  bind("bomCsv", exportBOM);
  bind("shareRO", shareReadOnly);
  bind("saveLocal", ()=>{ localStorage.setItem("ssketch-pro", JSON.stringify(serialize())); setStatus("Saved locally"); });
  bind("loadLocal", ()=>{ const raw=localStorage.getItem("ssketch-pro"); if(!raw) return setStatus("No local save"); try{ deserialize(JSON.parse(raw)); setStatus("Loaded"); }catch(e){ setStatus("Bad save"); } });
  bind("exportJSON", ()=>{ const blob=new Blob([JSON.stringify(serialize(),null,2)],{type:"application/json"}); const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="scene.json"; a.click(); URL.revokeObjectURL(a.href); });
  bind("snapshot", ()=>{ const a=document.createElement("a"); a.download="view.png"; a.href=renderer.domElement.toDataURL("image/png"); a.click(); });

  // Assistant
  bind("runNL", onRunNL);

  // Comments
  bind("addComment", addComment);
  bind("toggleComments", ()=>{ commentsVisible=!commentsVisible; comments.forEach(c=>c.visible=commentsVisible); redrawOverlay(); });

  // Governance hooks
  bind("commitScene", ()=>{ window.parent?.postMessage({type:"fe:commit_scene", payload:serialize()}, "*"); setStatus("Sent scene for commit"); });
  bind("proposeVariant", ()=>{ window.parent?.postMessage({type:"fe:propose_variant", payload:serialize()}, "*"); setStatus("Sent variant (DAO)"); });
}

/* -------------------- Placement & dragging (Canvas events) -------------------- */
/* -------------------- Placement & dragging (Canvas events) -------------------- */
let dimMode = false, dimA = null;

renderer.domElement.addEventListener("pointerdown", (e) => {
  // 1) Underlay scale clicks
  if (underlayScaleMode && underlay) {
    const p = hitGroundOrPlane(e);
    if (p) {
      if (!underlayScaleA) {
        underlayScaleA = p.clone();
        setStatus("Pick second point…");
      } else if (!underlayScaleB) {
        underlayScaleB = p.clone();
        const dist = underlayScaleA.distanceTo(underlayScaleB) || 1;
        const real = parseFloat(prompt("Enter real distance in meters", "5")) || 5;
        const scale = real / dist;
        underlay.scale.set(scale, 1, scale);
        underlayScaleMode = false;
        setStatus("Underlay scaled");
      }
    }
    return;
  }

  // 2) Dimension tool
  if (dimMode) {
    const p = hitGroundOrPlane(e);
    if (!p) return;
    if (!dimA) {
      dimA = p.clone();
      setStatus("Pick end point…");
    } else {
      addDim(dimA, p.clone());
      dimA = null;
      dimMode = false;
      setStatus("Dimension added");
      redrawOverlay();
    }
    return;
  }

  // 3) Picking / adding armed modes
  pointerToNDC(e);
  const sceneRoots = [...entities.values()];
  const hit = intersect(sceneRoots)[0];
  const clickPoint = hitGroundOrPlane(e); // robust point even if you clicked on a mesh

  // 3a) Draw wall (two clicks)
  if (drawWallArmed && !READ_ONLY) {
    if (!wallStartPoint && clickPoint) {
      wallStartPoint = clickPoint.clone();
      setStatus("Pick wall end…");
      return;
    }
    if (wallStartPoint && clickPoint) {
      const t = getNum("wallT", 0.12), h = getNum("roomH", 2.4);
      const wall = makeWall(wallStartPoint, clickPoint, t, h);
      addEntity(wall, "wall", { dim: wall.userData.dim }, "Shell");
      drawWallArmed = false;
      wallStartPoint = null;
      setStatus("Wall created");
      return;
    }
  }

  // 3b) Add ROOM (click anywhere on ground/plane)
  if (addingKind === "room" && !READ_ONLY) {
    if (!clickPoint) {
      setStatus("Click ground to place room");
    } else {
      const w = getNum("roomW", 4), d = getNum("roomD", 3), h = getNum("roomH", 2.4), t = getNum("wallT", 0.12);
      const room = makeRoomShell(w, d, h, t);
      room.position.set(clickPoint.x, 0, clickPoint.z);
      addEntity(room, "room", { dim: { w, d, h, t } }, "Shell");
      select(room);
      setStatus("Room added");
    }
    addingKind = null; // disarm
    return;
  }

  // 3c) Add DOOR / WINDOW (must be near a wall face; also carves opening)
  if ((addingKind === "door" || addingKind === "window") && !READ_ONLY) {
    if (!clickPoint) {
      setStatus("Click near a wall");
      addingKind = null;
      return;
    }
    const near = findNearbyWall(clickPoint, 1); // ~35cm tolerance from face
    if (!near) {
      setStatus("Place closer to a wall face");
      addingKind = null;
      return;
    }

    const { wi, proj } = near;

    if (addingKind === "door") {
      const doorW = getNum("doorW", 0.9), doorH = getNum("doorH", 2.0);
      const res = carveWallOpening(wi, proj.s, doorW, doorH, 0.0); // baseY=0 for doors
      if (!res.ok) {
        setStatus(res.reason || "Cannot cut opening here");
      } else {
        const door = makeDoor(doorW, doorH, 0.04);
        door.position.copy(
          wi.center.clone()
            .add(wi.along.clone().multiplyScalar(proj.s))
            .add(wi.up.clone().multiplyScalar(doorH / 2))
        );
        door.setRotationFromQuaternion(wi.quat);
        addEntity(door, "door", { dim: { w: doorW, h: doorH, d: 0.04 } }, "Structure");
        select(door);
        setStatus("Door placed");
      }
      addingKind = null;
      return;
    }

    if (addingKind === "window") {
      const winW = getNum("winW", 1.2), winH = getNum("winH", 1.0), sill = getNum("sillH", 0.9);
      const res = carveWallOpening(wi, proj.s, winW, winH, sill); // windows have a sill
      if (!res.ok) {
        setStatus(res.reason || "Cannot cut window here");
      } else {
        const glass = makeWindow(winW, winH, 0.02);
        glass.position.copy(
          wi.center.clone()
            .add(wi.along.clone().multiplyScalar(proj.s))
            .add(wi.up.clone().multiplyScalar(sill + winH / 2))
        );
        glass.setRotationFromQuaternion(wi.quat);
        addEntity(glass, "window", { dim: { w: winW, h: winH, d: 0.02 } }, "Structure");
        select(glass);
        setStatus("Window placed (see-through)");
      }
      addingKind = null;
      return;
    }
  }

  // 4) Regular selection path
  if (hit && hit.object) {
    let target = hit.object;
    while (target && !target.userData?.kind && target.parent) target = target.parent;
    select(target);
    isDragging = !READ_ONLY && !(layerState[target.userData?.layer || "Shell"]?.locked);
  } else {
    select(null);
  }
});

renderer.domElement.addEventListener("pointermove", (e) => {
  if (!isDragging || !selected) return;

  // If we're dragging a door/window, project to the nearest wall face and lock to it
  if (selected.userData?.kind === "door" || selected.userData?.kind === "window") {
    const clickPoint = hitGroundOrPlane(e);
    if (!clickPoint) return;
    const near = findNearbyWall(clickPoint, 0.8); // a touch wider while dragging
    if (near) {
      const { wi, proj } = near;
      // clamp within wall span with a tiny margin
      const half = wi.length / 2 - 0.05;
      const s = THREE.Math.clamp(proj.s, -half, half);

      // compute world position on wall face
      const along = wi.along.clone().multiplyScalar(s);
      const face = wi.normal.clone().multiplyScalar((wi.thick / 2) + (selected.userData.dim?.d || 0.04)/2 + 0.001);
      const y = (selected.userData.kind === "door")
        ? (selected.userData.dim?.h || 2.0) / 2
        : (getNum("sillH", 0.9) + (selected.userData.dim?.h || 1.0) / 2);

      const pos = wi.center.clone().add(along).add(face).add(wi.up.clone().multiplyScalar(y));
      selected.position.copy(pos);
      selected.setRotationFromQuaternion(wi.quat);
      if (selected.__edge) { selected.__edge.position.copy(pos); selected.__edge.quaternion.copy(selected.quaternion); }

      if (get("sX")) get("sX").value = selected.position.x.toFixed(2);
      if (get("sZ")) get("sZ").value = selected.position.z.toFixed(2);
      return; // handled
    }
    // If no wall found, fall back to floor move (rare)
  }

  // Default dragging for other objects: move on ground plane with grid snap
  const p = hitGroundOrPlane(e);
  if (!p) return;
  selected.position.set(
    Math.round(p.x / 0.05) * 0.05,
    selected.position.y,
    Math.round(p.z / 0.05) * 0.05
  );
  if (selected.__edge) selected.__edge.position.copy(selected.position);
  if (get("sX")) get("sX").value = selected.position.x.toFixed(2);
  if (get("sZ")) get("sZ").value = selected.position.z.toFixed(2);
});

window.addEventListener("pointerup", ()=>{
  if(isDragging && selected && (selected.userData?.kind==="door"||selected.userData?.kind==="window")){
    const snapped=snapToNearestWall(selected); if(snapped) setStatus("Snapped to wall");
  }
  isDragging=false;
});
window.addEventListener("keydown", (e)=>{ if(e.key==="Delete" && selected && !READ_ONLY){ scene.remove(selected.__edge); scene.remove(selected); entities.delete(selected.userData.id); select(null);} });

/* -------------------- Selection / outline -------------------- */
function select(obj){
  if(selected && selected.__edge){ scene.remove(selected.__edge); selected.__edge=null; }
  selected = obj || null;
  if(!selected){ ["sX","sY","sZ","sW","sD","sH"].forEach(id=>{ if($(id)) $(id).value=""; }); return; }
  let geo = selected.geometry || (selected.children?.[0]?.geometry);
  if(geo){
    const edges = new THREE.EdgesGeometry(geo);
    const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({color:0xffffaa}));
    line.position.copy(selected.position); line.rotation.copy(selected.rotation);
    selected.__edge = line; scene.add(line);
  }
  const box = new THREE.Box3().setFromObject(selected); const size = new THREE.Vector3(); box.getSize(size);
  if(get("sX")) get("sX").value = selected.position.x.toFixed(2);
  if(get("sY")) get("sY").value = selected.position.y.toFixed(2);
  if(get("sZ")) get("sZ").value = selected.position.z.toFixed(2);
  if(get("sW")) get("sW").value = (selected.userData.dim?.w ?? size.x).toFixed(2);
  if(get("sD")) get("sD").value = (selected.userData.dim?.d ?? size.z).toFixed(2);
  if(get("sH")) get("sH").value = (selected.userData.dim?.h ?? size.y).toFixed(2);
  if(get("selLayer")) get("selLayer").value = selected.userData?.layer || "Shell";
}

/* -------------------- Flythrough / Section -------------------- */
let flyActive=false, flyT=0;
function flyPath(){ return [ new THREE.Vector3( 9,6, 9), new THREE.Vector3( 0,5,12), new THREE.Vector3(-9,6, 9), new THREE.Vector3(0,10,0) ]; }
let clippingEnabled=true;
const clipPlane=new THREE.Plane(new THREE.Vector3(0,-1,0), getNum("clipY", 1.2));
function applyClipping(){
  scene.traverse(o=>{
    if(o.isMesh){
      o.material.clippingPlanes = clippingEnabled ? [clipPlane] : null;
      o.material.clipShadows = true; o.material.needsUpdate=true;
    }
  });
}
applyClipping();

/* -------------------- Save / Load -------------------- */
function serialize(){
  const out=[];
  for(const [id,obj] of entities){
    const kind=obj.userData.kind;
    const base={ id, kind, layer:obj.userData.layer||"Shell", x:obj.position.x, y:obj.position.y, z:obj.position.z, rotY:obj.rotation?.y||0 };
    if(kind==="room"){
      const dim=obj.userData.dim||{};
      const floor=obj.children.find(ch=>ch.userData.sub==="floor");
      const style=(floor?.material?.map?.image?._style)||"plain";
      out.push({...base, dim, floorStyle:style});
    } else if(kind==="wall"||kind==="door"||kind==="window"){
      out.push({...base, dim: obj.userData.dim||null});
    } else if(kind==="underlay"){
      out.push({...base, scaleX:obj.scale.x, scaleZ:obj.scale.z});
    } else if(kind==="comment"){
      out.push({...base, text: obj.userData.text||""});
    } else {
      out.push(base);
    }
  }
  return {
    grid:{ size:getNum("gridSize",30), cell:getNum("cellSize",0.5) },
    sun:{ az:getNum("sunAz",135), el:getNum("sunEl",45) },
    clip:{ enabled:clippingEnabled, h:getNum("clipY",1.2) },
    layers:{ order:layerOrder, state:layerState },
    items: out,
    dims: dims.map(d=>({a:d.a.toArray(), b:d.b.toArray()})),
    comments: comments.map(c=>({p:c.p.toArray(), text:c.text||"", visible:c.visible!==false}))
  };
}
function deserialize(data){
  for(const obj of entities.values()){ scene.remove(obj); }
  entities.clear(); select(null); dims=[]; comments=[];
  buildGrid(data.grid?.size||30, data.grid?.cell||0.5);
  if(get("gridSize")) get("gridSize").value=data.grid?.size||30;
  if(get("cellSize")) get("cellSize").value=data.grid?.cell||0.5;
  if(get("sunAz")) get("sunAz").value=data.sun?.az||135;
  if(get("sunEl")) get("sunEl").value=data.sun?.el||45;
  updateSun(getNum("sunAz",135), getNum("sunEl",45));
  if(data.layers?.state){ Object.assign(layerState, data.layers.state); layerOrder = data.layers.order||layerOrder; rebuildLayerUI(); }
  (data.items||[]).forEach(it=>{
    let m=null;
    if(it.kind==="room"){ m=makeRoomShell(it.dim.w,it.dim.d,it.dim.h,it.dim.t); addEntity(m,"room",{dim:it.dim}, it.layer||"Shell"); }
    else if(it.kind==="wall"){ m=new THREE.Mesh(new THREE.BoxGeometry(it.dim.w,it.dim.h,it.dim.d), colorMat("#e5e9f4")); m.userData.kind="wall"; m.userData.dim=it.dim; addEntity(m,"wall",{dim:it.dim}, it.layer||"Shell"); }
    else if(it.kind==="door"){ m=makeDoor(it.dim.w,it.dim.h,it.dim.d); addEntity(m,"door",{dim:it.dim}, it.layer||"Structure"); }
    else if(it.kind==="window"){ m=makeWindow(it.dim.w,it.dim.h,it.dim.d); addEntity(m,"window",{dim:it.dim}, it.layer||"Structure"); }
    else if(it.kind==="underlay"){ /* reload manually if needed */ }
    else if(it.kind==="comment"){ const pin=makeCommentPin(); pin.userData.text=it.text||""; addEntity(pin,"comment",{}, it.layer||"Annotation"); pin.position.set(it.x,it.y,it.z); comments.push({p:pin.position.clone(), text:pin.userData.text, visible:true}); }
    if(m){ m.position.set(it.x,it.y,it.z); m.rotation.y=it.rotY||0; }
  });
  (data.dims||[]).forEach(d=>{ dims.push({a:new THREE.Vector3().fromArray(d.a), b:new THREE.Vector3().fromArray(d.b)}); });
  if(data.clip){ clippingEnabled=!!data.clip.enabled; if(get("clipY")) get("clipY").value=data.clip.h||1.2; clipPlane.constant=getNum("clipY",1.2); applyClipping(); }
  redrawOverlay();
}

/* -------------------- Animate -------------------- */
function animate(){
  requestAnimationFrame(animate);
  if(flyActive){
    const path=flyPath();
    flyT += 0.003;
    const a = Math.floor(flyT*path.length)%path.length;
    const b = (a+1)%path.length;
    const t = (flyT*path.length)%1;
    const pos = new THREE.Vector3().copy(path[a]).lerp(path[b], t);
    camera.position.lerp(pos, 0.05);
    controls.target.lerp(new THREE.Vector3(0,0,0), 0.05);
  }
  controls.update();
  renderer.render(scene, camera);
  redrawOverlay();
}
animate();
window.addEventListener("resize", ()=>{
  camera.aspect = window.innerWidth/window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  redrawOverlay();
});
//renderer.domElement.addEventListener("pointerup", ()=>{ if(addingKind) addingKind=false; });

/* -------------------- Boot from URL (share link) -------------------- */
(function bootFromUrl(){
  const params=new URLSearchParams(location.search);
  if(params.get("ro")==="1") READ_ONLY=true;
  const packed=params.get("scene");
  if(packed){
    try{ const data=JSON.parse(decodeURIComponent(escape(atob(packed)))); deserialize(data); setStatus("Loaded from link"); }
    catch(e){ console.warn("link parse failed"); }
  }
})();

/* -------------------- Init after DOM ready -------------------- */
if(document.readyState === "loading"){
  document.addEventListener("DOMContentLoaded", initUI);
} else {
  initUI();
}

/* -------------------- Expose API -------------------- */
window.SiteSketch = { serialize, deserialize };
