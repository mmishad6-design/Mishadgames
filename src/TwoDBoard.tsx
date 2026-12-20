import {BASES,BASE_SPOTS,COLORS,COLOR_NAMES,HOME_LANES,PALETTE,SAFE,START,TRACK,tokenPosition,type Color,type Player} from "./game";
const DICE_DOTS:Record<number,[number,number][]> = {
  1:[[0,0]],2:[[-14,-14],[14,14]],3:[[-14,-14],[0,0],[14,14]],
  4:[[-14,-14],[14,-14],[-14,14],[14,14]],5:[[-14,-14],[14,-14],[0,0],[-14,14],[14,14]],
  6:[[-14,-14],[14,-14],[-14,0],[14,0],[-14,14],[14,14]]
};
export default function TwoDBoard({players,turn,choices,dice,lastDice,rolling,canRoll,onRoll,onMove,animatedToken,captureFx,captureGhosts}:{players:Player[];turn:number;choices:number[];dice:number|null;lastDice:number|null;rolling:boolean;canRoll:boolean;onRoll:()=>void;onMove:(i:number)=>void;animatedToken:{playerIndex:number;tokenIndex:number;pos:[number,number]}|null;captureFx:{pos:[number,number];key:number}|null;captureGhosts:{color:Color;pos:[number,number];spin:number}[]}){
 const displayValue=dice??lastDice??5;
 const faceLayout:Record<number,{top:number;side:number}>={1:{top:2,side:3},2:{top:1,side:4},3:{top:1,side:5},4:{top:2,side:6},5:{top:3,side:1},6:{top:4,side:2}};
 const faceDots=(value:number)=>DICE_DOTS[value].map(([x,y])=>[x/14,y/14] as [number,number]);
 const pieces=players.flatMap((player,playerIndex)=>player.tokens.map((token,tokenIndex)=>({player,playerIndex,tokenIndex,pos:animatedToken?.playerIndex===playerIndex&&animatedToken.tokenIndex===tokenIndex?animatedToken.pos:tokenPosition(player.color,token,tokenIndex),animating:animatedToken?.playerIndex===playerIndex&&animatedToken.tokenIndex===tokenIndex})));
 return <svg className="board-svg" viewBox="-20 -20 640 640" role="img" aria-label="Classic Ludo board">
  <defs>
   <linearGradient id="homeDiceFace" x1="0" y1="0" x2="0.9" y2="1"><stop offset="0" stopColor="#ffffff"/><stop offset=".58" stopColor="#fffefa"/><stop offset="1" stopColor="#e9e4d8"/></linearGradient>
   <radialGradient id="homeDicePip" cx="28%" cy="24%" r="78%"><stop offset="0" stopColor="#49665b"/><stop offset=".42" stopColor="#244a3e"/><stop offset="1" stopColor="#102c23"/></radialGradient>
   <filter id="homeDiceShadow" x="-25%" y="-25%" width="150%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.2"/><feOffset dy="2.5"/><feComponentTransfer><feFuncA type="linear" slope=".25"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
   <radialGradient id="tokenRed" cx="28%" cy="22%" r="78%"><stop offset="0" stopColor="#ffb0a0"/><stop offset=".35" stopColor="#ed6c68"/><stop offset="1" stopColor="#a92e3b"/></radialGradient>
   <radialGradient id="tokenGreen" cx="28%" cy="22%" r="78%"><stop offset="0" stopColor="#a7f2c1"/><stop offset=".35" stopColor="#38b982"/><stop offset="1" stopColor="#126143"/></radialGradient>
   <radialGradient id="tokenYellow" cx="28%" cy="22%" r="78%"><stop offset="0" stopColor="#fff0a8"/><stop offset=".35" stopColor="#f2c64e"/><stop offset="1" stopColor="#b47a20"/></radialGradient>
   <radialGradient id="tokenBlue" cx="28%" cy="22%" r="78%"><stop offset="0" stopColor="#b6dcff"/><stop offset=".35" stopColor="#5b9ddd"/><stop offset="1" stopColor="#28578e"/></radialGradient>
   <linearGradient id="homeRed" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff7a6b"/><stop offset=".55" stopColor="#ef4444"/><stop offset="1" stopColor="#b91c1c"/></linearGradient><linearGradient id="homeGreen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4ade80"/><stop offset=".55" stopColor="#22c55e"/><stop offset="1" stopColor="#15803d"/></linearGradient><linearGradient id="homeYellow" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fde047"/><stop offset=".55" stopColor="#facc15"/><stop offset="1" stopColor="#d97706"/></linearGradient><linearGradient id="homeBlue" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#60a5fa"/><stop offset=".55" stopColor="#3b82f6"/><stop offset="1" stopColor="#1d4ed8"/></linearGradient><filter id="token3dShadow" x="-60%" y="-60%" width="220%" height="240%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.8"/><feOffset dy="4"/><feComponentTransfer><feFuncA type="linear" slope=".42"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <linearGradient id="goldFrame" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffe9a8"/><stop offset=".28" stopColor="#e8c15a"/><stop offset=".55" stopColor="#b8860b"/><stop offset=".8" stopColor="#f2d27c"/><stop offset="1" stopColor="#8a5f08"/></linearGradient>
   <linearGradient id="creamSlab" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fffaf0"/><stop offset=".6" stopColor="#fdf3da"/><stop offset="1" stopColor="#f3e3bc"/></linearGradient>
   <linearGradient id="cellFace" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff"/><stop offset=".55" stopColor="#fffdf4"/><stop offset="1" stopColor="#f1e7cd"/></linearGradient>
   <radialGradient id="wellShade" cx="50%" cy="42%" r="65%"><stop offset="0" stopColor="#fffdf6"/><stop offset=".72" stopColor="#f4ead2"/><stop offset="1" stopColor="#dcc9a0"/></radialGradient>
   <filter id="slabShadow" x="-8%" y="-8%" width="116%" height="120%"><feGaussianBlur in="SourceAlpha" stdDeviation="7"/><feOffset dy="9"/><feComponentTransfer><feFuncA type="linear" slope=".45"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  </defs>
  <g filter="url(#slabShadow)"><rect x="-18" y="-18" width="636" height="636" rx="34" fill="url(#goldFrame)"/></g>
  <rect x="-18" y="-18" width="636" height="636" rx="34" fill="none" stroke="#fff3c4" strokeWidth="2.5"/>
  <rect x="-7" y="-7" width="614" height="614" rx="25" fill="url(#creamSlab)" stroke="#a87c14" strokeWidth="2"/>
  <rect width="600" height="600" fill="url(#creamSlab)"/>
  {COLORS.map(color=>{const base=BASES[color];return <g key={color}>
   <rect x={base.x*40+5} y={base.y*40+9} width="234" height="234" rx="28" fill="#7c5a10" opacity=".35"/>
   <rect x={base.x*40+3} y={base.y*40+3} width="234" height="234" rx="28" fill={`url(#home${color[0].toUpperCase()+color.slice(1)})`} stroke="#fff7d6" strokeWidth="3"/>
   <rect x={base.x*40+12} y={base.y*40+12} width="216" height="216" rx="23" fill="none" stroke="#ffffff" strokeOpacity=".55" strokeWidth="2"/>
   <rect x={base.x*40+34} y={base.y*40+34} width="172" height="172" rx="24" fill="url(#creamSlab)" stroke="#e7d9b8" strokeWidth="3"/>
   <rect x={base.x*40+40} y={base.y*40+40} width="160" height="160" rx="20" fill="none" stroke="#cbb887" strokeOpacity=".6" strokeWidth="1.6"/>
   {BASE_SPOTS[color].map(([x,y],index)=><g key={index}><circle cx={x*40} cy={y*40+2} r="26" fill="#b49b62" opacity=".45"/><circle cx={x*40} cy={y*40} r="26" fill="url(#wellShade)" stroke={PALETTE[color]} strokeWidth="5"/><circle cx={x*40} cy={y*40} r="19" fill="none" stroke="#8a6d1f" strokeOpacity=".28" strokeWidth="2"/></g>)}
  </g>})}
  {TRACK.map(([x,y],index)=><g key={index}>
   <rect x={x*40+1.6} y={y*40+2.6} width="36.8" height="36.8" rx="7" fill="#c9b887" opacity=".55"/>
   <rect x={x*40+1.6} y={y*40+1.2} width="36.8" height="36.8" rx="7" fill={SAFE.has(index)?"#fef3c7":"url(#cellFace)"} stroke="#d8cfb4" strokeWidth="1.4"/>
   <path d={`M${x*40+7} ${y*40+5.5} H${x*40+33}`} stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity=".85"/>
   {SAFE.has(index)&&<text x={x*40+20} y={y*40+27} textAnchor="middle" fontSize="22" fontWeight="900" fill="#d9a521" stroke="#fff7d6" strokeWidth=".8">✦</text>}
   {Object.entries(START).some(([,start])=>start===index)&&<><rect x={x*40+4} y={y*40+3.6} width="32" height="32" rx="6" fill={`url(#home${(()=>{const c=Object.keys(START).find(key=>START[key as Color]===index) as Color;return c[0].toUpperCase()+c.slice(1)})()})`} stroke="#fff7d6" strokeWidth="1.6"/><path d={`M${x*40+9} ${y*40+7.5} H${x*40+31}`} stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity=".55"/></>}
  </g>)}
  {Object.entries(HOME_LANES).map(([color,cells])=>cells.map(([x,y],index)=><g key={color+index}><rect x={x*40+1.6} y={y*40+2.6} width="36.8" height="36.8" rx="7" fill="#7c5a10" opacity=".35"/><rect x={x*40+1.6} y={y*40+1.2} width="36.8" height="36.8" rx="7" fill={`url(#home${color[0].toUpperCase()+color.slice(1)})`} stroke="#fff7d6" strokeWidth="1.4"/><path d={`M${x*40+7} ${y*40+5.5} H${x*40+33}`} stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity=".5"/></g>))}
  <g><rect x="236" y="236" width="128" height="128" rx="10" fill="url(#goldFrame)"/><g stroke="#d4af37" strokeWidth="3" strokeLinejoin="round"><path d="M240 240H360V360H240Z" fill="#fffdf7"/><path d="M240 240L300 300L240 360Z" fill="url(#homeRed)"/><path d="M240 240L360 240L300 300Z" fill="url(#homeGreen)"/><path d="M360 240L360 360L300 300Z" fill="url(#homeYellow)"/><path d="M240 360L360 360L300 300Z" fill="url(#homeBlue)"/></g><path d="M252 252L292 292M348 252L308 292" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" opacity=".28"/><circle cx="300" cy="300" r="7" fill="url(#goldFrame)" stroke="#fff7d6" strokeWidth="1.6"/></g>
  {COLORS.map(color=>{const base=BASES[color];const playerName=players.find(player=>player.color===color)?.name||COLOR_NAMES[color];const nameSize=playerName.length>16?11:playerName.length>11?12.5:14;return <g key={color}>
   <text x={base.x*40+120} y={base.y*40+23} textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize={nameSize} fontWeight="700" letterSpacing=".2" fill={color==="yellow"?"#26372f":"#ffffff"}>{playerName}</text>
   {players[turn]?.color===color&&<g pointerEvents="none">
    <rect x={base.x*40+7} y={base.y*40+7} width="226" height="226" rx="12" fill="none" stroke="#f4d28a" strokeWidth="5"/>
    <rect x={base.x*40+74} y={base.y*40+29} width="92" height="22" rx="11" fill="#f4d28a"/>
    <text x={base.x*40+120} y={base.y*40+45} textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="10.5" fontWeight="800" letterSpacing=".8" fill="#26372f">CURRENT TURN</text>
   </g>}
  </g>})}
  {pieces.map(piece=>{
   const [x,y]=piece.pos;
   const stacked=pieces.filter(other=>other.pos[0]===x&&other.pos[1]===y);
   const stackIndex=stacked.findIndex(other=>other.playerIndex===piece.playerIndex&&other.tokenIndex===piece.tokenIndex);
   const dx=stacked.length>1?(stackIndex%2)*12-6:0,dy=stacked.length>1?Math.floor(stackIndex/2)*12-6:0;
   const selectable=piece.playerIndex===turn&&choices.includes(piece.tokenIndex);
   const inHome=piece.player.tokens[piece.tokenIndex].progress===-1;
   const tokenOffset=inHome&&!piece.animating?0:20;
   return <g key={piece.player.color+piece.tokenIndex} className={"token-piece"+(piece.animating?" token-moving":"")+(selectable?" token-selectable":"")} transform={`translate(${x*40+tokenOffset+dx},${y*40+tokenOffset+dy})`} onClick={()=>selectable&&onMove(piece.tokenIndex)} onKeyDown={event=>{if(selectable&&(event.key==="Enter"||event.key===" ")){event.preventDefault();onMove(piece.tokenIndex)}}} tabIndex={selectable?0:-1} role={selectable?"button":undefined} aria-label={selectable?`Move ${piece.player.color} token ${piece.tokenIndex+1}`:undefined} style={{cursor:selectable?"pointer":"default"}}>
    <ellipse cy="9" rx="13.5" ry="5.5" fill="#14231d" opacity=".42"/>
    <g filter="url(#token3dShadow)">
     <path d="M-13 1 C-13 5 -8 8 0 8 C8 8 13 5 13 1 L11 -3 L-11 -3 Z" fill="#493b2d" opacity=".72"/>
     <ellipse cy="0" rx="13.5" ry="5.8" fill={PALETTE[piece.player.color]} stroke="#d4af37" strokeWidth="2"/><ellipse cy="-3.5" rx="8.5" ry="3" fill="none" stroke="#ffd54f" strokeWidth="1.8" opacity=".9"/>
     <path d="M-10 0 C-10 -7 -7 -13 -6 -18 C-5 -23 -4 -27 0 -28 C4 -27 5 -23 6 -18 C7 -13 10 -7 10 0 C7 3 -7 3 -10 0Z" fill={PALETTE[piece.player.color]} stroke="#604b37" strokeWidth="1.1"/>
     <path d="M-7 -4 C-6 -12 -4 -18 -3 -22 C-2 -25 0 -26 2 -25 C-1 -17 -1 -8 0 -3Z" fill="#ffffff" opacity=".16"/>
     <ellipse cy="-25" rx="7.8" ry="7.2" fill={`url(#token${piece.player.color[0].toUpperCase()+piece.player.color.slice(1)})`} stroke="#fff5df" strokeWidth="1.5"/>
     <ellipse cx="-2.8" cy="-28" rx="3.1" ry="1.7" transform="rotate(-22 -2.8 -28)" fill="#fff" opacity=".65"/>
     <text y="-9" textAnchor="middle" fontSize="8.5" fontWeight="900" fill="#fff" stroke="#24352d" strokeOpacity=".35" strokeWidth=".8">{piece.tokenIndex+1}</text>
     <path d="M-8 -1 Q0 2 8 -1" fill="none" stroke="#ffffff66" strokeWidth="1" strokeLinecap="round"/>
    </g>
    {selectable&&<><circle className="gold-pulse-ring" r="19" fill="none" stroke="#ffd54f" strokeWidth="3.5"/><circle r="15" fill="none" stroke="#fff3c4" strokeWidth="1.6" opacity=".9"/></>}
   </g>;
  })}
  {captureGhosts.map((ghost,i)=><g key={"ghost"+i} className="capture-ghost" transform={`translate(${ghost.pos[0]*40+20},${ghost.pos[1]*40+20}) rotate(${ghost.spin})`}><ellipse cy="9" rx="13.5" ry="5.5" fill="#14231d" opacity=".35"/><path d="M-10 0 C-10 -7 -7 -13 -6 -18 C-5 -23 -4 -27 0 -28 C4 -27 5 -23 6 -18 C7 -13 10 -7 10 0 C7 3 -7 3 -10 0Z" fill={PALETTE[ghost.color]} stroke="#fff5df" strokeWidth="1.4"/><ellipse cy="-25" rx="7.8" ry="7.2" fill={PALETTE[ghost.color]} stroke="#fff5df" strokeWidth="1.5"/></g>)}
  {captureFx&&<g key={captureFx.key} className="capture-burst" transform={`translate(${captureFx.pos[0]*40+20},${captureFx.pos[1]*40+20})`} pointerEvents="none">{[0,45,90,135,180,225,270,315].map(a=><path key={a} d="M0 -14 L4 -30 L-4 -30 Z" fill="#ffd54f" transform={`rotate(${a})`}/>)}<circle r="17" fill="none" stroke="#ffd54f" strokeWidth="4"/><text y="-34" textAnchor="middle" fontSize="19" fontWeight="900" fill="#b45309" stroke="#fff7d6" strokeWidth="3" paintOrder="stroke">💥</text></g>}
  {(()=>{const color=players[turn]?.color;if(!color)return null;const base=BASES[color];return <g
   className={`home-dice ${canRoll?"is-clickable":""} ${rolling?"is-rolling":""}`}
   transform={`translate(${base.x*40+(color==="red"||color==="blue"?210:30)},${base.y*40+(color==="red"||color==="green"?210:30)})`}
   role={canRoll?"button":undefined} tabIndex={canRoll?0:undefined}
   aria-label={canRoll?"Click to roll dice":"Dice shows "+displayValue}
   onClick={canRoll?onRoll:undefined}
   onKeyDown={canRoll?(event:any)=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();onRoll();}}:undefined}>
   <g filter="url(#homeDiceShadow)" className="dice-cube">
    <path d="M-34 -25 L-20 -41 Q-19 -43 -16 -43 L36 -43 Q40 -43 40 -39 L25 -25 Z" fill="#fffdf5" stroke="#9d9586" strokeWidth="1.5"/>
    <path d="M25 -25 L40 -39 L40 16 Q40 19 37 22 L25 34 Z" fill="#77796f" stroke="#625f55" strokeWidth="1.5"/>
    <path d="M-34 -25 Q-34 -29 -30 -29 L21 -29 Q25 -29 25 -25 L25 30 Q25 34 21 34 L-30 34 Q-34 34 -34 30 Z" fill="url(#homeDiceFace)" stroke={canRoll?"#244a3e":"#887d69"} strokeWidth={canRoll?"2.8":"2"}/>
    <path d="M-28 -22 Q-28 -24 -25 -24 L16 -24 Q19 -24 19 -21 L19 25 Q19 28 16 28 L-25 28 Q-28 28 -28 25 Z" fill="none" stroke="#ffffff" strokeOpacity=".95" strokeWidth="1.5"/>
    <path d="M-25 -26 L16 -26" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity=".9"/>
    <path d="M-27 29 Q-2 33 19 28" fill="none" stroke="#bdb5a5" strokeWidth="1.4" opacity=".75"/>
    <path d="M27 -21 L36 -30 L36 13 L27 22 Z" fill="#ffffff" opacity=".13"/>
   </g>
   {rolling?<text x="-4" y="4" textAnchor="middle" dominantBaseline="central" fontSize="35" fontWeight="800" fill="#244a3e">…</text>:<>
    {faceDots(faceLayout[displayValue].top).map(([nx,ny],dot)=><g key={"top"+dot}><ellipse cx={5+nx*14+ny*4} cy={-34+ny*4.5} rx="3.4" ry="2.1" fill="#142b22" opacity=".25"/><ellipse cx={5+nx*14+ny*4} cy={-34+ny*4.5} rx="2.9" ry="1.8" fill="#183c30"/><ellipse cx={4+nx*14+ny*4} cy={-35+ny*4.5} rx="1" ry=".65" fill="#ffffff" opacity=".32"/></g>)}
    {faceDots(faceLayout[displayValue].side).map(([nx,ny],dot)=><g key={"side"+dot}><ellipse cx={33+nx*3.1-ny*4.2} cy={-4+ny*17} rx="2.2" ry="3.2" fill="#17271f" opacity=".3"/><ellipse cx={33+nx*3.1-ny*4.2} cy={-4+ny*17} rx="1.8" ry="2.8" fill="#183c30"/><ellipse cx={32.5+nx*3.1-ny*4.2} cy={-5+ny*17} rx=".65" ry="1.1" fill="#ffffff" opacity=".3"/></g>)}
    {DICE_DOTS[displayValue].map(([dx,dy],dot)=><g key={"front"+dot} transform="translate(-4 4)"><ellipse cx={dx} cy={dy+1.8} rx="6.9" ry="6.3" fill="#0d281f" opacity=".18"/><circle cx={dx} cy={dy} r="6.7" fill="url(#homeDicePip)"/><ellipse cx={dx-2} cy={dy-2.2} rx="1.7" ry="1.2" fill="#ffffff" opacity=".3"/></g>)}
   </>}
  </g>;})()}
 </svg>;
}