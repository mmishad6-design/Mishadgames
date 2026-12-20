import {useEffect,useRef,useState} from "react";
import * as THREE from "three";
import {BASE_SPOTS,BASES,COLORS,HOME_LANES,SAFE,START,TRACK,tokenPosition,type Color,type Player} from "./game";

type Props={
 players:Player[];turn:number;choices:number[];dice:number|null;lastDice:number|null;
 rolling:boolean;canRoll:boolean;onRoll:()=>void;onMove:(index:number)=>void;
 animatedToken:{playerIndex:number;tokenIndex:number;pos:[number,number]}|null;captureFx:{pos:[number,number];key:number}|null;captureGhosts:{color:Color;pos:[number,number];spin:number}[];onSwitchTo2D:()=>void;
};
// Reference look (user-supplied picture, 2026-12-20): near top-down camera
// with only a slight tilt, board square-on and filling the frame; cream
// slab inside a thick shiny gold frame; thick coloured home-tray rims with
// cream panels and round wells; glossy disc tokens in the wells; the
// selectable token rises as a taller pawn with a bright gold glow ring;
// flat white path tiles; glossy centre triangles; deep navy backdrop with
// a warm pool of light under the board. Saturated colours are local to the
// 3D board so the 2D board palette is untouched.
const SAT:Record<Color,string>={red:"#e8112d",green:"#00a651",yellow:"#ffb800",blue:"#0066e0"};
const CREAM="#fdf6e0",IVORY="#fffdf4",GOLD="#e8b93c";
// One real die, modelled once: opposite faces add up to 7 (1↔6, 2↔5, 3↔4)
// and the 1-2-3 corner is right-handed (with 1 on top and 2 facing you,
// 3 is on the right). The cube is built with these fixed faces and then
// rotated so the rolled value ends up on TOP — the side faces are never
// picked per value, so they can never repeat or disagree.
type DieFace="py"|"ny"|"pz"|"nz"|"px"|"nx";
const DIE_FACE_VALUE:Record<DieFace,number>={py:1,ny:6,pz:2,nz:5,px:3,nx:4};
// Euler rotation (three.js XYZ order) that brings each value to the top:
// 1 is already on top, 2/5 tip around X, 3/4 roll around Z, 6 flips over.
const TOP_ROTATION:Record<number,[number,number,number]>={1:[0,0,0],2:[-Math.PI/2,0,0],3:[0,0,Math.PI/2],4:[0,0,-Math.PI/2],5:[Math.PI/2,0,0],6:[Math.PI,0,0]};
const darken=(hex:string,factor:number)=>new THREE.Color(hex).multiplyScalar(factor);
// Glossy clearcoat materials, cached: the board rebuilds dozens of
// identical tiles and a fresh material per tile wastes GPU programs.
const matCache=new Map<string,THREE.MeshPhysicalMaterial>();
const mat=(color:string,roughness=.32,metalness=.04,clearcoat=.85)=>{
 const key=color+"|"+roughness+"|"+metalness+"|"+clearcoat;
 let m=matCache.get(key);
 if(!m){m=new THREE.MeshPhysicalMaterial({color,roughness,metalness,clearcoat,clearcoatRoughness:.22});matCache.set(key,m);}
 return m;
};
const goldMat=()=>mat(GOLD,.16,.95,.6);
function roundedRectShape(w:number,d:number,r:number){
 const s=new THREE.Shape(),x=-w/2,y=-d/2;
 s.moveTo(x+r,y);s.lineTo(x+w-r,y);s.quadraticCurveTo(x+w,y,x+w,y+r);
 s.lineTo(x+w,y+d-r);s.quadraticCurveTo(x+w,y+d,x+w-r,y+d);
 s.lineTo(x+r,y+d);s.quadraticCurveTo(x,y+d,x,y+d-r);
 s.lineTo(x,y+r);s.quadraticCurveTo(x,y,x+r,y);
 return s;
}
// Flat rounded slab whose TOP sits at yTop. Extruded shape (x,y) lands on
// the board as world (x,-y) after the -90° X rotation; slabs are symmetric
// so the mirror does not matter.
function addSlab(parent:THREE.Group,x:number,yTop:number,z:number,w:number,d:number,h:number,r:number,material:THREE.Material){
 const geo=new THREE.ExtrudeGeometry(roundedRectShape(w,d,Math.min(r,w/2,d/2)),{depth:Math.max(h-.04,.02),bevelEnabled:true,bevelThickness:.02,bevelSize:.02,bevelSegments:2,curveSegments:10});
 geo.rotateX(-Math.PI/2);
 const mesh=new THREE.Mesh(geo,material);
 mesh.position.set(x,yTop-h,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
}
function addBox(parent:THREE.Group,x:number,y:number,z:number,w:number,h:number,d:number,material:THREE.Material){
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
 mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
}
function addDisc(parent:THREE.Group,x:number,y:number,z:number,r:number,depth:number,material:THREE.Material){
 const mesh=new THREE.Mesh(new THREE.CylinderGeometry(r,r,depth,36),material);
 mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
}
function addTriangle(parent:THREE.Group,points:[number,number][],color:string){
 const shape=new THREE.Shape();shape.moveTo(points[0][0],points[0][1]);for(let i=1;i<points.length;i++)shape.lineTo(points[i][0],points[i][1]);shape.closePath();
 const geo=new THREE.ExtrudeGeometry(shape,{depth:.1,bevelEnabled:true,bevelThickness:.03,bevelSize:.03,bevelSegments:2});
 geo.rotateX(-Math.PI/2);
 const mesh=new THREE.Mesh(geo,mat(color,.18,.05,1));
 mesh.position.y=.34;mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);
}
function addStar(parent:THREE.Group,x:number,y:number,z:number){
 const shape=new THREE.Shape();
 for(let i=0;i<10;i++){const r=i%2===0?.3:.13;const a=(i/10)*Math.PI*2-Math.PI/2;const px=Math.cos(a)*r,py=Math.sin(a)*r;if(i===0)shape.moveTo(px,py);else shape.lineTo(px,py);}
 shape.closePath();
 const mesh=new THREE.Mesh(new THREE.ShapeGeometry(shape),new THREE.MeshBasicMaterial({color:"#e8a812",side:THREE.DoubleSide}));
 mesh.rotation.x=-Math.PI/2;mesh.position.set(x,y,z);parent.add(mesh);
}
const TILE_TOP=.46;
function addTile(parent:THREE.Group,x:number,z:number,color:string,safe=false){
 addSlab(parent,x,TILE_TOP,z,.92,.92,.14,.09,mat(color,.3,.02,.7));
 if(safe)addStar(parent,x,TILE_TOP+.015,z);
}
function buildBoard(group:THREE.Group){
 // Thick shiny gold frame: gold base slab, cream slab inset on top so a
 // wide gold border shows all round, thin gold inner trim line.
 addSlab(group,0,.10,0,16.5,16.5,.62,.95,goldMat());
 addSlab(group,0,-.34,0,16.1,16.1,.3,.85,mat("#a97e1e",.24,.92,.5));
 addSlab(group,0,.34,0,15.45,15.45,.3,.7,mat(CREAM,.38,.02,.55));
 for(const s of [-1,1]){
  addBox(group,0,.36,s*7.66,15.4,.07,.1,goldMat());
  addBox(group,s*7.66,.36,0,.1,.07,15.4,goldMat());
 }
 // Home trays: thick coloured rim, cream inner panel, round wells.
 for(const color of COLORS){
  const base=BASES[color],cx=base.x-4.5,cz=base.y-4.5;
  addSlab(group,cx,.58,cz,5.95,5.95,.26,.85,mat(SAT[color],.26,.05,.95));
  addSlab(group,cx,.62,cz,4.95,4.95,.16,.65,mat(IVORY,.36,.02,.6));
  for(const [sx,sy] of BASE_SPOTS[color]){
   const px=sx-7.5,pz=sy-7.5;
   // Well: shallow cream hollow with a coloured rim ring.
   addDisc(group,px,.60,pz,.40,.07,mat("#eadfc2",.55,.01,.3));
   const rim=new THREE.Mesh(new THREE.TorusGeometry(.385,.05,14,40),mat(darken(SAT[color],.82).getStyle(),.26,.05,.9));
   rim.rotation.x=Math.PI/2;rim.position.set(px,.635,pz);rim.castShadow=true;rim.receiveShadow=true;group.add(rim);
  }
 }
 // Shared 52-cell track: flat white tiles, coloured start tiles.
 for(let i=0;i<TRACK.length;i++){
  const [x,z]=TRACK[i],safe=SAFE.has(i),start=Object.entries(START).find(([,v])=>v===i)?.[0] as Color|undefined;
  addTile(group,x-7,z-7,start?SAT[start]:IVORY,safe&&!start);
 }
 // Private six-cell home lanes, saturated like the reference.
 for(const color of COLORS)for(const [x,z] of HOME_LANES[color])addTile(group,x-7,z-7,SAT[color]);
 // Centre: gold plate, four glossy triangles meeting at a point.
 // Shape (x,y) lands as world (x,-y): base on shape y=+1.5 is NORTH.
 // Red west, green north, yellow east, blue south (HOME_LANES / 2D board).
 addSlab(group,0,.44,0,3.3,3.3,.14,.18,goldMat());
 addTriangle(group,[[-1.5,-1.5],[1.5,-1.5],[0,0]],SAT.blue);
 addTriangle(group,[[1.5,-1.5],[1.5,1.5],[0,0]],SAT.yellow);
 addTriangle(group,[[1.5,1.5],[-1.5,1.5],[0,0]],SAT.green);
 addTriangle(group,[[-1.5,1.5],[-1.5,-1.5],[0,0]],SAT.red);
 for(const angle of [Math.PI/4,3*Math.PI/4,5*Math.PI/4,7*Math.PI/4]){
  const strip=addBox(group,Math.cos(angle)*1.04,.5,Math.sin(angle)*1.04,2.05,.045,.07,goldMat());
  strip.rotation.y=-angle;
 }
}
// Token: glossy disc/puck at rest (reference wells); when selectable it
// rises into the taller pawn with a bright gold glow ring at its base.
// Both bodies live in the group and toggle, because tokens are reused
// between turns and legal moves change.
function updateTokenHighlight(token:THREE.Group,selectable:boolean){
 const disc=token.userData.disc as THREE.Group,pawn=token.userData.pawn as THREE.Group,hl=token.userData.hl as THREE.Group;
 disc.visible=!selectable;pawn.visible=selectable;hl.visible=selectable;
}
function makeToken(parent:THREE.Group,color:Color,index:number,x:number,z:number,selectable:boolean,onClick:()=>void){
 const token=new THREE.Group();token.position.set(x,.62,z);token.userData={kind:"token",index,onClick};
 const body=mat(SAT[color],.17,.06,1),dark=mat(darken(SAT[color],.62).getStyle(),.24,.05,.9);
 // Disc / puck body.
 const disc=new THREE.Group();
 const puck=new THREE.Mesh(new THREE.CylinderGeometry(.32,.35,.2,36),dark);puck.position.y=.1;puck.castShadow=true;disc.add(puck);
 const dome=new THREE.Mesh(new THREE.SphereGeometry(.30,32,20),body);dome.scale.y=.55;dome.position.y=.2;dome.castShadow=true;disc.add(dome);
 const discGlint=new THREE.Mesh(new THREE.SphereGeometry(.07,12,10),new THREE.MeshBasicMaterial({color:"#ffffff"}));
 discGlint.position.set(-.11,.34,-.13);disc.add(discGlint);
 token.add(disc);
 // Taller pawn body (selectable state).
 const pawn=new THREE.Group();
 const base=new THREE.Mesh(new THREE.CylinderGeometry(.30,.36,.16,36),dark);base.position.y=.08;base.castShadow=true;pawn.add(base);
 const stem=new THREE.Mesh(new THREE.CylinderGeometry(.13,.27,.52,32),body);stem.position.y=.42;stem.castShadow=true;pawn.add(stem);
 const collar=new THREE.Mesh(new THREE.TorusGeometry(.17,.05,14,36),body);collar.rotation.x=Math.PI/2;collar.position.y=.66;collar.castShadow=true;pawn.add(collar);
 const head=new THREE.Mesh(new THREE.SphereGeometry(.21,28,22),body);head.position.y=.88;head.castShadow=true;pawn.add(head);
 const glint=new THREE.Mesh(new THREE.SphereGeometry(.06,12,10),new THREE.MeshBasicMaterial({color:"#ffffff"}));
 glint.position.set(-.08,1.0,-.13);pawn.add(glint);
 token.add(pawn);
 // Bright gold glow ring + soft halo disc under the pawn.
 const hl=new THREE.Group();
 const ring=new THREE.Mesh(new THREE.TorusGeometry(.44,.045,14,48),new THREE.MeshBasicMaterial({color:"#ffd94d"}));
 ring.rotation.x=Math.PI/2;ring.position.y=.03;hl.add(ring);
 const halo=new THREE.Mesh(new THREE.CircleGeometry(.58,40),new THREE.MeshBasicMaterial({color:"#ffcf3f",side:THREE.DoubleSide,transparent:true,opacity:.28,depthWrite:false}));
 halo.rotation.x=-Math.PI/2;halo.position.y=.015;hl.add(halo);
 token.add(hl);
 token.userData.disc=disc;token.userData.pawn=pawn;token.userData.hl=hl;
 token.traverse(object=>{if((object as THREE.Mesh).isMesh)object.userData={kind:"token",index,onClick};});
 updateTokenHighlight(token,selectable);
 parent.add(token);return token;
}
// Pips for every face of the fixed die, in the cube's own coordinates, so
// rotating the cube rotates the pips with it and every face stays correct.
function makeDiePips(parent:THREE.Group){
 const spots:Record<number,[number,number][]> ={
  1:[[0,0]],2:[[-.17,-.17],[.17,.17]],3:[[-.17,-.17],[0,0],[.17,.17]],
  4:[[-.17,-.17],[.17,-.17],[-.17,.17],[.17,.17]],
  5:[[-.17,-.17],[.17,-.17],[0,0],[-.17,.17],[.17,.17]],
  6:[[-.17,-.2],[.17,-.2],[-.17,0],[.17,0],[-.17,.2],[.17,.2]]
 };
 const put=(face:DieFace)=>{
  for(const [a,b] of spots[DIE_FACE_VALUE[face]]){
   const pip=new THREE.Mesh(new THREE.SphereGeometry(.065,12,10),mat("#1c1c22",.35,.02,.5));
   if(face==="py")pip.position.set(a,.49,b);
   else if(face==="ny")pip.position.set(a,-.49,b);
   else if(face==="pz")pip.position.set(a,b,.49);
   else if(face==="nz")pip.position.set(-a,b,-.49);
   else if(face==="px")pip.position.set(.49,b,-a);
   else pip.position.set(-.49,b,a);
   parent.add(pip);
  }
 };
 (Object.keys(DIE_FACE_VALUE) as DieFace[]).forEach(put);
}
// Deep navy backdrop: subtle sparkles + warm pool of light under board.
function buildBackdrop(scene:THREE.Scene){
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(120,120),new THREE.MeshStandardMaterial({color:"#0a1130",roughness:.32,metalness:.25}));
 ground.rotation.x=-Math.PI/2;ground.position.y=-.66;ground.receiveShadow=true;scene.add(ground);
 const canvas=document.createElement("canvas");canvas.width=canvas.height=256;
 const ctx=canvas.getContext("2d");
 if(ctx){
  const g=ctx.createRadialGradient(128,128,8,128,128,128);
  g.addColorStop(0,"rgba(255,196,92,.55)");g.addColorStop(.55,"rgba(255,170,70,.18)");g.addColorStop(1,"rgba(255,170,70,0)");
  ctx.fillStyle=g;ctx.fillRect(0,0,256,256);
  const glow=new THREE.Mesh(new THREE.PlaneGeometry(34,34),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthWrite:false}));
  glow.rotation.x=-Math.PI/2;glow.position.y=-.63;scene.add(glow);
 }
 const count=260,positions=new Float32Array(count*3);
 for(let i=0;i<count;i++){
  const a=Math.random()*Math.PI*2,r=15+Math.random()*30;
  positions[i*3]=Math.cos(a)*r;positions[i*3+1]=-1+Math.random()*16;positions[i*3+2]=Math.sin(a)*r;
 }
 const geo=new THREE.BufferGeometry();geo.setAttribute("position",new THREE.BufferAttribute(positions,3));
 scene.add(new THREE.Points(geo,new THREE.PointsMaterial({color:"#ffe6b0",size:.11,transparent:true,opacity:.75})));
}
export default function ThreeBoard(props:Props){
 const mountRef=useRef<HTMLDivElement|null>(null);
 const [webglFailed,setWebglFailed]=useState(false);
 const piecesRef=useRef<THREE.Group|null>(null),diceRef=useRef<THREE.Group|null>(null),tokenLayerRef=useRef<THREE.Group|null>(null),ringLayerRef=useRef<THREE.Group|null>(null),tokenMapRef=useRef<Map<string,THREE.Group>>(new Map()),resetViewRef=useRef<()=>void>(()=>{}),callbacksRef=useRef({onRoll:props.onRoll,onMove:props.onMove,canRoll:props.canRoll});
 callbacksRef.current={onRoll:props.onRoll,onMove:props.onMove,canRoll:props.canRoll};
 useEffect(()=>{
  const mount=mountRef.current;if(!mount)return;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:"high-performance"});if(!renderer.getContext()){setWebglFailed(true);return;}}catch{setWebglFailed(true);return;}
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.14;
  renderer.domElement.className="ludo-3d-canvas";renderer.domElement.setAttribute("aria-label","Interactive three dimensional Ludo board");
  mount.appendChild(renderer.domElement);
  const scene=new THREE.Scene();scene.background=new THREE.Color("#070d2b");scene.fog=new THREE.Fog("#070d2b",42,85);
  // Reference camera: square-on (theta 0), slight tilt only (phi ~24° from
  // vertical), board filling most of the frame width.
  const HOME={radius:27.5,theta:0,phi:.42};
  const camera=new THREE.PerspectiveCamera(36,1,.1,140);
  const cameraTarget=new THREE.Vector3(0,0,.35);
  let radius=HOME.radius,theta=HOME.theta,phi=HOME.phi;
  const updateCamera=()=>{phi=THREE.MathUtils.clamp(phi,.16,1.12);theta=THREE.MathUtils.clamp(theta,-1,1);radius=THREE.MathUtils.clamp(radius,16,44);camera.position.set(cameraTarget.x+radius*Math.sin(phi)*Math.sin(theta),cameraTarget.y+radius*Math.cos(phi),cameraTarget.z+radius*Math.sin(phi)*Math.cos(theta));camera.lookAt(cameraTarget);};
  const resetCamera=()=>{cameraTarget.set(0,0,.35);radius=HOME.radius;theta=HOME.theta;phi=HOME.phi;updateCamera();};resetViewRef.current=resetCamera;
  updateCamera();
  scene.add(new THREE.HemisphereLight("#fff6e2","#1a2450",1.55));
  const key=new THREE.DirectionalLight("#ffe9c4",3.1);key.position.set(-7,18,9);key.castShadow=true;key.shadow.mapSize.set(2048,2048);key.shadow.camera.left=-13;key.shadow.camera.right=13;key.shadow.camera.top=13;key.shadow.camera.bottom=-13;key.shadow.bias=-.0004;scene.add(key);
  const fill=new THREE.DirectionalLight("#cfe0ff",.65);fill.position.set(11,10,-8);scene.add(fill);
  const rim=new THREE.DirectionalLight("#ffd9a8",.8);rim.position.set(4,8,-16);scene.add(rim);
  buildBackdrop(scene);
  const board=new THREE.Group();scene.add(board);buildBoard(board);
  const pieces=new THREE.Group(),dice=new THREE.Group(),tokenLayer=new THREE.Group(),ringLayer=new THREE.Group();pieces.add(ringLayer,tokenLayer);scene.add(pieces,dice);
  piecesRef.current=pieces;diceRef.current=dice;tokenLayerRef.current=tokenLayer;ringLayerRef.current=ringLayer;tokenMapRef.current.clear();
  const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),activePointers=new Map<number,{x:number;y:number}>();
  let previousCentroid={x:0,y:0},previousDistance=0,gestureMoved=false;
  const centroid=()=>{const values=[...activePointers.values()];return {x:values.reduce((s,p)=>s+p.x,0)/values.length,y:values.reduce((s,p)=>s+p.y,0)/values.length};};
  const distance=()=>{const values=[...activePointers.values()];return values.length<2?0:Math.hypot(values[0].x-values[1].x,values[0].y-values[1].y);};
  const onPointerDown=(event:PointerEvent)=>{activePointers.set(event.pointerId,{x:event.clientX,y:event.clientY});renderer.domElement.setPointerCapture(event.pointerId);previousCentroid=centroid();previousDistance=distance();gestureMoved=false;};
  const onPointerMove=(event:PointerEvent)=>{if(!activePointers.has(event.pointerId))return;const old=activePointers.get(event.pointerId)!;activePointers.set(event.pointerId,{x:event.clientX,y:event.clientY});const center=centroid();if(activePointers.size===1){const dx=center.x-old.x,dy=center.y-old.y;if(Math.abs(dx)+Math.abs(dy)>2)gestureMoved=true;theta-=dx*.006;phi=THREE.MathUtils.clamp(phi+dy*.005,.16,1.12);updateCamera();}else if(activePointers.size>=2){const dist=distance();if(previousDistance>0&&dist>0){const dx=center.x-previousCentroid.x,dy=center.y-previousCentroid.y;const right=new THREE.Vector3().setFromMatrixColumn(camera.matrix,0),up=new THREE.Vector3().setFromMatrixColumn(camera.matrix,1);const scale=radius*.0017;cameraTarget.addScaledVector(right,-dx*scale);cameraTarget.addScaledVector(up,dy*scale);radius=THREE.MathUtils.clamp(radius*(previousDistance/dist),16,44);updateCamera();if(Math.abs(dx)+Math.abs(dy)>1||Math.abs(dist-previousDistance)>1)gestureMoved=true;}previousDistance=dist;}previousCentroid=center;};
  const onPointerUp=(event:PointerEvent)=>{const wasTap=!gestureMoved&&activePointers.size===1;activePointers.delete(event.pointerId);if(wasTap){const rect=renderer.domElement.getBoundingClientRect();pointer.x=((event.clientX-rect.left)/rect.width)*2-1;pointer.y=-((event.clientY-rect.top)/rect.height)*2+1;raycaster.setFromCamera(pointer,camera);const hit=raycaster.intersectObjects([tokenLayer,dice],true).find(item=>item.object.userData.kind);if(hit){const data=hit.object.userData;if(data.kind==="dice"&&callbacksRef.current.canRoll)callbacksRef.current.onRoll();if(data.kind==="token"&&typeof data.index==="number"&&typeof data.onClick==="function")data.onClick();}}if(activePointers.size===0){gestureMoved=false;previousDistance=0;}else{previousCentroid=centroid();previousDistance=distance();}};
  const onWheel=(event:WheelEvent)=>{event.preventDefault();radius=THREE.MathUtils.clamp(radius*Math.exp(event.deltaY*.001),16,44);updateCamera();};
  renderer.domElement.addEventListener("pointerdown",onPointerDown);renderer.domElement.addEventListener("pointermove",onPointerMove);renderer.domElement.addEventListener("pointerup",onPointerUp);renderer.domElement.addEventListener("pointercancel",onPointerUp);renderer.domElement.addEventListener("wheel",onWheel,{passive:false});
  const resize=()=>{const width=mount.clientWidth||600,height=mount.clientHeight||width;renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();};
  const observer=new ResizeObserver(resize);observer.observe(mount);resize();
  let frame=0;const clock=new THREE.Clock();const render=()=>{frame=requestAnimationFrame(render);const delta=Math.min(clock.getDelta(),.05);for(const token of tokenLayer.children as THREE.Group[]){const target=token.userData.target as THREE.Vector3|undefined;if(target){token.position.lerp(target,1-Math.exp(-delta*16));if(token.position.distanceToSquared(target)<.0004)token.position.copy(target);if(token.userData.moving)token.position.y=target.y+Math.abs(Math.sin(clock.elapsedTime*13))*.24;}const hl=token.userData.hl as THREE.Group|undefined;if(hl&&hl.visible){const pulse=1+Math.sin(clock.elapsedTime*4.5)*.09;hl.scale.set(pulse,1,pulse);const haloMat=(hl.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial;haloMat.opacity=.2+Math.sin(clock.elapsedTime*4.5)*.1;}}for(const die of dice.children as THREE.Group[]){if(die.userData.isRolling){die.rotation.x+=delta*30;die.rotation.y+=delta*38;die.rotation.z+=delta*24;die.position.y=1.15+Math.sin(clock.elapsedTime*18)*.07;}}renderer.render(scene,camera);};render();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();renderer.domElement.removeEventListener("pointerdown",onPointerDown);renderer.domElement.removeEventListener("pointermove",onPointerMove);renderer.domElement.removeEventListener("pointerup",onPointerUp);renderer.domElement.removeEventListener("pointercancel",onPointerUp);renderer.domElement.removeEventListener("wheel",onWheel);resetViewRef.current=()=>{};renderer.dispose();matCache.clear();mount.removeChild(renderer.domElement);scene.traverse(object=>{const mesh=object as THREE.Mesh;if(mesh.geometry)mesh.geometry.dispose();const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];materials?.forEach(material=>material?.dispose());});piecesRef.current=null;diceRef.current=null;tokenLayerRef.current=null;ringLayerRef.current=null;tokenMapRef.current.clear();};
 },[]);
 useEffect(()=>{const ringLayer=ringLayerRef.current;if(!ringLayer||!props.captureFx)return;const burst=new THREE.Group();const ring=new THREE.Mesh(new THREE.RingGeometry(.34,.46,40),new THREE.MeshBasicMaterial({color:"#ffd54f",side:THREE.DoubleSide,transparent:true,opacity:1}));ring.rotation.x=-Math.PI/2;burst.add(ring);for(let i=0;i<10;i++){const spark=new THREE.Mesh(new THREE.SphereGeometry(.055,10,8),new THREE.MeshBasicMaterial({color:i%2?"#ffd54f":"#fff3c4"}));const a=i/10*Math.PI*2;spark.position.set(Math.cos(a)*.5,.25,Math.sin(a)*.5);burst.add(spark);}burst.position.set(props.captureFx.pos[0]-7,.95,props.captureFx.pos[1]-7);ringLayer.add(burst);const started=performance.now();let raf=0;const tick=()=>{const t=(performance.now()-started)/850;if(t>=1){ringLayer.remove(burst);return;}burst.scale.setScalar(1+t*1.7);burst.position.y=.95+t*.55;burst.rotation.y=t*2.4;ring.material.opacity=1-t;raf=requestAnimationFrame(tick);};tick();return()=>{cancelAnimationFrame(raf);ringLayer.remove(burst);};},[props.captureFx]);
 useEffect(()=>{
  const tokenLayer=tokenLayerRef.current,ringLayer=ringLayerRef.current,dice=diceRef.current;if(!tokenLayer||!ringLayer||!dice)return;
  ringLayer.clear();dice.clear();
  // Active player's tray gets a thin gold frame (turn cue, reference-clean).
  const activeColor=props.players[props.turn]?.color;
  if(activeColor){
   const base=BASES[activeColor],cx=base.x-4.5,cz=base.y-4.5;
   for(const s of [-1,1]){
    const h=addBox(ringLayer,cx,.62,cz+s*3.08,6.3,.07,.14,goldMat());h.castShadow=false;
    const v=addBox(ringLayer,cx+s*3.08,.62,cz,.14,.07,6.3,goldMat());v.castShadow=false;
   }
  }
  const all=props.players.flatMap((player,playerIndex)=>player.tokens.map((token,tokenIndex)=>({player,playerIndex,tokenIndex,pos:props.animatedToken?.playerIndex===playerIndex&&props.animatedToken.tokenIndex===tokenIndex?props.animatedToken.pos:tokenPosition(player.color,token,tokenIndex),moving:props.animatedToken?.playerIndex===playerIndex&&props.animatedToken.tokenIndex===tokenIndex})));
  for(const piece of all){
   const [gx,gy]=piece.pos;const home=piece.player.tokens[piece.tokenIndex].progress===-1&&!piece.moving;
   const x=home?gx-7.5:gx-7,z=home?gy-7.5:gy-7;
   const stacked=all.filter(other=>other.pos[0]===gx&&other.pos[1]===gy);
   const stackIndex=stacked.findIndex(other=>other.playerIndex===piece.playerIndex&&other.tokenIndex===piece.tokenIndex);
   const dx=stacked.length>1?(stackIndex%2)*.27-.135:0,dz=stacked.length>1?Math.floor(stackIndex/2)*.27-.135:0;
   const selectable=piece.playerIndex===props.turn&&props.choices.includes(piece.tokenIndex);
   const key=piece.playerIndex+"-"+piece.tokenIndex;
   const y=home?.62:.46;
   const target=new THREE.Vector3(x+dx,y,z+dz);
   let token=tokenMapRef.current.get(key);
   if(!token){token=makeToken(tokenLayer,piece.player.color,piece.tokenIndex,x+dx,z+dz,selectable,()=>selectable&&callbacksRef.current.onMove(piece.tokenIndex)) as THREE.Group;token.position.y=y;token.userData.target=target.clone();tokenMapRef.current.set(key,token);}
   else {token.userData.moving=piece.moving;token.userData.target=target;token.userData.onClick=()=>selectable&&callbacksRef.current.onMove(piece.tokenIndex);token.traverse(object=>{if(object.userData.kind==="token")object.userData.onClick=token!.userData.onClick;});updateTokenHighlight(token,selectable);}
  }
  const color=props.players[props.turn]?.color;
  if(color){
   const base=BASES[color],px=base.x+(color==="red"||color==="blue"?5.25:.75)-7.5,pz=base.y+(color==="red"||color==="green"?5.25:.75)-7.5;
   const cube=new THREE.Group();cube.position.set(px,1.15,pz);cube.userData={kind:"dice",isRolling:props.rolling};
   // Rotate the fixed die so the rolled value lands on top, then add a small
   // resting tilt so it sits naturally instead of perfectly square-on.
   const value=props.dice??props.lastDice??5;
   const baseQuat=new THREE.Quaternion().setFromEuler(new THREE.Euler(...TOP_ROTATION[value]));
   const tiltQuat=new THREE.Quaternion().setFromEuler(new THREE.Euler(-.10,.22,.06));
   cube.quaternion.copy(tiltQuat).multiply(baseQuat);
   const cubeMesh=new THREE.Mesh(new THREE.BoxGeometry(.92,.92,.92),mat(IVORY,.22,.02,.9));
   cubeMesh.castShadow=true;cubeMesh.receiveShadow=true;cubeMesh.userData={kind:"dice"};cube.add(cubeMesh);
   makeDiePips(cube);
   cube.traverse(object=>{object.userData.kind="dice";});dice.add(cube);
  }
 },[props.players,props.turn,props.choices,props.dice,props.lastDice,props.rolling,props.animatedToken]);
 if(webglFailed)return <div className="board-3d-wrap"><div className="webgl-fallback" role="alert"><strong>3D board couldn’t start</strong><p>This device or browser couldn’t start WebGL, so the 3D board is unavailable. The 2D board plays exactly the same game.</p><button type="button" onClick={props.onSwitchTo2D}>Switch to 2D board →</button></div><div className="board-3d-tools"><span>2D board works on every device.</span></div></div>;
 return <div className="board-3d-wrap">
  <div className="board-3d-stage" ref={mountRef} role="group" aria-label="3D Ludo board">
   <span className="board-3d-caption">3D BOARD · INTERACTIVE</span>
  </div>
  <div className="board-3d-tools"><span>Drag to rotate · Two fingers to move · Pinch or scroll to zoom</span><button type="button" onClick={()=>resetViewRef.current()}>↺ Reset View</button></div>
 </div>;
}
