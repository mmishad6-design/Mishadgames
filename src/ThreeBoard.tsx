import {useEffect,useRef,useState} from "react";
import * as THREE from "three";
import {BASE_SPOTS,BASES,COLORS,HOME_LANES,PALETTE,SAFE,START,TRACK,tokenPosition,type Color,type Player} from "./game";

type Props={
 players:Player[];turn:number;choices:number[];dice:number|null;lastDice:number|null;
 rolling:boolean;canRoll:boolean;onRoll:()=>void;onMove:(index:number)=>void;
 animatedToken:{playerIndex:number;tokenIndex:number;pos:[number,number]}|null;captureFx:{pos:[number,number];key:number}|null;captureGhosts:{color:Color;pos:[number,number];spin:number}[];onSwitchTo2D:()=>void;
};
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
// Reuse materials: the board rebuilds dozens of identical tiles, and a fresh
// MeshStandardMaterial per tile wastes GPU programs on a phone.
const matCache=new Map<string,THREE.MeshStandardMaterial>();
const mat=(color:string,roughness=.72,metalness=.02)=>{const key=color+"|"+roughness+"|"+metalness;let m=matCache.get(key);if(!m){m=new THREE.MeshStandardMaterial({color,roughness,metalness});matCache.set(key,m);}return m;};
const goldTrimMat=()=>mat("#e3b83e",.14,.92);
function addBox(parent:THREE.Group,x:number,y:number,z:number,w:number,h:number,d:number,material:THREE.Material){
 const geometry=new THREE.BoxGeometry(w,h,d);
 const mesh=new THREE.Mesh(geometry,material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
}
function addCircle(parent:THREE.Group,x:number,y:number,z:number,r:number,depth:number,material:THREE.Material){
 const mesh=new THREE.Mesh(new THREE.CylinderGeometry(r,r,depth,28),material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
}
function addTriangle(parent:THREE.Group,points:[number,number][],color:string){
 const shape=new THREE.Shape();shape.moveTo(points[0][0],points[0][1]);for(let i=1;i<points.length;i++)shape.lineTo(points[i][0],points[i][1]);shape.closePath();
 const mesh=new THREE.Mesh(new THREE.ShapeGeometry(shape),new THREE.MeshPhysicalMaterial({color,roughness:.18,metalness:.05,clearcoat:.9,clearcoatRoughness:.18}));mesh.rotation.x=-Math.PI/2;mesh.position.y=.73;mesh.receiveShadow=true;parent.add(mesh);
}
function addStar(parent:THREE.Group,x:number,y:number,z:number){
 const shape=new THREE.Shape();
 for(let i=0;i<10;i++){const r=i%2===0?.34:.15;const a=(i/10)*Math.PI*2-Math.PI/2;const px=Math.cos(a)*r,py=Math.sin(a)*r;if(i===0)shape.moveTo(px,py);else shape.lineTo(px,py);}
 shape.closePath();
 const mesh=new THREE.Mesh(new THREE.ShapeGeometry(shape),new THREE.MeshBasicMaterial({color:"#d9a521",side:THREE.DoubleSide}));
 mesh.rotation.x=-Math.PI/2;mesh.position.set(x,y,z);mesh.receiveShadow=true;parent.add(mesh);
}
function addNameLabel(parent:THREE.Group,name:string,x:number,z:number){
 const canvas=document.createElement("canvas");canvas.width=512;canvas.height=128;
 const ctx=canvas.getContext("2d");if(!ctx)return;
 ctx.fillStyle="#fff8e9";ctx.font="bold 56px Arial";ctx.textAlign="center";ctx.textBaseline="middle";
 ctx.shadowColor="#17251f";ctx.shadowBlur=5;ctx.fillText(name.slice(0,18),256,64,480);
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
 const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthWrite:false}));
 sprite.position.set(x,1.02,z);sprite.scale.set(3,.75,1);parent.add(sprite);
}
function buildBoard(group:THREE.Group,players:Player[]){
 const wood=mat("#f7ecd2",.36,.05),edge=mat("#8a6d1f",.22,.85),white=mat("#fffdf7",.42),gold=goldTrimMat();
 // Layered physical board: wide gold base plate, cream slab on top, then a
 // raised metallic gold frame rim with corner caps (reference board look).
 addBox(group,0,-.42,0,16.05,.34,16.05,gold);
 addBox(group,0,-.58,0,15.75,.14,15.75,edge);
 addBox(group,0,-.12,0,15.45,.5,15.45,wood);
 addBox(group,0,.16,7.82,15.95,.26,.42,gold);
 addBox(group,0,.16,-7.82,15.95,.26,.42,gold);
 addBox(group,7.82,.16,0,.42,.26,15.95,gold);
 addBox(group,-7.82,.16,0,.42,.26,15.95,gold);
 for(const [cx,cz] of [[7.82,7.82],[7.82,-7.82],[-7.82,7.82],[-7.82,-7.82]]){
  const cap=new THREE.Mesh(new THREE.SphereGeometry(.34,20,14),gold);
  cap.position.set(cx,.2,cz);cap.scale.y=.62;cap.castShadow=true;cap.receiveShadow=true;group.add(cap);
 }
 // Four raised home platforms and their inset token bays.
 for(const color of COLORS){
  const base=BASES[color],cx=base.x+2.5-7,cz=base.y+2.5-7,shade=mat(darken(PALETTE[color],.68).getStyle());
  addBox(group,cx,.16,cz,6,.48,6,shade);
  addBox(group,cx,.43,cz,5.96,.18,5.96,mat(PALETTE[color],.34,.04));
  addBox(group,cx,.52,cz,5.5,.1,5.5,mat(darken(PALETTE[color],1.12).getStyle(),.3,.04));
  addBox(group,cx,.58,cz,4.3,.12,4.3,mat("#fdf3da",.4));
  const spots=BASE_SPOTS[color];
  for(const [sx,sy] of spots){
   const px=sx-7.5,pz=sy-7.5;
   // Inset token well: cream hollow, coloured rim ring, soft inner disc.
   addCircle(group,px,.65,pz,.36,.1,mat("#e6d7b4",.55));
   addCircle(group,px,.68,pz,.30,.08,mat("#fffaf0",.5));
   const rim=new THREE.Mesh(new THREE.TorusGeometry(.335,.045,12,36),mat(PALETTE[color],.28,.06));
   rim.rotation.x=Math.PI/2;rim.position.set(px,.72,pz);rim.castShadow=true;rim.receiveShadow=true;group.add(rim);
  }
  const playerName=players.find(p=>p.color===color)?.name||color.toUpperCase();
  addNameLabel(group,playerName,cx,cz-2.55);
 }
 // Shared 52-cell track.
 for(let i=0;i<TRACK.length;i++){
  const [x,z]=TRACK[i],safe=SAFE.has(i),start=Object.entries(START).find(([,v])=>v===i)?.[0] as Color|undefined;
  const tile=addBox(group,x-7,.47,z-7,.96,.22,.96,mat(start?PALETTE[start]:safe?"#f2e8cb":"#fffdf7",.5));
  tile.userData={trackIndex:i};
  addBox(group,x-7,.32,z-7,.99,.12,.99,mat("#b49b62",.6));
  addBox(group,x-7,.60,z-7,.80,.07,.80,mat(start?darken(PALETTE[start],1.14).getStyle():safe?"#fef3c7":"#ffffff",.26,.03));
  if(safe)addStar(group,x-7,.66,z-7);
 }
 // Private six-cell home lanes.
 for(const color of COLORS)for(const [x,z] of HOME_LANES[color]){
  addBox(group,x-7,.48,z-7,.96,.24,.96,mat(PALETTE[color],.4,.03));
  addBox(group,x-7,.32,z-7,.99,.12,.99,mat(darken(PALETTE[color],.65).getStyle(),.55));
  addBox(group,x-7,.62,z-7,.80,.07,.80,mat(darken(PALETTE[color],1.16).getStyle(),.24,.03));
 }
 // Central four-colour finish triangle. Shape (x, y) lands on the board as
 // world (x, -y), so a base on shape y = +1.5 is the NORTH side of the
 // centre and y = -1.5 is the SOUTH side. Each triangle must sit on the side
 // its home lane enters from (HOME_LANES in game.ts, and the 2D board):
 // red west, green north, yellow east, blue south. Green and blue were
 // swapped here before this fix.
 addBox(group,0,.40,0,3.24,.16,3.24,gold);
 addBox(group,0,.43,0,3,.22,3,white);
 addTriangle(group,[[-1.5,-1.5],[1.5,-1.5],[0,0]],PALETTE.blue);
 addTriangle(group,[[1.5,-1.5],[1.5,1.5],[0,0]],PALETTE.yellow);
 addTriangle(group,[[1.5,1.5],[-1.5,1.5],[0,0]],PALETTE.green);
 addTriangle(group,[[-1.5,1.5],[-1.5,-1.5],[0,0]],PALETTE.red);
 // Gold divider strips along the triangle seams + centre cap.
 for(const angle of [Math.PI/4,3*Math.PI/4,5*Math.PI/4,7*Math.PI/4]){
  const strip=addBox(group,Math.cos(angle)*1.06,.76,Math.sin(angle)*1.06,2.12,.05,.09,gold);
  strip.rotation.y=-angle;
 }
 addCircle(group,0,.78,0,.17,.08,gold);
}
// Pulsing gold highlight under a token the player can move. Kept on the
// token group (userData.hl) so it can be added/removed whenever the turn
// or the legal moves change — tokens are reused between turns, so a ring
// added only at creation time would go stale.
function updateTokenHighlight(token:THREE.Group,selectable:boolean){
 const existing=token.userData.hl as THREE.Group|undefined;
 if(selectable&&!existing){
  const hl=new THREE.Group();
  const ring=new THREE.Mesh(new THREE.RingGeometry(.31,.39,32),new THREE.MeshBasicMaterial({color:"#f4d28a",side:THREE.DoubleSide,transparent:true,opacity:.95}));
  ring.rotation.x=-Math.PI/2;ring.position.y=-.05;hl.add(ring);
  const disc=new THREE.Mesh(new THREE.CircleGeometry(.46,32),new THREE.MeshBasicMaterial({color:"#f4d28a",side:THREE.DoubleSide,transparent:true,opacity:.16,depthWrite:false}));
  disc.rotation.x=-Math.PI/2;disc.position.y=-.06;hl.add(disc);
  token.add(hl);token.userData.hl=hl;
 }else if(!selectable&&existing){token.remove(existing);token.userData.hl=undefined;}
}
function makeToken(parent:THREE.Group,color:string,index:number,x:number,z:number,selectable:boolean,onClick:()=>void){
 const token=new THREE.Group();token.position.set(x,.82,z);token.userData={kind:"token",index,onClick};
 const gloss=(roughness:number)=>new THREE.MeshPhysicalMaterial({color,roughness,metalness:.06,clearcoat:1,clearcoatRoughness:.14});
 const base=new THREE.Mesh(new THREE.CylinderGeometry(.25,.28,.16,28),mat(darken(color,.58).getStyle()));base.position.y=.02;base.castShadow=true;token.add(base);
 const collar=new THREE.Mesh(new THREE.TorusGeometry(.235,.04,12,32),goldTrimMat());collar.rotation.x=Math.PI/2;collar.position.y=.11;collar.castShadow=true;token.add(collar);
 const stem=new THREE.Mesh(new THREE.ConeGeometry(.22,.48,28),gloss(.16));stem.position.y=.31;stem.castShadow=true;token.add(stem);
 const head=new THREE.Mesh(new THREE.SphereGeometry(.19,24,18),gloss(.13));head.position.y=.59;head.castShadow=true;token.add(head);
 const glint=new THREE.Mesh(new THREE.SphereGeometry(.06,12,10),new THREE.MeshBasicMaterial({color:"#ffffff"}));glint.position.set(-.07,.68,-.11);token.add(glint);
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
   const pip=new THREE.Mesh(new THREE.SphereGeometry(.065,12,10),mat("#173b30",.4));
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
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.22;
  renderer.domElement.className="ludo-3d-canvas";renderer.domElement.setAttribute("aria-label","Interactive three dimensional Ludo board");
  mount.appendChild(renderer.domElement);
  const scene=new THREE.Scene();scene.background=new THREE.Color("#0d1230");scene.fog=new THREE.Fog("#0d1230",30,58);
  const camera=new THREE.PerspectiveCamera(34,1,.1,100);camera.position.set(11.5,20,22);camera.lookAt(0,.1,0);
  const cameraTarget=new THREE.Vector3(0,.1,0);let radius=camera.position.distanceTo(cameraTarget),theta=Math.atan2(camera.position.x-cameraTarget.x,camera.position.z-cameraTarget.z),phi=Math.acos((camera.position.y-cameraTarget.y)/radius);
  const updateCamera=()=>{phi=THREE.MathUtils.clamp(phi,.28,Math.PI/2.05);radius=THREE.MathUtils.clamp(radius,15,42);camera.position.set(cameraTarget.x+radius*Math.sin(phi)*Math.sin(theta),cameraTarget.y+radius*Math.cos(phi),cameraTarget.z+radius*Math.sin(phi)*Math.cos(theta));camera.lookAt(cameraTarget);};
  const resetCamera=()=>{cameraTarget.set(0,.1,0);radius=30;theta=Math.atan2(11.5,22);phi=Math.acos(20/Math.sqrt(11.5*11.5+20*20+22*22));updateCamera();};resetViewRef.current=resetCamera;
  scene.add(new THREE.HemisphereLight("#fff4dc","#42564a",2.4));
  const key=new THREE.DirectionalLight("#fff0d2",3.4);key.position.set(-8,17,10);key.castShadow=true;key.shadow.mapSize.set(2048,2048);key.shadow.camera.left=-12;key.shadow.camera.right=12;key.shadow.camera.top=12;key.shadow.camera.bottom=-12;scene.add(key);
  const fill=new THREE.DirectionalLight("#b7d4ff",.75);fill.position.set(10,9,-12);scene.add(fill);
  // Warm rim from behind so tokens and the frame edge read against the board.
  const rim=new THREE.DirectionalLight("#ffd9a8",.85);rim.position.set(-6,10,-14);scene.add(rim);
  // Invisible shadow-catcher under the board so it sits on the scene instead
  // of floating on the flat background colour.
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(90,90),new THREE.ShadowMaterial({opacity:.22}));
  ground.rotation.x=-Math.PI/2;ground.position.y=-.8;ground.receiveShadow=true;ground.material.fog=false;scene.add(ground);
  const board=new THREE.Group();scene.add(board);buildBoard(board,props.players);
  const pieces=new THREE.Group(),dice=new THREE.Group(),tokenLayer=new THREE.Group(),ringLayer=new THREE.Group();pieces.add(ringLayer,tokenLayer);scene.add(pieces,dice);
  piecesRef.current=pieces;diceRef.current=dice;tokenLayerRef.current=tokenLayer;ringLayerRef.current=ringLayer;tokenMapRef.current.clear();
  const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),activePointers=new Map<number,{x:number;y:number}>();
  let previousCentroid={x:0,y:0},previousDistance=0,gestureMoved=false;
  const centroid=()=>{const values=[...activePointers.values()];return {x:values.reduce((s,p)=>s+p.x,0)/values.length,y:values.reduce((s,p)=>s+p.y,0)/values.length};};
  const distance=()=>{const values=[...activePointers.values()];return values.length<2?0:Math.hypot(values[0].x-values[1].x,values[0].y-values[1].y);};
  const onPointerDown=(event:PointerEvent)=>{activePointers.set(event.pointerId,{x:event.clientX,y:event.clientY});renderer.domElement.setPointerCapture(event.pointerId);previousCentroid=centroid();previousDistance=distance();gestureMoved=false;};
  const onPointerMove=(event:PointerEvent)=>{if(!activePointers.has(event.pointerId))return;const old=activePointers.get(event.pointerId)!;activePointers.set(event.pointerId,{x:event.clientX,y:event.clientY});const center=centroid();if(activePointers.size===1){const dx=center.x-old.x,dy=center.y-old.y;if(Math.abs(dx)+Math.abs(dy)>2)gestureMoved=true;theta-=dx*.008;phi=THREE.MathUtils.clamp(phi+dy*.006,.28,Math.PI/2.05);updateCamera();}else if(activePointers.size>=2){const dist=distance();if(previousDistance>0&&dist>0){const dx=center.x-previousCentroid.x,dy=center.y-previousCentroid.y;const right=new THREE.Vector3().setFromMatrixColumn(camera.matrix,0),up=new THREE.Vector3().setFromMatrixColumn(camera.matrix,1);const scale=radius*.0017;cameraTarget.addScaledVector(right,-dx*scale);cameraTarget.addScaledVector(up,dy*scale);radius=THREE.MathUtils.clamp(radius*(previousDistance/dist),15,42);updateCamera();if(Math.abs(dx)+Math.abs(dy)>1||Math.abs(dist-previousDistance)>1)gestureMoved=true;}previousDistance=dist;}previousCentroid=center;};
  const onPointerUp=(event:PointerEvent)=>{const wasTap=!gestureMoved&&activePointers.size===1;activePointers.delete(event.pointerId);if(wasTap){const rect=renderer.domElement.getBoundingClientRect();pointer.x=((event.clientX-rect.left)/rect.width)*2-1;pointer.y=-((event.clientY-rect.top)/rect.height)*2+1;raycaster.setFromCamera(pointer,camera);const hit=raycaster.intersectObjects([tokenLayer,dice],true).find(item=>item.object.userData.kind);if(hit){const data=hit.object.userData;if(data.kind==="dice"&&callbacksRef.current.canRoll)callbacksRef.current.onRoll();if(data.kind==="token"&&typeof data.index==="number"&&typeof data.onClick==="function")data.onClick();}}if(activePointers.size===0){gestureMoved=false;previousDistance=0;}else{previousCentroid=centroid();previousDistance=distance();}};
  const onWheel=(event:WheelEvent)=>{event.preventDefault();radius=THREE.MathUtils.clamp(radius*Math.exp(event.deltaY*.001),15,42);updateCamera();};
  renderer.domElement.addEventListener("pointerdown",onPointerDown);renderer.domElement.addEventListener("pointermove",onPointerMove);renderer.domElement.addEventListener("pointerup",onPointerUp);renderer.domElement.addEventListener("pointercancel",onPointerUp);renderer.domElement.addEventListener("wheel",onWheel,{passive:false});
  const resize=()=>{const width=mount.clientWidth||600,height=mount.clientHeight||width;renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();};
  const observer=new ResizeObserver(resize);observer.observe(mount);resize();
  let frame=0;const clock=new THREE.Clock();const render=()=>{frame=requestAnimationFrame(render);const delta=Math.min(clock.getDelta(),.05);for(const token of tokenLayer.children as THREE.Group[]){const target=token.userData.target as THREE.Vector3|undefined;if(target){token.position.lerp(target,1-Math.exp(-delta*16));if(token.position.distanceToSquared(target)<.0004)token.position.copy(target);if(token.userData.moving)token.position.y=target.y+Math.abs(Math.sin(clock.elapsedTime*13))*.24;}const hl=token.userData.hl as THREE.Group|undefined;if(hl){const pulse=1+Math.sin(clock.elapsedTime*4)*.07;hl.scale.setScalar(pulse);const ringMat=(hl.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;ringMat.opacity=.72+Math.sin(clock.elapsedTime*4)*.22;}}for(const die of dice.children as THREE.Group[]){if(die.userData.isRolling){die.rotation.x+=delta*30;die.rotation.y+=delta*38;die.rotation.z+=delta*24;die.position.y=1.28+Math.sin(clock.elapsedTime*18)*.07;}}renderer.render(scene,camera);};render();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();renderer.domElement.removeEventListener("pointerdown",onPointerDown);renderer.domElement.removeEventListener("pointermove",onPointerMove);renderer.domElement.removeEventListener("pointerup",onPointerUp);renderer.domElement.removeEventListener("pointercancel",onPointerUp);renderer.domElement.removeEventListener("wheel",onWheel);resetViewRef.current=()=>{};renderer.dispose();matCache.clear();mount.removeChild(renderer.domElement);scene.traverse(object=>{const mesh=object as THREE.Mesh;if(mesh.geometry)mesh.geometry.dispose();const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];materials?.forEach(material=>material?.dispose());});piecesRef.current=null;diceRef.current=null;tokenLayerRef.current=null;ringLayerRef.current=null;tokenMapRef.current.clear();};
 },[]);
 useEffect(()=>{const ringLayer=ringLayerRef.current;if(!ringLayer||!props.captureFx)return;const burst=new THREE.Group();const ring=new THREE.Mesh(new THREE.RingGeometry(.34,.46,40),new THREE.MeshBasicMaterial({color:"#ffd54f",side:THREE.DoubleSide,transparent:true,opacity:1}));ring.rotation.x=-Math.PI/2;burst.add(ring);for(let i=0;i<10;i++){const spark=new THREE.Mesh(new THREE.SphereGeometry(.055,10,8),new THREE.MeshBasicMaterial({color:i%2?"#ffd54f":"#fff3c4"}));const a=i/10*Math.PI*2;spark.position.set(Math.cos(a)*.5,.25,Math.sin(a)*.5);burst.add(spark);}burst.position.set(props.captureFx.pos[0]-7,1.0,props.captureFx.pos[1]-7);ringLayer.add(burst);const started=performance.now();let raf=0;const tick=()=>{const t=(performance.now()-started)/850;if(t>=1){ringLayer.remove(burst);return;}burst.scale.setScalar(1+t*1.7);burst.position.y=1.0+t*.55;burst.rotation.y=t*2.4;ring.material.opacity=1-t;raf=requestAnimationFrame(tick);};tick();return()=>{cancelAnimationFrame(raf);ringLayer.remove(burst);};},[props.captureFx]);
 useEffect(()=>{
  const tokenLayer=tokenLayerRef.current,ringLayer=ringLayerRef.current,dice=diceRef.current;if(!tokenLayer||!ringLayer||!dice)return;
  ringLayer.clear();dice.clear();
  const activeColor=props.players[props.turn]?.color;
  if(activeColor){const base=BASES[activeColor],cx=base.x+2.5-7,cz=base.y+2.5-7;const ring=new THREE.Mesh(new THREE.RingGeometry(3.02,3.12,64),new THREE.MeshBasicMaterial({color:"#f4d28a",side:THREE.DoubleSide}));ring.rotation.x=-Math.PI/2;ring.position.set(cx,.545,cz);ringLayer.add(ring);}
  const all=props.players.flatMap((player,playerIndex)=>player.tokens.map((token,tokenIndex)=>({player,playerIndex,tokenIndex,pos:props.animatedToken?.playerIndex===playerIndex&&props.animatedToken.tokenIndex===tokenIndex?props.animatedToken.pos:tokenPosition(player.color,token,tokenIndex),moving:props.animatedToken?.playerIndex===playerIndex&&props.animatedToken.tokenIndex===tokenIndex})));
  for(const piece of all){
   const [gx,gy]=piece.pos;const home=piece.player.tokens[piece.tokenIndex].progress===-1&&!piece.moving;
   const x=home?gx-7.5:gx-7,z=home?gy-7.5:gy-7;
   const stacked=all.filter(other=>other.pos[0]===gx&&other.pos[1]===gy);
   const stackIndex=stacked.findIndex(other=>other.playerIndex===piece.playerIndex&&other.tokenIndex===piece.tokenIndex);
   const dx=stacked.length>1?(stackIndex%2)*.27-.135:0,dz=stacked.length>1?Math.floor(stackIndex/2)*.27-.135:0;
   const selectable=piece.playerIndex===props.turn&&props.choices.includes(piece.tokenIndex);
   const key=piece.playerIndex+"-"+piece.tokenIndex;
   const target=new THREE.Vector3(x+dx,.82,z+dz);
   let token=tokenMapRef.current.get(key);
   if(!token){token=makeToken(tokenLayer,PALETTE[piece.player.color],piece.tokenIndex,x+dx,z+dz,selectable,()=>selectable&&callbacksRef.current.onMove(piece.tokenIndex)) as THREE.Group;token.userData.target=target.clone();tokenMapRef.current.set(key,token);}
   else {token.userData.moving=piece.moving;token.userData.target=target;token.userData.onClick=()=>selectable&&callbacksRef.current.onMove(piece.tokenIndex);token.traverse(object=>{if(object.userData.kind==="token")object.userData.onClick=token!.userData.onClick;});updateTokenHighlight(token,selectable);}
  }
  const color=props.players[props.turn]?.color;
  if(color){
   const base=BASES[color],px=base.x+(color==="red"||color==="blue"?5.25:.75)-7.5,pz=base.y+(color==="red"||color==="green"?5.25:.75)-7.5;
   const cube=new THREE.Group();cube.position.set(px,1.28,pz);cube.userData={kind:"dice",isRolling:props.rolling};
   // Rotate the fixed die so the rolled value lands on top, then add a small
   // resting tilt so it sits naturally instead of perfectly square-on.
   const value=props.dice??props.lastDice??5;
   const baseQuat=new THREE.Quaternion().setFromEuler(new THREE.Euler(...TOP_ROTATION[value]));
   const tiltQuat=new THREE.Quaternion().setFromEuler(new THREE.Euler(-.10,.22,.06));
   cube.quaternion.copy(tiltQuat).multiply(baseQuat);
   const cubeMesh=new THREE.Mesh(new THREE.BoxGeometry(.92,.92,.92),[mat("#fffdf5"),mat("#e9e3d6"),mat("#fffdf5"),mat("#ddd5c5"),mat("#fffdf5"),mat("#77796f")]);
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
