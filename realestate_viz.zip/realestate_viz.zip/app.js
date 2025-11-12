const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({canvas, antialias:true});
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf4f6f9);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth/window.innerHeight, 0.1, 1000);
camera.position.set(12, 12, 12);

const controls = new THREE.OrbitControls(camera, renderer.domElement);

// ground
const g = new THREE.GridHelper(50, 50, 0x999999, 0xdddddd);
scene.add(g);

// simple sunlight
const light = new THREE.DirectionalLight(0xffffff, 1.0); light.position.set(5,10,7);
scene.add(light); scene.add(new THREE.AmbientLight(0xffffff, 0.35));

// generate N plots (lots) as boxes with random heights (floors)
const plots = [];
const N = 16;
for (let i=0;i<N;i++){
  const size = 1 + Math.random()*1.2;
  const h = 0.5 + Math.random()*4;
  const geo = new THREE.BoxGeometry(size, h, size);
  const mat = new THREE.MeshStandardMaterial({color: new THREE.Color(`hsl(${Math.random()*360},60%,65%)`)});
  const m = new THREE.Mesh(geo, mat);
  const x = (i%4)*3 - 4.5; const z = Math.floor(i/4)*3 - 4.5;
  m.position.set(x, h/2, z);
  m.userData = {lotId: i+1, floors: Math.round(h)};
  scene.add(m); plots.push(m);
}

// hover pick
const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2();
let last = null;
function onMove(e){
  const r = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - r.left)/r.width)*2-1;
  mouse.y = -((e.clientY - r.top)/r.height)*2+1;
}
renderer.domElement.addEventListener('mousemove', onMove);
function pick(){
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects(plots);
  if (hits[0]){
    if (last) last.material.emissive = new THREE.Color(0x000000);
    last = hits[0].object;
    last.material.emissive = new THREE.Color(0x222222);
    renderer.domElement.style.cursor = 'pointer';
  } else {
    if (last) last.material.emissive = new THREE.Color(0x000000);
    last = null; renderer.domElement.style.cursor = 'default';
  }
}

window.addEventListener('resize', ()=>{
  camera.aspect = window.innerWidth/window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function animate(){
  requestAnimationFrame(animate);
  pick();
  renderer.render(scene, camera);
}
animate();
