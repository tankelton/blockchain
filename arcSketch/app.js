

// app.js — ES modules (Sprint 1: walls, section cut, area readout)
export default function initApp(THREE, OrbitControls, TransformControls, physicsModule = null) {
  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const appEl      = $('app');
  const wrap       = $('canvasWrap');
  const gridc      = $('grid');
  const art        = $('art');
  const overlay    = $('overlay');
  const threeWrap  = $('threeWrap');
  const threeCanvas= $('three');
  const statusEl   = $('status');
  const physicsSummaryEl = $('physicsSummary');
  const physicsIssuesEl  = $('physicsIssues');
  const physicsRecalcBtn = $('physicsRecalcBtn');

  const ctx  = art.getContext('2d');
  const gctx = gridc.getContext('2d');
  const octx = overlay.getContext('2d');

  // ---------- State ----------
  let W=0, H=0, DPR=1;
  const view = { x:0, y:0, k:1 };

  const physicsEngine = physicsModule && typeof physicsModule.evaluateStructure === 'function'
    ? physicsModule
    : null;
  let physicsReport = null;
  let physicsIssues = new Map();
  let physicsDirty = true;
  let physicsEvalScheduled = false;

  const state = {
    units:'mm',
    scale:2,             // px per mm
    grid:100,            // mm between majors
    showGrid:true,
    snap:true,
    onion:false,

    tool:'select',
    stroke:'#e7e9ff',
    fill:'#00000000',
    strokeW:2,
    closePen:false,

    layers:[{ id:uid(), name:'Layer 1', visible:true, locked:false, extrude:0 }],
    activeLayerIdx:0,

    frames:[{ id:uid(), name:'F1', shapes:[] }],
    activeFrame:0,
    fps:12,

    selection:null,
    hoverId:null,
  };

  // ---------- 3D ----------
  let scene, camera, controls, renderer, animId;
  let clipPlane = null;

  // ---------- Helpers ----------
  function uid(){ return Math.random().toString(36).slice(2,9); }
  function toMM(px){ return px/state.scale; }
  function toPX(mm){ return mm*state.scale; }
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function v2c(p){ return { x: (p.x - view.x)/view.k, y: (p.y - view.y)/view.k }; }
  function c2v(p){ return { x: p.x*view.k + view.x, y: p.y*view.k + view.y }; }

  function currentFrame(){ return state.frames[state.activeFrame]; }
  function shapes(){ return currentFrame().shapes; }
  function activeLayer(){ return state.layers[state.activeLayerIdx]; }
  function layerById(id){ return state.layers.find(l=>l.id===id); }
  function shapeById(id){ return shapes().find(s=>s.id===id); }

  function baseStyle(){ return { stroke:state.stroke, fill:state.fill, strokeW:state.strokeW }; }
  function newRect(x,y,w,h){ return {id:uid(), type:'rect', x,y,w,h, layer:activeLayer().id, closed:true, ...baseStyle()} }
  function newEllipse(x,y,w,h){ return {id:uid(), type:'ellipse', x,y,w,h, layer:activeLayer().id, closed:true, ...baseStyle()} }
  function newLine(x1,y1,x2,y2){ return {id:uid(), type:'line', x1,y1,x2,y2, layer:activeLayer().id, closed:false, ...baseStyle()} }
  function newPolyline(pts){ return {id:uid(), type:'poly', pts, layer:activeLayer().id, closed:state.closePen, ...baseStyle()} }
  function newText(x,y,text){ return {id:uid(), type:'text', x,y, text, size:16, layer:activeLayer().id, closed:false, ...baseStyle()} }
  function newDim(x1,y1,x2,y2){ const lenMM=toMM(Math.hypot(x2-x1,y2-y1)).toFixed(0); return {id:uid(), type:'dim', x1,y1,x2,y2, label:`${lenMM} ${state.units}`, layer:activeLayer().id, closed:false, stroke:'#ffe18a', strokeW:1} }
  function newWall(pts, thickMM=100, heightMM=2700){
    return { id:uid(), type:'wall', pts, thick:toPX(thickMM), h:toPX(heightMM),
             layer:activeLayer().id, stroke:state.stroke, strokeW:Math.max(4,state.strokeW),
             fill:'#00000000', closed:false };
  }

  // ---------- Resize & Grid ----------
  function resize(){
    const r = wrap.getBoundingClientRect();
    W = Math.max(1,r.width); H = Math.max(1,r.height);
    DPR = Math.max(1, Math.floor(window.devicePixelRatio||1));
    for(const c of [gridc,art,overlay]){
      c.width=W*DPR; c.height=H*DPR;
      c.style.width=W+'px'; c.style.height=H+'px';
      c.getContext('2d').setTransform(DPR,0,0,DPR,0,0);
    }
    drawGrid(); render();
    if (appEl.classList.contains('show3d')) { build3D(); on3DResize(); }
  }

  function gridMetrics(){
    const baseCanvas = toPX(state.grid);
    const baseScreen = baseCanvas * view.k;
    const factors = [10,5,2,1,0.5,0.2,0.1];
    let majorScreen = baseScreen;
    for (const f of factors){
      const cand = baseScreen * f;
      if (cand >= 80 && cand <= 120){ majorScreen = cand; break; }
    }
    const majorCanvas = majorScreen / view.k;
    const minorCanvas = majorCanvas / 5;
    const minorScreen = majorScreen / 5;
    return { majorCanvas, minorCanvas, majorScreen, minorScreen };
  }

  function drawGrid(){
    gctx.clearRect(0,0,W,H);
    if(!state.showGrid) return;
    const { majorScreen, minorScreen } = gridMetrics();
    const oXmaj = ((view.x % majorScreen) + majorScreen) % majorScreen;
    const oYmaj = ((view.y % majorScreen) + majorScreen) % majorScreen;
    const oXmin = ((view.x % minorScreen) + minorScreen) % minorScreen;
    const oYmin = ((view.y % minorScreen) + minorScreen) % minorScreen;

    gctx.beginPath();
    for(let x=oXmin; x<=W; x+=minorScreen){ gctx.moveTo(x,0); gctx.lineTo(x,H); }
    for(let y=oYmin; y<=H; y+=minorScreen){ gctx.moveTo(0,y); gctx.lineTo(W,y); }
    gctx.strokeStyle='rgba(122,130,180,0.18)'; gctx.lineWidth=1; gctx.stroke();

    gctx.beginPath();
    for(let x=oXmaj; x<=W; x+=majorScreen){ gctx.moveTo(x,0); gctx.lineTo(x,H); }
    for(let y=oYmaj; y<=H; y+=majorScreen){ gctx.moveTo(0,y); gctx.lineTo(W,y); }
    gctx.strokeStyle='#2a2f52'; gctx.lineWidth=1; gctx.stroke();
  }

  // ---------- 2D Render ----------
  function clear(c){ c.clearRect(0,0,W,H); }

  function drawShape(s,c){
    c.save();
    const issue = physicsIssues.get(s.id);
    const strokeColor = issue ? (issue.severity === 'fail' ? '#ff5c5c' : '#ffbf69') : (s.stroke||state.stroke);
    c.lineWidth = issue ? (s.strokeW||2) + 1 : (s.strokeW||2);
    c.strokeStyle = strokeColor;
    c.fillStyle = s.fill||'transparent';
    if(issue){
      c.shadowColor = strokeColor;
      c.shadowBlur = 8;
    }

    switch(s.type){
      case 'rect':
        c.beginPath(); c.rect(s.x,s.y,s.w,s.h);
        if(s.fill && s.fill!=='#00000000') c.fill(); c.stroke(); break;
      case 'ellipse':
        c.beginPath(); c.ellipse(s.x+s.w/2,s.y+s.h/2,Math.abs(s.w/2),Math.abs(s.h/2),0,0,Math.PI*2);
        if(s.fill && s.fill!=='#00000000') c.fill(); c.stroke(); break;
      case 'line':
        c.beginPath(); c.moveTo(s.x1,s.y1); c.lineTo(s.x2,s.y2); c.stroke(); break;
      case 'poly':
        if(!s.pts?.length) break;
        c.beginPath(); c.moveTo(s.pts[0].x, s.pts[0].y);
        for(let i=1;i<s.pts.length;i++) c.lineTo(s.pts[i].x,s.pts[i].y);
        if(s.closed) c.closePath();
        if(s.fill && s.fill!=='#00000000') c.fill(); c.stroke(); break;
      case 'text':
        c.font=`${(s.size||16)/view.k}px Inter, sans-serif`;
        c.fillStyle=s.stroke||state.stroke;
        c.fillText(s.text||'', s.x, s.y);
        break;
      case 'dim':
        drawDim(c,s);
        break;
      case 'wall': {
        const pts = s.pts; if(!pts||pts.length<2) break;
        // center line
        c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
        for(let i=1;i<pts.length;i++) c.lineTo(pts[i].x, pts[i].y);
        c.stroke();
        // soft thickness preview
        c.save(); c.globalAlpha=.15;
        for(let i=1;i<pts.length;i++){
          const a=pts[i-1], b=pts[i];
          const ang=Math.atan2(b.y-a.y,b.x-a.x);
          const nx=Math.sin(ang), ny=-Math.cos(ang);
          const t=(s.thick||toPX(100))/2;
          c.beginPath();
          c.moveTo(a.x + nx*t, a.y + ny*t);
          c.lineTo(b.x + nx*t, b.y + ny*t);
          c.lineTo(b.x - nx*t, b.y - ny*t);
          c.lineTo(a.x - nx*t, a.y - ny*t);
          c.closePath(); c.fillStyle=s.stroke; c.fill();
        }
        c.restore();
        break;
      }
    }
    c.restore();
  }

  function drawShapes(list,c){ for(const s of list){ if(layerById(s.layer)?.visible===false) continue; drawShape(s,c); } }

  function drawDim(c,s){
    const {x1,y1,x2,y2,label}=s; const ang=Math.atan2(y2-y1,x2-x1); const off=12/view.k;
    const nx=Math.cos(ang+Math.PI/2), ny=Math.sin(ang+Math.PI/2);
    const a1={x:x1+nx*off, y:y1+ny*off}, a2={x:x2+nx*off, y:y2+ny*off};
    c.save(); c.strokeStyle=s.stroke; c.fillStyle=s.stroke; c.lineWidth=1;
    c.beginPath(); c.moveTo(x1,y1); c.lineTo(a1.x,a1.y); c.moveTo(x2,y2); c.lineTo(a2.x,a2.y); c.moveTo(a1.x,a1.y); c.lineTo(a2.x,a2.y); c.stroke();
    c.font=`${12/view.k}px Inter`; const tw=c.measureText(label).width;
    c.fillRect((a1.x+a2.x)/2-tw/2-4,(a1.y+a2.y)/2-10,tw+8,16/view.k);
    c.fillStyle='#0f1222'; c.fillText(label,(a1.x+a2.x)/2-tw/2,(a1.y+a2.y)/2+3);
    c.restore();
  }

  function render(){
    clear(ctx); clear(octx);
    ctx.save(); ctx.translate(view.x,view.y); ctx.scale(view.k,view.k);
    drawShapes(shapes(), ctx);
    ctx.restore();
    if(state.selection){ const s=shapeById(state.selection); if(s) drawSelectionBox(s); }
    updateAreaReadout();
    if(physicsDirty) schedulePhysicsEval();
  }

  // ---------- Hit test & selection ----------
  function hit(pt){
    const ls=shapes().filter(s=>layerById(s.layer)?.visible!==false);
    for(let i=ls.length-1;i>=0;i--) if(testShapeHit(ls[i],pt)) return ls[i].id;
    return null;
  }
  function testShapeHit(s,pt){
    const pad=6/view.k;
    switch(s.type){
      case 'rect': return (pt.x>=s.x-pad && pt.x<=s.x+s.w+pad && pt.y>=s.y-pad && pt.y<=s.y+s.h+pad);
      case 'ellipse':{ const rx=s.w/2, ry=s.h/2, cx=s.x+rx, cy=s.y+ry;
        return (((pt.x-cx)**2)/rx**2 + ((pt.y-cy)**2)/ry**2) <= 1.1; }
      case 'line':{ const a={x:s.x1,y:s.y1}, b={x:s.x2,y:s.y2}; const AB=dist(a,b), AP=dist(a,pt), BP=dist(b,pt);
        return Math.abs(AB-(AP+BP))<4/view.k; }
      case 'poly':{
        let minx=Infinity,miny=Infinity,maxx=-Infinity,maxy=-Infinity;
        for(const p of s.pts){ if(p.x<minx)minx=p.x; if(p.y<miny)miny=p.y; if(p.x>maxx)maxx=p.x; if(p.y>maxy)maxy=p.y; }
        if(pt.x<minx-4/view.k||pt.x>maxx+4/view.k||pt.y<miny-4/view.k||pt.y>maxy+4/view.k) return false;
        if(s.closed||isClosedPoly(s.pts,2)){ // point-in-poly
          let inside=false; for(let i=0,j=s.pts.length-1;i<s.pts.length;j=i++){
            const xi=s.pts[i].x, yi=s.pts[i].y, xj=s.pts[j].x, yj=s.pts[j].y;
            const intersect=((yi>pt.y)!==(yj>pt.y)) && (pt.x < (xj-xi)*(pt.y-yi)/(yj-yi)+xi);
            if(intersect) inside=!inside; } return inside;
        } else {
          for(let i=1;i<s.pts.length;i++){ const a=s.pts[i-1], b=s.pts[i];
            const AB=dist(a,b), AP=dist(a,pt), BP=dist(b,pt); if(Math.abs(AB-(AP+BP))<4/view.k) return true; }
          return false;
        }
      }
      case 'text': return (pt.x>=s.x&&pt.x<=s.x+200&&pt.y>=s.y-24&&pt.y<=s.y+10);
      case 'dim': return Math.abs((s.y2-s.y1)*(pt.x-s.x1)-(s.x2-s.x1)*(pt.y-s.y1))/Math.hypot(s.x2-s.x1,s.y2-s.y1) < 6/view.k;
      case 'wall':{
        const padWall = Math.max(6/view.k,(s.thick||toPX(100))/3/view.k);
        for(let i=1;i<s.pts.length;i++){ const a=s.pts[i-1], b=s.pts[i];
          const AB=dist(a,b), AP=dist(a,pt), BP=dist(b,pt); if(Math.abs(AB-(AP+BP))<padWall) return true; }
        return false;
      }
    }
  }

  function box(s){
    switch(s.type){
      case 'rect': case 'ellipse': return {x:Math.min(s.x,s.x+s.w), y:Math.min(s.y,s.y+s.h), w:Math.abs(s.w), h:Math.abs(s.h)};
      case 'line': return {x:Math.min(s.x1,s.x2), y:Math.min(s.y1,s.y2), w:Math.abs(s.x2-s.x1), h:Math.abs(s.y2-s.y1)};
      case 'poly':{ let minx=Infinity,miny=Infinity,maxx=-Infinity,maxy=-Infinity; for(const p of s.pts){ if(p.x<minx)minx=p.x; if(p.y<miny)miny=p.y; if(p.x>maxx)maxx=p.x; if(p.y>maxy)maxy=p.y; } return {x:minx,y:miny,w:maxx-minx,h:maxy-miny}; }
      case 'text': return {x:s.x, y:s.y-20, w:(s.text||'').length*9+20, h:26};
      case 'dim': return { x: Math.min(s.x1, s.x2), y: Math.min(s.y1, s.y2)-30, w: Math.abs(s.x2-s.x1), h: Math.abs(s.y2-s.y1)+60 };
      case 'wall':{ let minx=Infinity,miny=Infinity,maxx=-Infinity,maxy=-Infinity; for(const p of s.pts){ if(p.x<minx)minx=p.x; if(p.y<miny)miny=p.y; if(p.x>maxx)maxx=p.x; if(p.y>maxy)maxy=p.y; } return {x:minx,y:miny,w:maxx-minx,h:maxy-miny}; }
    }
  }
  function drawSelectionBox(s){
    const bb=box(s); octx.save(); octx.setLineDash([6,6]); octx.strokeStyle='#7c9eff'; octx.lineWidth=1.5;
    const p1=c2v({x:bb.x,y:bb.y}); octx.strokeRect(p1.x,p1.y,bb.w*view.k,bb.h*view.k); octx.restore();
  }

  function isClosedPoly(pts, tolPx=2){ if(!pts||pts.length<3) return false; const a=pts[0], b=pts[pts.length-1]; return Math.hypot(a.x-b.x,a.y-b.y)<=tolPx; }

  // ---------- Area readout ----------
  function polygonArea(pts){
    if(!pts||pts.length<3) return 0; let s=0;
    for(let i=0;i<pts.length;i++){ const a=pts[i], b=pts[(i+1)%pts.length]; s += a.x*b.y - a.y*b.x; }
    return Math.abs(s)/2; // px²
  }
  function updateAreaReadout(){
    const el=$('areaReadout'); if(!el) return;
    let px2=0;
    for(const s of shapes()){
      if(s.type==='poly' && (s.closed || isClosedPoly(s.pts,2)) && layerById(s.layer)?.visible!==false){
        px2 += polygonArea(s.pts);
      }
    }
    const mm2 = px2 / (state.scale*state.scale);
    const m2  = mm2 / 1_000_000;
    el.textContent = m2>0 ? `Area: ${m2.toFixed(2)} m²` : '';
  }

  // ---------- Physics heuristics ----------
  function markSceneChanged(){
    if(!physicsEngine) return;
    physicsDirty = true;
    schedulePhysicsEval();
  }

  function schedulePhysicsEval(force=false){
    if(!physicsEngine) return;
    if(force){
      physicsDirty = true;
    }
    if(!physicsDirty) return;
    if(physicsEvalScheduled && !force) return;
    physicsEvalScheduled = true;
    const runner = () => {
      physicsEvalScheduled = false;
      if(!physicsDirty) return;
      evaluatePhysicsNow();
    };
    const schedule = window.requestIdleCallback || window.requestAnimationFrame;
    schedule(runner);
  }

  function evaluatePhysicsNow(){
    if(!physicsEngine) return;
    physicsDirty = false;
    const snapshot = JSON.parse(JSON.stringify(shapes()));
    physicsReport = physicsEngine.evaluateStructure(snapshot, {
      scale: state.scale,
      units: state.units,
    }) || null;
    physicsIssues = new Map();
    if(physicsReport?.items){
      for(const item of physicsReport.items){
        if(item?.id && item.severity && item.severity !== 'ok'){
          physicsIssues.set(item.id, item);
        }
      }
    }
    renderPhysicsPanel();
    requestAnimationFrame(()=>render());
  }

  function renderPhysicsPanel(){
    if(!physicsSummaryEl || !physicsIssuesEl){
      return;
    }
    if(!physicsReport){
      physicsSummaryEl.textContent = 'Ready for evaluation.';
      physicsIssuesEl.innerHTML = '';
      return;
    }
    const summary = physicsReport.summary || {};
    physicsSummaryEl.textContent = `Walls: ${summary.totalWalls||0} · warnings: ${summary.warnings||0} · fails: ${summary.fails||0}`;
    physicsIssuesEl.innerHTML = '';
    const items = physicsReport.items || [];
    if(!items.length){
      const okRow = document.createElement('div');
      okRow.className = 'issue-row ok';
      okRow.textContent = 'No structural warnings.';
      physicsIssuesEl.appendChild(okRow);
      return;
    }
    items.slice(0, 12).forEach((item)=>{
      const row = document.createElement('div');
      row.className = `issue-row ${item.severity || 'ok'}`;
      const label = document.createElement('div');
      label.className = 'label';
      label.textContent = `${item.type || 'shape'} · ${item.severity || 'ok'}`;
      const msg = document.createElement('div');
      msg.textContent = item.message || 'Within heuristics.';
      row.appendChild(label);
      row.appendChild(msg);
      physicsIssuesEl.appendChild(row);
    });
  }

  // ---------- Selection / properties ----------
  function selectById(id){ state.selection=id; updateProps(); render(); }

  function updateProps(){
    const s = state.selection ? shapeById(state.selection) : null;
    const layerSel=$('propLayer'), propText=$('propText'), propW=$('propW'), propH=$('propH');
    const wallProps=$('wallProps');
    refreshPropsLayer();

    if(!s){ propText.value=''; propW.value=''; propH.value=''; $('propClosed').value='auto'; if(wallProps) wallProps.style.display='none'; return; }

    layerSel.value = s.layer;
    propText.value = (s.type==='text'||s.type==='dim') ? (s.text||s.label||'') : '';
    if (s.type==='rect' || s.type==='ellipse') {
      propW.value = Math.round(toMM(Math.abs(s.w)));
      propH.value = Math.round(toMM(Math.abs(s.h)));
    } else if (s.type==='wall') {
      // shown in dedicated block
      if(wallProps) {
        wallProps.style.display='';
        $('wallThick').value  = Math.round(toMM(s.thick||toPX(100)));
        $('wallHeight').value = Math.round(toMM(s.h||toPX(2700)));
      }
      propW.value=''; propH.value='';
    } else {
      propW.value=''; propH.value='';
      if(wallProps) wallProps.style.display='none';
    }

    $('propClosed').value = s.type==='poly' ? (s.closed?'true':'false') : 'auto';
  }

  // ---------- Layers panel ----------
  $('addLayerBtn').onclick=()=>{
    const name=$('newLayerName').value||`Layer ${state.layers.length+1}`;
    const extrude=+$('newLayerExtrude').value||0;
    state.layers.push({id:uid(), name, visible:true, locked:false, extrude});
    state.activeLayerIdx=state.layers.length-1;
    refreshLayers(); if3D(build3D);
  };

  function refreshLayers(){
    const L=$('layers'); L.innerHTML='';
    state.layers.forEach((ly,i)=>{
      const d=document.createElement('div'); d.className='row';
      d.innerHTML=`<span>${ly.name}</span><span><span class="badge">${ly.extrude}mm</span>
        <input type="checkbox" ${ly.visible?'checked':''} title="Visible" />
        <input type="checkbox" ${ly.locked?'checked':''} title="Locked" /></span>`;
      d.onclick=()=>{ state.activeLayerIdx=i; refreshPropsLayer(); };
      L.appendChild(d);
      const [visChk, lockChk]=d.querySelectorAll('input');
      visChk.onchange=(e)=>{ ly.visible=e.target.checked; render(); if3D(build3D); };
      lockChk.onchange=(e)=>{ ly.locked=e.target.checked; };
    });
    refreshPropsLayer(); render(); if3D(build3D);
  }

  function refreshPropsLayer(){
    const sel=$('propLayer'); sel.innerHTML='';
    state.layers.forEach((ly,i)=>{ const o=document.createElement('option'); o.value=ly.id; o.textContent=ly.name+(i===state.activeLayerIdx?' •':''); sel.appendChild(o); });
    sel.value=activeLayer().id;
  }

  $('propLayer').onchange=()=>{ if(state.selection){ const s=shapeById(state.selection); s.layer=$('propLayer').value; markSceneChanged(); render(); if3D(build3D); } };
  $('propText').onchange=()=>{ if(state.selection){ const s=shapeById(state.selection); if(s.type==='text'||s.type==='dim'){ s.text=$('propText').value; s.label=$('propText').value; markSceneChanged(); render(); } } };
  $('propW').onchange=()=>{ const s=shapeById(state.selection); if(!s) return;
    if(s.type==='rect'||s.type==='ellipse'){ s.w=toPX(+$('propW').value); }
    markSceneChanged();
    render(); if3D(build3D); };
  $('propH').onchange=()=>{ const s=shapeById(state.selection); if(!s) return;
    if(s.type==='rect'||s.type==='ellipse'){ s.h=toPX(+$('propH').value); }
    markSceneChanged();
    render(); if3D(build3D); };

  $('propClosed').onchange=()=>{ const s=shapeById(state.selection); if(!s) return; if(s.type==='poly'){ const v=$('propClosed').value; s.closed=(v==='auto'?s.closed:(v==='true')); render(); if3D(build3D); } };

  // Wall-specific inputs
  $('wallThick').onchange=()=>{ const s=shapeById(state.selection); if(!s||s.type!=='wall') return; s.thick=toPX(+$('wallThick').value||100); markSceneChanged(); render(); if3D(build3D); };
  $('wallHeight').onchange=()=>{ const s=shapeById(state.selection); if(!s||s.type!=='wall') return; s.h=toPX(+$('wallHeight').value||2700); markSceneChanged(); render(); if3D(build3D); };

  // ---------- Frames (thumbs optional/hidden) ----------
  function refreshFrames(){} // minimalist for now

  // ---------- Interaction ----------
  function snapPt(p){
    if(!state.snap) return p;
    const { minorCanvas } = gridMetrics();
    return { x: Math.round(p.x / minorCanvas) * minorCanvas, y: Math.round(p.y / minorCanvas) * minorCanvas };
  }
  function setTool(t){
    state.tool=t; document.querySelectorAll('.tool').forEach(b=>b.classList.toggle('active', b.dataset.tool===t)); status(`Tool: ${t}`);
  }
  $('tools').addEventListener('click', (e)=>{ const btn=e.target.closest('.tool'); if(btn) setTool(btn.dataset.tool); });

  $('strokeCol').oninput=()=>{ state.stroke=$('strokeCol').value; if(state.selection){ shapeById(state.selection).stroke=state.stroke; render(); if3D(build3D); } };
  $('fillCol').oninput=()=>{ state.fill = $('fillNoneChk').checked ? '#00000000' : ($('fillCol').value||'#000000'); if(state.selection){ shapeById(state.selection).fill=state.fill; render(); if3D(build3D); } };
  $('fillNoneChk').onchange=()=>{ state.fill = $('fillNoneChk').checked ? '#00000000' : ($('fillCol').value||'#000000'); if(state.selection){ shapeById(state.selection).fill=state.fill; render(); if3D(build3D); } };
  $('strokeW').oninput=()=>{ state.strokeW=+$('strokeW').value; if(state.selection){ shapeById(state.selection).strokeW=state.strokeW; render(); if3D(build3D); } };
  $('snapChk').onchange=()=>{ state.snap=$('snapChk').checked; status(state.snap?'Snap: ON':'Snap: OFF'); };
  $('gridChk').onchange=()=>{ state.showGrid=$('gridChk').checked; drawGrid(); };
  $('closePathChk').onchange=()=>state.closePen=$('closePathChk').checked;

  $('scaleSelect').onchange=()=>{ state.scale=+$('scaleSelect').value*2; drawGrid(); render(); if3D(build3D); };
  $('gridSize').onchange=()=>{ state.grid=+$('gridSize').value; drawGrid(); render(); };

  let drag=null; let penPts=[];
  const activePointers=new Map();
  function getLocalPoint(e){ const r=overlay.getBoundingClientRect(); return v2c({x:(e.clientX-r.left), y:(e.clientY-r.top)}); }

  overlay.addEventListener('pointerdown', e=>{
    overlay.setPointerCapture(e.pointerId); activePointers.set(e.pointerId,e);
    const count=activePointers.size; if(count===2){ drag={mode:'gesture', start:Array.from(activePointers.values()).map(p=>({x:p.clientX,y:p.clientY})), viewStart:{...view}}; return; }
    const p=snapPt(getLocalPoint(e));
    if(state.tool==='select'){
      const id=hit(p); if(id){ selectById(id); drag={mode:'move', start:p, orig:JSON.parse(JSON.stringify(shapeById(id)))} } else { state.selection=null; render(); }
    } else if(state.tool==='rect'){ drag={mode:'rect', start:p}; }
    else if(state.tool==='ellipse'){ drag={mode:'ellipse', start:p}; }
    else if(state.tool==='line'){ drag={mode:'line', start:p}; }
    else if(state.tool==='pen'){ penPts=[p]; drag={mode:'pen'}; }
    else if(state.tool==='text'){ const text=prompt('Enter text'); if(text){ addShape(newText(p.x,p.y,text)); } }
    else if(state.tool==='dimension'){ drag={mode:'dim', start:p}; }
    else if(state.tool==='wall'){
      if(!penPts.length){ penPts=[p]; drag={mode:'wall'}; }
      else { penPts.push(p); drag={mode:'wall'}; }
    }
  });

  overlay.addEventListener('pointermove', e=>{
    const prev=activePointers.get(e.pointerId); if(prev) activePointers.set(e.pointerId,e);
    if(drag?.mode==='gesture' && activePointers.size===2){
      const pts=Array.from(activePointers.values()).map(p=>({x:p.clientX,y:p.clientY}));
      const s0=drag.start; const d0=Math.hypot(s0[1].x-s0[0].x, s0[1].y-s0[0].y); const d1=Math.hypot(pts[1].x-pts[0].x, pts[1].y-pts[0].y);
      const k=Math.max(0.02,Math.min(32, drag.viewStart.k*(d1/d0)));
      const mid1={x:(pts[0].x+pts[1].x)/2, y:(pts[0].y+pts[1].y)/2};
      const rect=wrap.getBoundingClientRect(); const canvMid=v2c({x:mid1.x-rect.left,y:mid1.y-rect.top});
      view.k=k; const target=c2v(canvMid); view.x+=(mid1.x-rect.left)-target.x; view.y+=(mid1.y-rect.top)-target.y;
      drawGrid(); render(); return;
    }
    const r=overlay.getBoundingClientRect(); const p=snapPt(v2c({x:e.clientX-r.left,y:e.clientY-r.top}));
    state.hoverId = hit(p); overlay.style.cursor = (state.tool==='select' && state.hoverId)?'pointer':'crosshair';
    if(drag) onDrag(p);
  }, {passive:false});

  overlay.addEventListener('pointerup', e=>{
    overlay.releasePointerCapture(e.pointerId); activePointers.delete(e.pointerId);
    if(drag?.mode==='gesture'){ drag=null; return; }
    const r=overlay.getBoundingClientRect(); const p=snapPt(v2c({x:e.clientX-r.left,y:e.clientY-r.top}));
    if(!drag) return; const finishedMode = drag.mode; const st=drag.start;
    if(drag.mode==='rect'){ addShape(newRect(st.x,st.y,p.x-st.x,p.y-st.y)); }
    else if(drag.mode==='ellipse'){ addShape(newEllipse(st.x,st.y,p.x-st.x,p.y-st.y)); }
    else if(drag.mode==='line'){ addShape(newLine(st.x,st.y,p.x,p.y)); }
    else if(drag.mode==='pen'){ penPts.push(p); addShape(newPolyline(penPts.slice())); penPts=[]; }
    else if(drag.mode==='dim'){ addShape(newDim(st.x,st.y,p.x,p.y)); }
    // wall completes with Enter; mouse-up doesn't finalize
    drag=null;
    if(finishedMode==='move') markSceneChanged();
  });

  function onDrag(p){
    if(!drag) return; const st=drag.start;
    if(drag.mode==='move' && state.selection){
      const s=shapeById(state.selection); const o=drag.orig; const dx=p.x-st.x, dy=p.y-st.y;
      switch(o.type){
        case 'rect': case 'ellipse': s.x=o.x+dx; s.y=o.y+dy; break;
        case 'line': s.x1=o.x1+dx; s.y1=o.y1+dy; s.x2=o.x2+dx; s.y2=o.y2+dy; break;
        case 'poly': s.pts=o.pts.map(pt=>({x:pt.x+dx,y:pt.y+dy})); break;
        case 'text': s.x=o.x+dx; s.y=o.y+dy; break;
        case 'dim':
          s.x1=o.x1+dx; s.y1=o.y1+dy; s.x2=o.x2+dx; s.y2=o.y2+dy;
          s.label=`${toMM(Math.hypot(s.x2-s.x1,s.y2-s.y1)).toFixed(0)} ${state.units}`; break;
        case 'wall': s.pts=o.pts.map(pt=>({x:pt.x+dx,y:pt.y+dy})); break;
      }
      render(); if3D(build3D);
    } else {
      octx.clearRect(0,0,W,H); octx.save(); octx.setLineDash([4,4]); octx.strokeStyle='#7c9eff';
      if(drag.mode==='rect'){ const a=c2v(st), b=c2v(p); octx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y); }
      if(drag.mode==='ellipse'){ const a=c2v(st), b=c2v(p); octx.beginPath(); octx.ellipse((a.x+b.x)/2,(a.y+b.y)/2,Math.abs(b.x-a.x)/2,Math.abs(b.y-a.y)/2,0,0,Math.PI*2); octx.stroke(); }
      if(drag.mode==='line' || drag.mode==='dim'){ const a=c2v(st), b=c2v(p); octx.beginPath(); octx.moveTo(a.x,a.y); octx.lineTo(b.x,b.y); octx.stroke(); }
      if(drag.mode==='pen'){ const a=c2v(penPts[0]); octx.beginPath(); octx.moveTo(a.x,a.y); for(let i=1;i<penPts.length;i++){ const q=c2v(penPts[i]); octx.lineTo(q.x,q.y); } const b=c2v(p); octx.lineTo(b.x,b.y); octx.stroke(); }
      if(drag.mode==='wall' && penPts.length){
        const a=c2v(penPts[0]); octx.beginPath(); octx.moveTo(a.x,a.y);
        for(let i=1;i<penPts.length;i++){ const q=c2v(penPts[i]); octx.lineTo(q.x,q.y); }
        const b=c2v(p); octx.lineTo(b.x,b.y); octx.stroke();
      }
      octx.restore();
    }
  }

  // Finish wall on Enter
  window.addEventListener('keydown', (e)=>{
    if(state.tool==='wall' && (e.key==='Enter' || e.key==='Return')){
      if(penPts.length>=2){
        const s=newWall(penPts.slice(), +($('wallThick').value||100), +($('wallHeight').value||2700));
        addShape(s);
      }
      penPts=[]; render(); if3D(build3D);
    }
    if(e.key==='g'||e.key==='G'){ state.showGrid=!state.showGrid; drawGrid(); }
    if(e.key==='Delete'){
      if(state.selection){
        const i=shapes().findIndex(s=>s.id===state.selection);
        if(i>=0){ shapes().splice(i,1); state.selection=null; markSceneChanged(); render(); if3D(build3D); }
      }
    }
  }, {passive:true});

  // ---------- Add / Save helpers ----------
  function addShape(s){
    shapes().push(s);
    if(s.type==='wall') mergeWallJoints(s);
    selectById(s.id);
    markSceneChanged();
    render(); if3D(build3D);
  }

  function mergeWallJoints(s, tol=toPX(5)){
    const eps2=tol*tol;
    const others=shapes().filter(x=>x.type==='wall' && x.id!==s.id);
    function snapPoint(pt){
      for(const w of others){
        const P=w.pts; if(!P||P.length<1) continue;
        const cand=[P[0], P[P.length-1]];
        for(const c of cand){
          const dx=pt.x-c.x, dy=pt.y-c.y;
          if(dx*dx+dy*dy<=eps2){ pt.x=c.x; pt.y=c.y; return; }
        }
      }
    }
    if(s.pts?.length){ snapPoint(s.pts[0]); snapPoint(s.pts[s.pts.length-1]); }
  }

  function exportSVG(){
    const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
    const items = shapes().map(s=>{
      const stroke=s.stroke||'#fff', fill=(s.fill&&s.fill!=='#00000000')?s.fill:'none', sw=s.strokeW||2;
      switch(s.type){
        case 'rect': return `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" stroke="${stroke}" fill="${fill}" stroke-width="${sw}"/>`;
        case 'ellipse': return `<ellipse cx="${s.x+s.w/2}" cy="${s.y+s.h/2}" rx="${Math.abs(s.w/2)}" ry="${Math.abs(s.h/2)}" stroke="${stroke}" fill="${fill}" stroke-width="${sw}"/>`;
        case 'line': return `<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${stroke}" stroke-width="${sw}"/>`;
        case 'poly':{
          const d=['M', s.pts[0].x, s.pts[0].y];
          for(let i=1;i<s.pts.length;i++){ d.push('L', s.pts[i].x, s.pts[i].y); }
          if(s.closed) d.push('Z');
          return `<path d="${d.join(' ')}" stroke="${stroke}" fill="${fill}" stroke-width="${sw}"/>`;
        }
        case 'text': return `<text x="${s.x}" y="${s.y}" font-family="Inter" font-size="${s.size||16}" fill="${stroke}">${esc(s.text||'')}</text>`;
        case 'dim': return `<!-- dimension omitted -->`;
        case 'wall': {
          // export centerline
          const d=['M', s.pts[0].x, s.pts[0].y];
          for(let i=1;i<s.pts.length;i++) d.push('L', s.pts[i].x, s.pts[i].y);
          return `<path d="${d.join(' ')}" stroke="${stroke}" fill="none" stroke-width="${sw}"/>`;
        }
        default: return '';
      }
    }).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${items}</svg>`;
  }

  // ---------- 3D Preview ----------
  $('toggle3d').onclick=()=>{
    const entering=!appEl.classList.contains('show3d');
    appEl.classList.toggle('show3d');
    if(entering){ if(!renderer) init3D(); build3D(); on3DResize(); }
    else { resize(); }
  };
  window.addEventListener('resize', ()=>{ if(appEl.classList.contains('show3d')) on3DResize(); else resize(); });

  function init3D(){
    renderer = new THREE.WebGLRenderer({ canvas: threeCanvas, antialias:true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio||1));
    renderer.localClippingEnabled = true;

    const rect = threeWrap.getBoundingClientRect();
    renderer.setSize(rect.width, rect.height, false);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050712);

    camera = new THREE.PerspectiveCamera(50, rect.width/rect.height, 0.1, 100000);
    camera.position.set(1000,800,1000);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0,0,0);
    controls.update();

    const dl = new THREE.DirectionalLight(0xffffff, 1.1);
    dl.position.set(500,800,400);
    scene.add(dl);
    scene.add(new THREE.AmbientLight(0x666666));

    const grid = new THREE.GridHelper(4000, 40, 0x334, 0x223);
    grid.position.set(0, -1, 0);
    scene.add(grid);

    animate3D();
  }
  function animate3D(){ if(!renderer) return; animId=requestAnimationFrame(animate3D); renderer.render(scene,camera); }
  function on3DResize(){
    if(!renderer||!camera) return;
    const r=threeWrap.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect=r.width/r.height;
    camera.updateProjectionMatrix();
  }
  function if3D(fn){ if(appEl.classList.contains('show3d')) fn(); }

  // Section cut slider
  $('sectionCut').oninput=()=>{
    const mm = +$('sectionCut').value || 0;
    const y = toPX(mm);
    clipPlane = new THREE.Plane(new THREE.Vector3(0,-1,0), y); // keep Y >= y
    if3D(build3D);
  };

  function build3D(){
    if(!scene) return;

    // keep only lights & helpers
    scene.children = scene.children.filter(o => o.isLight || o.type === 'GridHelper');

    const mat = new THREE.MeshStandardMaterial({
      color:0x7c9eff, metalness:.15, roughness:.6,
      clippingPlanes: clipPlane ? [clipPlane] : []
    });

    const layerBy = new Map(state.layers.map(l=>[l.id,l]));
    for(const s of shapes()){
      const ly=layerBy.get(s.layer);
      if(!ly || ly.visible===false) continue;

      const depthPx = toPX(ly.extrude||0);

      if(s.type==='rect'){
        if(depthPx<=0) continue;
        const sh=new THREE.Shape();
        sh.moveTo(s.x, s.y);
        sh.lineTo(s.x+s.w, s.y);
        sh.lineTo(s.x+s.w, s.y+s.h);
        sh.lineTo(s.x, s.y+s.h);
        sh.closePath();
        const geom=new THREE.ExtrudeGeometry(sh,{depth:depthPx, bevelEnabled:false});
        geom.translate(-W/2,-H/2,0);
        const mesh=new THREE.Mesh(geom,mat);
        mesh.rotation.x=-Math.PI/2; mesh.position.set(0,depthPx/2,0);
        scene.add(mesh);
        continue;
      }

      if(s.type==='ellipse'){
        if(depthPx<=0) continue;
        const rx=Math.abs(s.w/2), ry=Math.abs(s.h/2);
        const cx=s.x+rx, cy=s.y+ry;
        const sh=new THREE.Shape();
        const seg=96;
        for(let i=0;i<=seg;i++){
          const t=(i/seg)*Math.PI*2;
          const x=cx+rx*Math.cos(t), y=cy+ry*Math.sin(t);
          if(i===0) sh.moveTo(x,y); else sh.lineTo(x,y);
        }
        sh.closePath();
        const geom=new THREE.ExtrudeGeometry(sh,{depth:depthPx, bevelEnabled:false});
        geom.translate(-W/2,-H/2,0);
        const mesh=new THREE.Mesh(geom,mat);
        mesh.rotation.x=-Math.PI/2; mesh.position.set(0,depthPx/2,0);
        scene.add(mesh);
        continue;
      }

      if(s.type==='poly'){
        if(depthPx<=0) continue;
        const closed = s.closed || isClosedPoly(s.pts,2);
        if(closed){
          const sh=new THREE.Shape();
          sh.moveTo(s.pts[0].x, s.pts[0].y);
          for(let i=1;i<s.pts.length;i++) sh.lineTo(s.pts[i].x,s.pts[i].y);
          sh.closePath();
          const geom=new THREE.ExtrudeGeometry(sh,{depth:depthPx, bevelEnabled:false});
          geom.translate(-W/2,-H/2,0);
          const mesh=new THREE.Mesh(geom,mat);
          mesh.rotation.x=-Math.PI/2; mesh.position.set(0,depthPx/2,0);
          scene.add(mesh);
        } else {
          // open poly → wall-like boxes using layer extrude as height
          for(let i=1;i<s.pts.length;i++){
            const a=s.pts[i-1], b=s.pts[i];
            const len=Math.hypot(b.x-a.x,b.y-a.y); if(len<0.5) continue;
            const geom=new THREE.BoxGeometry(len, depthPx, toPX(100));
            geom.translate(len/2, depthPx/2, 0);
            const mesh=new THREE.Mesh(geom,mat);
            const ang=Math.atan2(b.y-a.y,b.x-a.x);
            mesh.rotation.y=-ang;
            const cx=a.x-W/2, cz=a.y-H/2;
            mesh.position.set(cx, 0, cz);
            scene.add(mesh);
          }
        }
        continue;
      }

      if(s.type==='line'){
        if(depthPx<=0) continue;
        const len=Math.hypot(s.x2-s.x1,s.y2-s.y1); if(len<0.5) continue;
        const geom=new THREE.BoxGeometry(len, depthPx, toPX(100));
        geom.translate(len/2, depthPx/2, 0);
        const mesh=new THREE.Mesh(geom,mat);
        const ang=Math.atan2(s.y2-s.y1,s.x2-s.x1);
        mesh.rotation.y=-ang;
        const cx=s.x1-W/2, cz=s.y1-H/2;
        mesh.position.set(cx,0,cz);
        scene.add(mesh);
        continue;
      }

      if(s.type==='wall'){
        const height = s.h || toPX(2700);
        const t = s.thick || toPX(100);
        for(let i=1;i<s.pts.length;i++){
          const a=s.pts[i-1], b=s.pts[i];
          const len=Math.hypot(b.x-a.x,b.y-a.y); if(len<0.5) continue;
          const geom=new THREE.BoxGeometry(len, height, t);
          geom.translate(len/2, height/2, 0);
          const mesh=new THREE.Mesh(geom,mat);
          const ang=Math.atan2(b.y-a.y,b.x-a.x);
          mesh.rotation.y=-ang;
          const cx=a.x-W/2, cz=a.y-H/2;
          mesh.position.set(cx,0,cz);
          scene.add(mesh);
        }
        continue;
      }
    }

    // Fit camera if meshes exist
    const meshes=scene.children.filter(o=>o.isMesh);
    if(meshes.length){
      const box=new THREE.Box3(); for(const m of meshes) box.expandByObject(m);
      const size=new THREE.Vector3(); box.getSize(size);
      const center=new THREE.Vector3(); box.getCenter(center);
      controls.target.copy(center); controls.update();
      const maxSize=Math.max(size.x,size.y,size.z);
      const fitDist=maxSize*1.6;
      camera.position.set(center.x+fitDist, center.y+fitDist, center.z+fitDist);
      camera.near=Math.max(0.1, maxSize/1000);
      camera.far=Math.max(10000, maxSize*10);
      camera.updateProjectionMatrix();
    }
  }

  // ---------- Mouse wheel zoom (2D) ----------
  wrap.addEventListener('wheel', (e)=>{
    e.preventDefault();
    const z=(Math.sign(e.deltaY)>0)?0.9:1.1;
    const rect=wrap.getBoundingClientRect();
    const mouse={x:e.clientX-rect.left, y:e.clientY-rect.top};
    const before=v2c(mouse);
    view.k=Math.max(0.02, Math.min(32, view.k*z));
    const after=c2v(before);
    view.x += mouse.x - after.x;
    view.y += mouse.y - after.y;
    drawGrid(); render(); if3D(build3D);
  }, {passive:false});

  // ---------- Status ----------
  function status(t){ if(statusEl) statusEl.textContent=t; }

  // ---------- Boot ----------
  window.addEventListener('resize', ()=>{ resize(); }, {passive:true});

  // Units buttons
  const units=['mm','cm','m']; const unitSeg=$('unitSeg');
  units.forEach(u=>{
    const b=document.createElement('button'); b.className='btn'; b.textContent=u;
    b.onclick=()=>{ state.units=u; [...unitSeg.children].forEach(x=>x.classList.remove('active')); b.classList.add('active'); status(`Units: ${u}`) };
    if(u==='mm') b.classList.add('active'); unitSeg.appendChild(b);
  });

  // Minimal file ops
  $('saveBtn').onclick=()=>{ const blob=new Blob([JSON.stringify(state)],{type:'application/json'}); downloadBlob(blob,'arcskt_project.json'); }
  $('openBtn').onclick=()=>$('fileOpen').click();
  $('fileOpen').onchange=(e)=>{ const f=e.target.files[0]; if(!f) return; const rd=new FileReader(); rd.onload=()=>{ const obj=JSON.parse(rd.result); Object.assign(state,obj); markSceneChanged(); refreshLayers(); resize(); if3D(build3D); }; rd.readAsText(f); }
  $('exportSvgbBtn').onclick=()=>{ const svg=exportSVG(); const blob=new Blob([svg],{type:'image/svg+xml'}); downloadBlob(blob,'export.svg'); }
  $('exportPngBtn').onclick=()=>{ art.toBlob(b=>downloadBlob(b,'export.png')); }
  $('newBtn').onclick=()=>{ if(confirm('Start a new project? Unsaved changes will be lost.')){ Object.assign(state,{units:'mm', scale:2, grid:100, showGrid:true, snap:true, onion:false, tool:'select', stroke:'#e7e9ff', fill:'#00000000', strokeW:2, closePen:false, layers:[{id:uid(),name:'Layer 1',visible:true,locked:false,extrude:0}], activeLayerIdx:0, frames:[{id:uid(),name:'F1',shapes:[]}], activeFrame:0, fps:12, selection:null, hoverId:null}); markSceneChanged(); refreshLayers(); resize(); if3D(build3D); } }
  physicsRecalcBtn?.addEventListener('click', ()=> schedulePhysicsEval(true));

  function downloadBlob(blob, filename){
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename; a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href), 1000);
  }

  // Phase 2: 3D tool handlers
// ---- Phase 2: 3D tool handlers (clean) ----
const q = (id) => document.getElementById(id);

let selected3d = null;
let current3dTool = 'select';
let tcontrols = null;

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function ensureTransformControls() {
  if (!TransformControls || !renderer || !camera || !scene) return;
  if (tcontrols) return;

  tcontrols = new TransformControls(camera, renderer.domElement);
  tcontrols.setSize(0.9);
  tcontrols.setSpace('world');      // world space is nicer for buildings
  tcontrols.setMode('translate');   // default to move

  // Disable orbit while dragging gizmo
  tcontrols.addEventListener('dragging-changed', (e) => {
    if (controls) controls.enabled = !e.value;
  });

  scene.add(tcontrols);
}

function set3dTool(mode) {
  // mode must be exactly: 'select' | 'move' | 'rotate' | 'scale'
  current3dTool = mode;

  // UI state (highlight the active button)
  document.querySelectorAll('.three-tools .btn')?.forEach(b => b.classList.remove('active'));
  q(mode === 'move'   ? 'tool3dMove'
    : mode === 'rotate' ? 'tool3dRotate'
    : mode === 'scale'  ? 'tool3dScale'
    : 'tool3dSelect'
  )?.classList.add('active');

  ensureTransformControls();
  if (!tcontrols) return;

  if (mode === 'select') {
    tcontrols.detach();
  } else {
    tcontrols.setMode(mode === 'move' ? 'translate'
                       : mode === 'rotate' ? 'rotate'
                       : 'scale');
    // attach to current selection if there is one
    if (selected3d) tcontrols.attach(selected3d);
  }
}

function pick3D(event) {
  if (!scene || !camera) return;
  if (tcontrols?.dragging) return; // let gizmo consume the drag

  const rect = threeCanvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);

  // pick only actual meshes (ignore helpers/controls)
  const pickables = scene.children.filter(o => o.isMesh && o.visible !== false);
  const hit = raycaster.intersectObjects(pickables, true)[0];

  if (hit) {
    selected3d = hit.object;
    if (current3dTool !== 'select') {
      ensureTransformControls();
      tcontrols?.attach(selected3d);
    }
  } else {
    selected3d = null;
    tcontrols?.detach();
  }
}

// Buttons
q('btnAddCube')?.addEventListener('click', () => {
  if (!scene) return;
  ensureTransformControls();

  const geom = new THREE.BoxGeometry(1000, 1000, 1000);
  const mat  = new THREE.MeshStandardMaterial({ color: 0x88ccee, metalness: 0.1, roughness: 0.8 });
  const mesh = new THREE.Mesh(geom, mat);

  const tgt = controls ? controls.target : new THREE.Vector3();
  mesh.position.set(tgt.x, tgt.y + 500, tgt.z);
  mesh.userData.primitive = 'cube';

  scene.add(mesh);
  selected3d = mesh;

  // If we're in a transform mode, attach gizmo immediately
  if (current3dTool !== 'select') {
    tcontrols?.attach(mesh);
    tcontrols?.setMode(current3dTool === 'move' ? 'translate'
                       : current3dTool === 'rotate' ? 'rotate'
                       : 'scale');
  }
});

q('tool3dSelect')?.addEventListener('click', () => set3dTool('select'));
q('tool3dMove')  ?.addEventListener('click', () => set3dTool('move'));
q('tool3dRotate')?.addEventListener('click', () => set3dTool('rotate'));
q('tool3dScale') ?.addEventListener('click', () => set3dTool('scale'));

q('tool3dDelete')?.addEventListener('click', () => {
  if (!scene || !selected3d) return;
  tcontrols?.detach();
  scene.remove(selected3d);
  selected3d = null;
});

// Mouse picking inside 3D view
threeCanvas?.addEventListener('pointerdown', (e) => {
  if (!appEl.classList.contains('show3d')) return;
  pick3D(e);
});

// Enter/exit 3D: keep gizmo consistent
const originalToggle = $('toggle3d').onclick;
$('toggle3d').onclick = () => {
  const entering = !appEl.classList.contains('show3d');
  originalToggle?.(); // call your existing handler

  // let init3D/build3D finish
  setTimeout(() => {
    if (entering) {
      ensureTransformControls();
      set3dTool(current3dTool);   // restore mode
      if (selected3d && current3dTool !== 'select') {
        tcontrols?.attach(selected3d);
      }
    } else {
      tcontrols?.detach();
      selected3d = null;
      set3dTool('select');
    }
  }, 0);
};

// ESC clears selection
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    selected3d = null;
    tcontrols?.detach();
    set3dTool('select');
  }
});


// When we enter 3D mode, make sure controls exist and current tool is respected



  function snapshotState(){
    return {
      view: { ...view },
      units: state.units,
      scale: state.scale,
      layers: JSON.parse(JSON.stringify(state.layers)),
      shapes: JSON.parse(JSON.stringify(shapes())),
      physics: physicsReport,
      selection: state.selection,
    };
  }

  function agentAddWall(opts = {}){
    const points = Array.isArray(opts.points) ? opts.points : [];
    if(points.length < 2) return { error:'Need at least two points' };
    const units = opts.units === 'px' ? 'px' : 'mm';
    const ptsPx = points.map(pt => ({
      x: units === 'mm' ? toPX(pt.x || 0) : pt.x,
      y: units === 'mm' ? toPX(pt.y || 0) : pt.y,
    }));
    const wall = newWall(ptsPx, opts.thicknessMm || 100, opts.heightMm || 2700);
    addShape(wall);
    return { id: wall.id };
  }

  function toPxValue(value = 0, units = 'mm'){
    return units === 'px' ? value : toPX(value);
  }

  function agentEnsureLayer(name, extrudeMm = 0){
    if(!name){ return activeLayer(); }
    let layer = state.layers.find(l => l.name === name);
    if(!layer){
      layer = { id: uid(), name, visible: true, locked: false, extrude: toPX(extrudeMm) };
      state.layers.push(layer);
      state.activeLayerIdx = state.layers.length - 1;
      refreshLayers();
    }
    return layer;
  }

  function agentSetLayer(opts = {}){
    const layer = agentEnsureLayer(opts.name || `Layer ${state.layers.length + 1}`, opts.extrudeMm || 0);
    state.activeLayerIdx = state.layers.indexOf(layer);
    refreshLayers();
    return { layerId: layer.id };
  }

  function agentAddRoom(opts = {}){
    const units = opts.units === 'px' ? 'px' : 'mm';
    const layer = agentEnsureLayer(opts.layer, opts.extrudeMm || 0);
    const origin = opts.origin || { x: 0, y: 0 };
    const size = opts.size || { width: 3000, height: 3000 };
    const rect = newRect(
      toPxValue(origin.x, units),
      toPxValue(origin.y, units),
      toPxValue(size.width, units),
      toPxValue(size.height, units)
    );
    rect.layer = layer.id;
    rect.fill = opts.fill || 'rgba(65,83,255,0.12)';
    rect.stroke = opts.stroke || '#5b7bff';
    addShape(rect);
    if(opts.label){
      const text = newText(rect.x + 12, rect.y + 24, opts.label);
      text.layer = layer.id;
      addShape(text);
    }
    return { id: rect.id };
  }

  function agentAddPolyline(opts = {}){
    const pts = Array.isArray(opts.points) ? opts.points : [];
    if(pts.length < 2) return { error: 'Polyline needs two points' };
    const units = opts.units === 'px' ? 'px' : 'mm';
    const layer = agentEnsureLayer(opts.layer, opts.extrudeMm || 0);
    const ptsPx = pts.map(pt => ({ x: toPxValue(pt.x, units), y: toPxValue(pt.y, units) }));
    const poly = newPolyline(ptsPx);
    poly.layer = layer.id;
    poly.closed = Boolean(opts.closed || opts.fill);
    if(opts.stroke) poly.stroke = opts.stroke;
    if(opts.fill) poly.fill = opts.fill;
    addShape(poly);
    return { id: poly.id };
  }

  function agentAddOpening(opts = {}){
    const units = opts.units === 'px' ? 'px' : 'mm';
    const a = opts.start || { x: 0, y: 0 };
    const b = opts.end || { x: 900, y: 0 };
    const layer = agentEnsureLayer(opts.layer, 0);
    const line = newLine(toPxValue(a.x, units), toPxValue(a.y, units), toPxValue(b.x, units), toPxValue(b.y, units));
    line.layer = layer.id;
    line.stroke = opts.stroke || '#ffb347';
    line.strokeW = Math.max(4, opts.width || 4);
    line.meta = { opening: opts.kind || 'door' };
    addShape(line);
    return { id: line.id };
  }

  function agentAddDimension(opts = {}){
    const units = opts.units === 'px' ? 'px' : 'mm';
    const a = opts.start || { x: 0, y: 0 };
    const b = opts.end || { x: 1000, y: 0 };
    const dim = newDim(toPxValue(a.x, units), toPxValue(a.y, units), toPxValue(b.x, units), toPxValue(b.y, units));
    addShape(dim);
    return { id: dim.id };
  }

  function agentRunCommand(name, args = {}){
    const entry = agentCommands[name];
    if(!entry) return { error: `Unknown command ${name}` };
    return entry.fn(args);
  }

  function agentRunScript(steps = []){
    if(!Array.isArray(steps)) return { error: 'Script must be an array' };
    const results = [];
    for(const step of steps){
      if(!step?.cmd){
        results.push({ error: 'Missing cmd' });
        continue;
      }
      results.push(agentRunCommand(step.cmd, step.args || {}));
    }
    return results;
  }

  let bridgeSocket = null;

  function sanitizeSessionId(value){
    if(!value) return 'default';
    return String(value).replace(/[^A-Za-z0-9_\-:]/g, '_').slice(0, 64) || 'default';
  }

  function setupSocketBridge(){
    if (typeof window === 'undefined' || typeof window.io !== 'function' || bridgeSocket) {
      return;
    }
    const params = new URLSearchParams(window.location.search || '');
    const cfg = window.arcSketchBridgeConfig || {};
    const sessionRaw = cfg.session || params.get('session') || (cfg.projectId ? `proj:${cfg.projectId}` : (params.get('project') ? `proj:${params.get('project')}` : null));
    const sessionId = sanitizeSessionId(sessionRaw || 'default');
    const meta = {
      session_id: sessionId,
      user: cfg.user || params.get('user') || 'ArcSketch Agent',
      wallet: cfg.wallet || params.get('wallet') || '',
      token: cfg.token || params.get('token') || '',
    };
    bridgeSocket = window.io(cfg.socketUrl || undefined, cfg.socketOptions || {});

    const emitScriptResult = (reqId, result) => {
      if (!reqId || !bridgeSocket) return;
      const issues = window.arcSketchAPI?.issues ? window.arcSketchAPI.issues() : [];
      bridgeSocket.emit('arcsketch:script:result', {
        req_id: reqId,
        session_id: sessionId,
        result,
        issues,
      });
    };

    const emitSnapshotResult = (reqId) => {
      if (!reqId || !bridgeSocket) return;
      const snap = snapshotState();
      bridgeSocket.emit('arcsketch:snapshot:result', {
        req_id: reqId,
        session_id: sessionId,
        snapshot: snap,
      });
    };

    bridgeSocket.on('connect', () => {
      bridgeSocket.emit('arcsketch:join', meta);
    });

    bridgeSocket.on('arcsketch:apply', (payload = {}) => {
      const reqId = payload.req_id;
      try {
        const steps = Array.isArray(payload.steps) ? payload.steps : [];
        const result = agentRunScript(steps);
        schedulePhysicsEval(true);
        emitScriptResult(reqId, result);
      } catch (err) {
        emitScriptResult(reqId, { error: err?.message || String(err) });
      }
    });

    bridgeSocket.on('arcsketch:snapshot:request', (payload = {}) => {
      emitSnapshotResult(payload.req_id);
    });

    bridgeSocket.on('arcsketch:error', (msg) => {
      console.warn('[ArcSketch bridge]', msg);
    });

    if (window.arcSketchAPI) {
      window.arcSketchAPI.socket = bridgeSocket;
    }
  }

  const agentCommands = {
    addWall: { desc: 'Add a wall polyline (points array)', fn: agentAddWall },
    addRoom: { desc: 'Axis-aligned room rectangle with optional label', fn: agentAddRoom },
    addPolyline: { desc: 'Generic polyline/polygon', fn: agentAddPolyline },
    addOpening: { desc: 'Door/window placeholder along a segment', fn: agentAddOpening },
    addDimension: { desc: 'Dimension marker between two points', fn: agentAddDimension },
    setLayer: { desc: 'Create/select a layer with optional extrusion', fn: agentSetLayer },
  };

  if(typeof window !== 'undefined'){
    window.arcSketchAPI = {
      version: '0.2-alpha',
      snapshot: snapshotState,
      run: agentRunCommand,
      script: agentRunScript,
      commands: Object.fromEntries(Object.entries(agentCommands).map(([k,v]) => [k, v.desc])),
      addWall: agentAddWall,
      addRoom: agentAddRoom,
      addPolyline: agentAddPolyline,
      addOpening: agentAddOpening,
      addDimension: agentAddDimension,
      setLayer: agentSetLayer,
      runPhysics: () => {
        schedulePhysicsEval(true);
        return physicsReport;
      },
      issues: () => Array.from(physicsIssues.values()),
    };
    setupSocketBridge();
  }

  // Initial boot
  refreshLayers(); refreshFrames(); resize();
  schedulePhysicsEval(true);
  status('Tip: draw a closed Poly for floor area, use Wall tool for walls, set Layer ? Extrude to lift solids, and try the Section slider.');
}
