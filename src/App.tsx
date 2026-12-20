import {useEffect,useRef,useState} from "react";
import {AI_DIFFICULTIES,COLORS,PALETTE,chooseAiToken,gameProgressPercent,legalTokens,moveToken,playerProgressPercent,tokenPosition,winner,type AiDifficulty,type Color,type Player} from "./game";
import {supabase} from "./supabase";
import AdminPanel from "./AdminPanel";
import ThreeBoard from "./ThreeBoard";
import TwoDBoard from "./TwoDBoard";
type Mode="local"|"ai"|"online";
// Phase A history: duration/captures/sixes/progress are only recorded for
// games finished after this change — older entries simply don't have them
// (shown as "—"), never backfilled with invented values.
type MatchRecord={id:number;date:string;mode:Mode;players:string[];winner:string;durationSeconds?:number;captures?:number;sixes?:number;progress?:number[]};
// Phase B — server history: rows from Supabase. Online matches are
// recorded by the server when a game finishes (verified); local/AI
// records are short uploads from phones (not verified). Only simple
// fields ever leave the device: date, mode, player names, winner.
type ServerMatch={id:string;played_at:string;mode:Mode;player_names:string[];winner_name:string;verified:boolean};
// One display row: either a local record or a server row. Detail fields
// (duration/captures/sixes/progress) only exist on local records.
type DisplayMatch={key:string;id:number|string;date:string;mode:Mode;players:string[];winner:string;durationSeconds?:number;captures?:number;sixes?:number;progress?:number[];source:"local"|"server"};
// Phase B — upload queue for finished local/AI matches: short records
// (players, winner, mode, date) that could not be uploaded yet.
type QueuedLocalMatch={players:string[];winner:string;mode:"local"|"ai";date:string};
const HISTORY_UPLOAD_QUEUE_KEY="mishads-ludo-history-upload-queue";
const loadUploadQueue=():QueuedLocalMatch[]=>{try{return JSON.parse(localStorage.getItem(HISTORY_UPLOAD_QUEUE_KEY)||"[]") as QueuedLocalMatch[];}catch{return [];}};
const saveUploadQueue=(queue:QueuedLocalMatch[])=>{try{localStorage.setItem(HISTORY_UPLOAD_QUEUE_KEY,JSON.stringify(queue.slice(0,50)));}catch{/* The queue stays in memory for this session if storage is unavailable. */}};
// Random per-device key used only to rate-limit uploads on the server.
// It is not a player token and is never stored in the history table.
const getSyncDeviceKey=()=>{let key=localStorage.getItem("mishads-ludo-sync-id");if(!key){key=crypto.randomUUID();localStorage.setItem("mishads-ludo-sync-id",key);}return key;};
function modeLabel(mode:Mode){return mode==="ai"?"Vs AI":mode==="online"?"Online":"Local";}
function formatDuration(totalSeconds:number){if(totalSeconds<60)return totalSeconds+" sec";const minutes=Math.floor(totalSeconds/60);if(minutes<60)return minutes+" min";const hours=Math.floor(minutes/60);return hours+" hr "+(minutes%60)+" min";}
function createPlayers(count:number,mode:Mode,names:string[]):Player[]{
 const colors:Color[]=count===2?["red","yellow"]:count===3?["red","green","yellow"]:COLORS;
 return colors.map((color,index)=>({color,name:mode==="ai"&&index>0?"Computer":(names[index]?.trim()||"Player "+(index+1)),ai:mode==="ai"&&index>0,tokens:Array.from({length:4},()=>({progress:-1}))}));
}
function Board(props:{players:Player[];turn:number;choices:number[];dice:number|null;lastDice:number|null;rolling:boolean;canRoll:boolean;onRoll:()=>void;onMove:(i:number)=>void;animatedToken:{playerIndex:number;tokenIndex:number;pos:[number,number]}|null;captureFx:{pos:[number,number];key:number}|null;captureGhosts:{color:Player["color"];pos:[number,number];spin:number}[];view:"2d"|"3d";onSwitchTo2D:()=>void}){return props.view==="3d"?<ThreeBoard {...props}/>:<TwoDBoard {...props}/>;}
function getRoomFromUrl(): string{
 try{
  const code=new URLSearchParams(window.location.search).get("room")||"";
  return /^\d{6}$/.test(code)?code:"";
 }catch{return "";}
}
function OnlinePanel({names,setNames,code,setCode,playerCount,setPlayerCount,activeCode,players,onlineIndex,onlineSeatIndices,onlinePlayers,presenceReady,error,busy,createBusy,joinBusy,onCreate,onJoin,onStart,onBack,onLeave,sharedRoomCode}:{names:string[];setNames:(v:string[])=>void;code:string;setCode:(v:string)=>void;playerCount:number;setPlayerCount:(v:number)=>void;activeCode:string|null;players:Player[];onlineIndex:number;onlineSeatIndices:number[];onlinePlayers:number[];presenceReady:boolean;error:string;busy:boolean;createBusy:boolean;joinBusy:boolean;onCreate:()=>void;onJoin:()=>void;onStart:()=>void;onBack:()=>void;onLeave:()=>void;sharedRoomCode:string}){
 const [copied,setCopied]=useState(false),[copyError,setCopyError]=useState("");
 const [linkCopied,setLinkCopied]=useState(false),[linkError,setLinkError]=useState("");
 const copyTimer=useRef<number|undefined>(undefined);
 const linkTimer=useRef<number|undefined>(undefined);
 useEffect(()=>()=>{if(copyTimer.current!==undefined)window.clearTimeout(copyTimer.current);if(linkTimer.current!==undefined)window.clearTimeout(linkTimer.current);},[]);
 // The host is player seat 0. If their presence is gone, a joined player
 // would otherwise wait on "Waiting for the host…" forever with no clue.
 const hostDisconnected=!!activeCode&&presenceReady&&!onlinePlayers.includes(0);
 const copyCode=async()=>{
  if(!activeCode)return;
  try{
   if(!navigator.clipboard?.writeText)throw new Error("Clipboard unavailable");
   await navigator.clipboard.writeText(activeCode);
   setCopyError("");setCopied(true);
   if(copyTimer.current!==undefined)window.clearTimeout(copyTimer.current);
   copyTimer.current=window.setTimeout(()=>setCopied(false),2000);
  }catch{
   setCopied(false);
   setCopyError("Copy didn't work — your room code is "+activeCode+". Please copy it manually.");
  }
 };
 // Shareable room link — kept NEXT TO the copy-code button, never instead
 // of it. The code stays the way to join by typing; the link is the
 // one-tap way to join from a message.
 const roomLink=activeCode?window.location.origin+"/?room="+activeCode:"";
 const copyLink=async()=>{
  if(!roomLink)return;
  try{
   if(!navigator.clipboard?.writeText)throw new Error("Clipboard unavailable");
   await navigator.clipboard.writeText(roomLink);
   setLinkError("");setLinkCopied(true);
   if(linkTimer.current!==undefined)window.clearTimeout(linkTimer.current);
   linkTimer.current=window.setTimeout(()=>setLinkCopied(false),2000);
  }catch{
   setLinkCopied(false);
   setLinkError("Copy didn't work — your room link is "+roomLink+". Please copy it manually.");
  }
 };
 return <div className="online-card"><button className="back-btn online-back" onClick={onBack}>← Game modes</button><span className="step">ONLINE MULTIPLAYER</span><h2>{activeCode?"Your room is ready":"Play with friends online"}</h2>
 {!activeCode?<><label className="field-label">PLAYERS ON THIS DEVICE</label><select className="online-input online-seat-select" value={playerCount} onChange={e=>setPlayerCount(Number(e.target.value))}>{[1,2,3,4].map(number=><option value={number} key={number}>{number} {number===1?"Player":"Players"}</option>)}</select><p className="online-seat-hint">{playerCount===1?"One player will use this phone.":`This phone controls ${playerCount} seats. Enter a name for each player on this phone.`}</p>{Array.from({length:playerCount},(_,i)=><label className="name-field online-name-field" key={i}><span>PLAYER {i+1} NAME</span><input className="online-input" value={names[i]||""} maxLength={20} onChange={e=>setNames(names.map((v,j)=>j===i?e.target.value:v))} placeholder={"Enter player "+(i+1)+" name"}/></label>)}</>:<><label className="field-label">YOUR PLAYER NAME</label><input className="online-input" value={names[0]||""} maxLength={20} onChange={e=>setNames([e.target.value,...names.slice(1)])} placeholder="Enter your name"/></>}
 {!activeCode?<><div className="online-actions"><button className="primary-btn" disabled={createBusy||joinBusy||names.slice(0,playerCount).some(n=>!n.trim())} onClick={onCreate}>{createBusy?"CREATING…":"CREATE ROOM"}</button><div className="online-join"><label className="field-label">JOIN WITH ROOM CODE</label><input className="online-input room-code-input" value={code} maxLength={6} inputMode="numeric" onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} placeholder="6-digit code"/><button className="secondary-btn" disabled={createBusy||joinBusy||names.slice(0,playerCount).some(n=>!n.trim())||code.length!==6} onClick={onJoin}>{joinBusy?"JOINING…":"JOIN ROOM →"}</button></div></div>{sharedRoomCode&&code===sharedRoomCode&&<p className="online-notice" role="status">🔗 You opened a shared room link — enter your name and tap JOIN ROOM → to join room {sharedRoomCode}.</p>}</>:<><div className="room-code-display"><span>ROOM CODE</span><strong>{activeCode}</strong><div className="room-share-actions"><button className="secondary-btn" type="button" onClick={()=>void copyCode()}>{copied?"Copied! ✓":"COPY CODE"}</button><button className="secondary-btn" type="button" onClick={()=>void copyLink()}>{linkCopied?"Link copied! ✓":"COPY LINK"}</button></div></div>{copyError&&<p className="online-error" role="alert">{copyError}</p>}{linkError&&<p className="online-error" role="alert">{linkError}</p>}<div className="room-player-list"><b>PLAYERS IN ROOM</b>{players.map((p,i)=><div className="room-player" key={p.color}><i style={{background:PALETTE[p.color]}}/>{p.name}{onlineSeatIndices.includes(i)?" (This device)":""}{i===0?" · Host":""}<small className={"presence-status "+(onlinePlayers.includes(i)?"is-online":"is-offline")}>{presenceReady?(onlinePlayers.includes(i)?"Connected":"Disconnected"):"Checking…"}</small></div>)}</div>{onlineIndex===0?<button className="primary-btn" disabled={players.length<2||busy} onClick={onStart}>{players.length<2?"WAITING FOR PLAYER…":"START ONLINE GAME →"}</button>:(hostDisconnected?<p className="online-warning" role="alert">The host disconnected — the game can't start. You can leave and join another room.</p>:<p className="online-waiting">Waiting for the host to start the game…</p>)}<button className="secondary-btn leave-room-btn" type="button" onClick={onLeave}>🚪 Leave room</button></>}
 {error&&<p className="online-error" role="alert">{error}</p>}<p className="footnote">4 player seats per room. Choose how many this device controls, then share the 6-digit room code.</p></div>;
}

type ChatMessage={id:number;player_index:number;player_name:string;message:string;created_at:string};
function RoomChat({roomCode,playerIndex}:{roomCode:string;playerIndex:number}){
 const [messages,setMessages]=useState<ChatMessage[]>([]);
 const [draft,setDraft]=useState("");
 const [open,setOpen]=useState(true);
 const [sending,setSending]=useState(false);
 const [error,setError]=useState("");
 const refresh=async()=>{
  const {data,error}=await supabase.rpc("ludo_chat_list",{p_code:roomCode,p_token:getOnlineToken()});
  if(error){setError(error.message);return;}
  setMessages((data||[]).slice().reverse() as ChatMessage[]);
 };
 useEffect(()=>{
  void refresh();
  const timer=window.setInterval(()=>void refresh(),2500);
  return()=>window.clearInterval(timer);
 },[roomCode]);
 const send=async()=>{
  const message=draft.trim();if(!message||sending)return;
  setSending(true);setError("");
  const {error}=await supabase.rpc("ludo_chat_send",{p_code:roomCode,p_token:getOnlineToken(),p_message:message});
  if(error)setError(error.message);else{setDraft("");await refresh();}
  setSending(false);
 };
 return <section className="room-chat">
  <button type="button" className="chat-toggle" onClick={()=>setOpen(value=>!value)} aria-expanded={open}>
   <span>CHAT</span><b>{open?"−":"＋"}</b>
  </button>
  {open&&<div className="chat-content">
   <div className="chat-messages" aria-live="polite">{messages.length===0?<p className="chat-empty">No messages yet. Say hello! 👋</p>:messages.map(item=><div className={"chat-message "+(item.player_index===playerIndex?"mine":"")} key={item.id}>
    <small>{item.player_index===playerIndex?"You":item.player_name}</small><p>{item.message}</p><time>{new Date(item.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</time>
   </div>)}</div>
   <div className="chat-compose"><input value={draft} maxLength={300} placeholder="Write a message…" onChange={event=>setDraft(event.target.value)} onKeyDown={event=>{if(event.key==="Enter")void send();}}/><button type="button" disabled={!draft.trim()||sending} onClick={()=>void send()}>{sending?"…":"SEND"}</button></div>
   {error&&<p className="chat-error">{error}</p>}
   <p className="chat-note">Temporary chat · Cleared when everyone leaves the room.</p>
  </div>}
 </section>;
}

function getOnlineToken(){let token=localStorage.getItem("mishads-ludo-player-token");if(!token){token=crypto.randomUUID();localStorage.setItem("mishads-ludo-player-token",token);}return token;}
function getSavedOnlineSession():{roomCode:string;playerIndex:number;playerIndices:number[];name:string}|null{
 try{const raw=localStorage.getItem("mishads-ludo-online-session");if(!raw)return null;const value=JSON.parse(raw);if(typeof value.roomCode==="string"&&/^\d{6}$/.test(value.roomCode)&&Number.isInteger(value.playerIndex)&&value.playerIndex>=0&&value.playerIndex<4){const seats=Array.isArray(value.playerIndices)?value.playerIndices.filter((n:number)=>Number.isInteger(n)&&n>=0&&n<4):[value.playerIndex];return {roomCode:value.roomCode,playerIndex:value.playerIndex,playerIndices:seats.length?seats:[value.playerIndex],name:typeof value.name==="string"?value.name:""};}}catch{/* Ignore invalid saved room data. */}
 return null;
}

export default function App(){
 const [mode,setMode]=useState<Mode>(()=>getSavedOnlineSession()?"online":(getRoomFromUrl()?"online":"local")),[count,setCount]=useState(2),[players,setPlayers]=useState<Player[]>([]),[turn,setTurn]=useState(0);
 const [onlineName,setOnlineName]=useState(()=>getSavedOnlineSession()?.name||""),[onlinePlayerNames,setOnlinePlayerNames]=useState<string[]>(()=>[getSavedOnlineSession()?.name||"","Player 2","Player 3","Player 4"]),[joinCode,setJoinCode]=useState(()=>getRoomFromUrl()),[activeRoomCode,setActiveRoomCode]=useState<string|null>(()=>getSavedOnlineSession()?.roomCode||null),[onlineIndex,setOnlineIndex]=useState(()=>getSavedOnlineSession()?.playerIndex||0),[onlineSeatIndices,setOnlineSeatIndices]=useState<number[]>(()=>getSavedOnlineSession()?.playerIndices||[getSavedOnlineSession()?.playerIndex??0]),[onlinePlayerCount,setOnlinePlayerCount]=useState(1),[onlineError,setOnlineError]=useState(""),[onlineNotice,setOnlineNotice]=useState(""),[onlineBusy,setOnlineBusy]=useState(false),[creatingRoom,setCreatingRoom]=useState(false),[joiningRoom,setJoiningRoom]=useState(false),[reconnectKey,setReconnectKey]=useState(0);const [onlinePlayers,setOnlinePlayers]=useState<number[]>([]),[presenceReady,setPresenceReady]=useState(false),[resetRequest,setResetRequest]=useState<any>(null);const roomChannelRef=useRef<any>(null);
 const [aiDifficulty,setAiDifficulty]=useState<AiDifficulty>(()=>{try{const saved=localStorage.getItem("mishads-ludo-ai-difficulty");return saved==="easy"||saved==="medium"||saved==="hard"?saved:"medium";}catch{return "medium";}});
 // House rule: three consecutive 6s forfeits the turn (classic Ludo King
 // rule). The streak lives in a ref so the roll callbacks always read the
 // current count, and a state mirror shows it in the turn banner.
 const sixStreakRef=useRef(0),[sixStreak,setSixStreak]=useState(0);
 const resetSixStreak=()=>{sixStreakRef.current=0;setSixStreak(0);};
 // Returns true when this roll is the third 6 in a row.
 const noteSix=(rolled:number)=>{if(rolled===6){sixStreakRef.current+=1;setSixStreak(sixStreakRef.current);return sixStreakRef.current>=3;}resetSixStreak();return false;};
 useEffect(()=>{resetSixStreak();},[turn]);
 const [theme,setTheme]=useState<"light"|"dark">(()=>{try{return localStorage.getItem("mishads-ludo-theme")==="dark"?"dark":"light";}catch{return "light";}});
 const [boardView,setBoardView]=useState<"2d"|"3d">(()=>{try{return localStorage.getItem("mishads-ludo-board-view")==="2d"?"2d":"3d";}catch{return "3d";}});
 // Phase A — per-match tracking for the history record: when the current
 // game started, how many tokens this device captured, how many 6s were
 // rolled. Reset at every game start; read when a game is won.
 const gameStartedAtRef=useRef<number|null>(null),matchCapturesRef=useRef(0),matchSixesRef=useRef(0);
 const [historyModeFilter,setHistoryModeFilter]=useState<"all"|Mode>("all");
 const [historyPlayerFilter,setHistoryPlayerFilter]=useState("all");
 const [expandedMatchId,setExpandedMatchId]=useState<number|string|null>(null);
 const [sharedMatchId,setSharedMatchId]=useState<number|string|null>(null);
 const [shareError,setShareError]=useState("");
 const shareTimer=useRef<number|undefined>(undefined);
 const [playerNames,setPlayerNames]=useState(["Player 1","Player 2","Player 3","Player 4"]);
 const [matchHistory,setMatchHistory]=useState<MatchRecord[]>(()=>{
  try{return JSON.parse(localStorage.getItem("mishads-ludo-history")||"[]") as MatchRecord[];}catch{return [];}
 });
 // Phase B — server history for the home screen, merged with the local
 // history below. Fetching is best-effort: the local history always works.
 const [serverMatches,setServerMatches]=useState<ServerMatch[]>([]);
 const [serverHistoryError,setServerHistoryError]=useState("");
 const refreshServerHistory=async()=>{
  try{
   const {data,error}=await supabase.rpc("ludo_list_public_matches",{p_limit:50});
   if(error)throw error;
   setServerMatches((data||[]) as ServerMatch[]);
   setServerHistoryError("");
  }catch{setServerHistoryError("Online history is unavailable right now — showing your local history only.");}
 };
 // Phase B — flush the queued local/AI records whenever the phone is
 // online. Failed uploads stay queued for the next try.
 const flushUploadQueue=async()=>{
  if(typeof navigator==="undefined"||!navigator.onLine)return;
  const queue=loadUploadQueue();
  if(!queue.length)return;
  const remaining:QueuedLocalMatch[]=[];
  for(const item of queue){
   try{
    const {error}=await supabase.rpc("ludo_upload_local_match",{p_player_names:item.players,p_winner_name:item.winner,p_mode:item.mode,p_played_at:item.date,p_device_key:getSyncDeviceKey()});
    if(error)remaining.push(item);
   }catch{remaining.push(item);}
  }
  saveUploadQueue(remaining);
 };
 const [dice,setDice]=useState<number|null>(null),[lastDice,setLastDice]=useState<number|null>(null),[choices,setChoices]=useState<number[]>([]),[autoMoveIndex,setAutoMoveIndex]=useState<number|null>(null),[message,setMessage]=useState("Roll the dice to begin.");const [animatedToken,setAnimatedToken]=useState<{playerIndex:number;tokenIndex:number;pos:[number,number]}|null>(null);const [captureFx,setCaptureFx]=useState<{pos:[number,number];key:number}|null>(null);const [captureGhosts,setCaptureGhosts]=useState<{color:Player["color"];pos:[number,number];spin:number}[]>([]);
 // Phase 1 (A3) — online turn timer: epoch ms when the current turn started
 // (set by the server / stamped into every state sync), plus the countdown
 // shown in the turn banner. turnStartedAtRef mirrors the state so the
 // sync helper can read the current value without a stale closure.
 const [turnStartedAt,setTurnStartedAt]=useState<number|null>(null),[turnSecondsLeft,setTurnSecondsLeft]=useState<number|null>(null);
 const turnStartedAtRef=useRef<number|null>(null),turnFallbackRef=useRef<{turn:number;at:number}|null>(null),lastSkipRef=useRef<{key:string;at:number}|null>(null);
 const [started,setStarted]=useState(false),[champion,setChampion]=useState<string|null>(null),[busy,setBusy]=useState(false),[passPending,setPassPending]=useState(false),[soundEnabled,setSoundEnabled]=useState(true);const [showRules,setShowRules]=useState(false);
 const rollTimer=useRef<number|undefined>(undefined),passTimer=useRef<number|undefined>(undefined),aiTimer=useRef<number|undefined>(undefined),tokenMoveTimer=useRef<number|undefined>(undefined);
 const audioContext=useRef<AudioContext|null>(null);
 const playSound=(kind:"roll"|"move"|"capture"|"win")=>{
  if(!soundEnabled||typeof window==="undefined")return;
  try{
   const AudioContextClass=window.AudioContext;
   if(!AudioContextClass)return;
   const ctx=audioContext.current??(audioContext.current=new AudioContextClass());
   if(ctx.state==="suspended")void ctx.resume();
   const now=ctx.currentTime;
   const tones=kind==="roll"?[{f:220,d:.07},{f:330,d:.07},{f:440,d:.09}]:kind==="capture"?[{f:520,d:.09},{f:740,d:.13}]:kind==="win"?[{f:392,d:.12},{f:494,d:.12},{f:587,d:.12},{f:784,d:.24}]:[{f:440,d:.08},{f:587,d:.1}];
   let offset=0;
   for(const tone of tones){
    const osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.type=kind==="roll"?"triangle":"sine";osc.frequency.setValueAtTime(tone.f,now+offset);
    gain.gain.setValueAtTime(.0001,now+offset);gain.gain.exponentialRampToValueAtTime(kind==="roll"?.045:.065,now+offset+.012);gain.gain.exponentialRampToValueAtTime(.0001,now+offset+tone.d);
    osc.connect(gain);gain.connect(ctx.destination);osc.start(now+offset);osc.stop(now+offset+tone.d+.015);offset+=tone.d+.018;
   }
  }catch{/* Audio is optional; gameplay must never depend on it. */}
 };
 const current=players[turn];
 // If seat 0 (the host) has left, any remaining player may request a reset
 // or a replay — otherwise the game could never be reset again.
 const hostDeparted=mode==="online"&&players[0]?.departed===true;
 const applyOnlineState=(state:any)=>{if(!state)return;const nextPlayers=state.players||[];const nextTurn=Number(state.turn||0);const nextDice=state.dice??null;const nextTurnStartedAt=typeof state.turnStartedAt==="number"?state.turnStartedAt:null;turnStartedAtRef.current=nextTurnStartedAt;setTurnStartedAt(nextTurnStartedAt);setPlayers(nextPlayers);setTurn(nextTurn);setDice(nextDice);setLastDice(state.lastDice??nextDice??null);setChoices(state.choices?.length?state.choices:(nextDice!==null&&nextPlayers[nextTurn]?legalTokens(nextPlayers[nextTurn],Number(nextDice),nextPlayers):[]));setMessage(state.message||"Online match");setChampion(state.champion??null);setStarted(!!state.started);setResetRequest(state.resetRequest??null);setBusy(false);setPassPending(false);};
 const syncOnlineState=async(state:any)=>{if(mode!=="online"||!activeRoomCode)return;const stamped={...state,turnStartedAt:state.turn!==turn?Date.now():(turnStartedAtRef.current??Date.now())};turnStartedAtRef.current=stamped.turnStartedAt;const {error}=await supabase.rpc("ludo_update_state",{p_code:activeRoomCode,p_token:getOnlineToken(),p_state:stamped});if(error){setOnlineError(error.message);return;}applyOnlineState(stamped);};
 const createOnlineRoom=async()=>{setCreatingRoom(true);setOnlineError("");setOnlineNotice("");try{const {data,error}=await supabase.rpc("ludo_create_room",{p_name:onlinePlayerNames[0].trim(),p_player_names:onlinePlayerNames.slice(0,onlinePlayerCount).map(n=>n.trim()),p_token:getOnlineToken(),p_player_count:onlinePlayerCount});if(error)throw error;const row=Array.isArray(data)?data[0]:data;const seats=Array.from({length:onlinePlayerCount},(_,i)=>i);setActiveRoomCode(row.room_code);setOnlineIndex(0);setOnlineSeatIndices(seats);localStorage.setItem("mishads-ludo-online-session",JSON.stringify({roomCode:row.room_code,playerIndex:0,playerIndices:seats,name:onlineName.trim()}));applyOnlineState(row.room_state);}catch(e){setOnlineError(e instanceof Error?e.message:"Could not create room");}finally{setCreatingRoom(false);}};
 const joinOnlineRoom=async()=>{setJoiningRoom(true);setOnlineError("");setOnlineNotice("");try{const {data,error}=await supabase.rpc("ludo_join_room",{p_code:joinCode,p_name:onlinePlayerNames[0].trim(),p_player_names:onlinePlayerNames.slice(0,onlinePlayerCount).map(n=>n.trim()),p_token:getOnlineToken(),p_player_count:onlinePlayerCount});if(error)throw error;const row=Array.isArray(data)?data[0]:data;const {data:seatData,error:seatError}=await supabase.rpc("ludo_get_my_seats",{p_code:row.room_code,p_token:getOnlineToken()});if(seatError)throw seatError;const seats=(seatData||[row.your_index]) as number[];setActiveRoomCode(row.room_code);setOnlineIndex(row.your_index);setOnlineSeatIndices(seats);localStorage.setItem("mishads-ludo-online-session",JSON.stringify({roomCode:row.room_code,playerIndex:row.your_index,playerIndices:seats,name:onlineName.trim()}));applyOnlineState(row.room_state);}catch(e){setOnlineError(e instanceof Error?e.message:"Could not join room");}finally{setJoiningRoom(false);}};
 const startOnlineRoom=async()=>{if(!activeRoomCode)return;setOnlineBusy(true);setOnlineError("");const {data,error}=await supabase.rpc("ludo_start_room",{p_code:activeRoomCode,p_token:getOnlineToken()});if(error)setOnlineError(error.message);else applyOnlineState(data);setOnlineBusy(false);};
 const requestOnlineReset=async()=>{
  if(!activeRoomCode||(onlineIndex!==0&&!hostDeparted)||resetRequest?.status==="pending"||onlineBusy)return;
  setOnlineBusy(true);setOnlineError("");
  const {data,error}=await supabase.rpc("ludo_request_reset",{p_code:activeRoomCode,p_token:getOnlineToken()});
  if(error)setOnlineError(error.message);else applyOnlineState(data);
  setOnlineBusy(false);
 };
 const respondOnlineReset=async(accept:boolean)=>{
  if(!activeRoomCode||!resetRequest?.id||resetRequest.status!=="pending"||onlineBusy)return;
  setOnlineBusy(true);setOnlineError("");
  const {data,error}=await supabase.rpc("ludo_respond_reset",{p_code:activeRoomCode,p_token:getOnlineToken(),p_request_id:resetRequest.id,p_accept:accept});
  if(error)setOnlineError(error.message);else applyOnlineState(data);
  setOnlineBusy(false);
 };
 useEffect(()=>{
  if(!resetRequest||resetRequest.status!=="pending")return;
  const delay=Math.max(0,Number(resetRequest.expiresAt)-Date.now());
  const timer=window.setTimeout(()=>setResetRequest((current:any)=>current?.id===resetRequest.id?{...current,status:"expired"}:current),delay);
  return()=>window.clearTimeout(timer);
 },[resetRequest?.id,resetRequest?.status]);
 useEffect(()=>{if(!onlineNotice)return;const timer=window.setTimeout(()=>setOnlineNotice(""),6000);return()=>window.clearTimeout(timer);},[onlineNotice]);


  const clearTimers=()=>{if(rollTimer.current!==undefined)window.clearTimeout(rollTimer.current);if(passTimer.current!==undefined)window.clearTimeout(passTimer.current);if(aiTimer.current!==undefined)window.clearTimeout(aiTimer.current);if(tokenMoveTimer.current!==undefined)window.clearTimeout(tokenMoveTimer.current);setAnimatedToken(null);};
 const resetGame=(modeOverride?:Mode,countOverride?:number,namesOverride?:string[])=>{clearTimers();resetSixStreak();gameStartedAtRef.current=Date.now();matchCapturesRef.current=0;matchSixesRef.current=0;setAutoMoveIndex(null);const nextMode=modeOverride??mode,nextCount=countOverride??count,nextNames=namesOverride??playerNames;if(modeOverride!==undefined)setMode(modeOverride);if(countOverride!==undefined)setCount(countOverride);if(namesOverride!==undefined)setPlayerNames(namesOverride);setPlayers(createPlayers(nextCount,nextMode,nextNames));setTurn(0);setDice(null);setLastDice(null);setChoices([]);setMessage("Roll the dice to begin.");setChampion(null);setBusy(false);setPassPending(false);setStarted(true);};
 const exitOnlineRoom=()=>{
  // Leave immediately: go back to the setup screen FIRST, then tell the
  // server and clean up the channel in the background. Waiting for the
  // leave RPC and the presence untrack before navigating left the player
  // staring at a "Disconnected" lobby for ~10s. Whether anyone else is
  // still in the room is read before navigating, so the chat is only
  // cleared when this device was the last one there.
  const code=activeRoomCode;
  const channel=roomChannelRef.current;
  const othersPresent=channel?Object.values(channel.presenceState() as Record<string,unknown[]>).flat().length>1:false;
  setMode("local");setActiveRoomCode(null);setStarted(false);setBusy(false);
  localStorage.removeItem("mishads-ludo-online-session");setOnlineError("");
  if(!code)return;
  setOnlineNotice("You left the room.");
  void (async()=>{
   try{await supabase.rpc("ludo_leave_room",{p_code:code,p_token:getOnlineToken()});}catch{/* Leaving locally still proceeds; the server cleans up on timeout. */}
   if(!channel)return;
   try{
    await channel.untrack();
    await new Promise(resolve=>window.setTimeout(resolve,250));
    if(!othersPresent)await supabase.rpc("ludo_chat_clear",{p_code:code,p_token:getOnlineToken()});
   }catch{/* Chat cleanup is best-effort if the connection is already gone. */}
  })();
 };
 const backToSetup=()=>{clearTimers();setAutoMoveIndex(null);if(mode==="online")void exitOnlineRoom();setStarted(false);setBusy(false);setPassPending(false);setDice(null);setChoices([]);};
 const nextTurn=(nextPlayers:Player[]=players)=>{clearTimers();resetSixStreak();setAutoMoveIndex(null);const next=(turn+1)%nextPlayers.length;if(mode==="online"){void syncOnlineState({players:nextPlayers,turn:next,dice:null,lastDice,choices:[],message:"Next player’s turn.",champion:null,started:true});}else{setPlayers(nextPlayers);setTurn(next);setDice(null);setChoices([]);setBusy(false);setPassPending(false);}};
 const rollDice=async()=>{
  if(!started||!current||dice!==null||busy||champion||passPending||resetRequest?.status==="pending"||(mode==="online"&&!onlineSeatIndices.includes(turn)))return;
  if(mode==="online"){setBusy(true);const {data,error}=await supabase.rpc("ludo_roll_dice",{p_code:activeRoomCode,p_token:getOnlineToken()});if(error){setOnlineError(error.message);setBusy(false);return;}const rolled=Number(data);if(rolled===6)matchSixesRef.current+=1;if(noteSix(rolled)){setBusy(false);setLastDice(rolled);setPassPending(true);void syncOnlineState({players,turn:(turn+1)%players.length,dice:null,lastDice:rolled,choices:[],message:"Three 6s in a row — turn forfeited!",champion:null,started:true});return;}const legal=legalTokens(current,rolled,players);setBusy(false);setLastDice(rolled);if(!legal.length){if(rolled===6){void syncOnlineState({players,turn,dice:null,lastDice:rolled,choices:[],message:"Six! No token can move. Roll again.",champion:null,started:true});}else{setPassPending(true);void syncOnlineState({players,turn:(turn+1)%players.length,dice:null,lastDice:rolled,choices:[],message:"No legal move. Turn passes.",champion:null,started:true});}return;}setDice(rolled);setChoices(legal);setOnlineError("");const allHome=rolled===6&&current.tokens.every(token=>token.progress===-1);const autoIndex=!current.ai&&(legal.length===1||allHome)?legal[0]:null;setMessage(autoIndex!==null?(allHome?"All tokens are home. Token "+(autoIndex+1)+" moves automatically.":"Only one legal move. Moving automatically..."):(rolled===6?"Six! Choose a token to move.":"Choose one of the highlighted tokens."));if(autoIndex!==null)setAutoMoveIndex(autoIndex);return;}
  setBusy(true);
  playSound("roll");
  // Use an unbiased cryptographic roll: reject the four excess uint32 values
  // so every face has exactly the same probability.
  const rollBuffer = new Uint32Array(1);
  const rollLimit = 0x100000000 - (0x100000000 % 6);
  let randomValue: number;
  do {
   window.crypto.getRandomValues(rollBuffer);
   randomValue = rollBuffer[0];
  } while (randomValue >= rollLimit);
  const rolled = (randomValue % 6) + 1;
  if(rolled===6)matchSixesRef.current+=1;
  rollTimer.current=window.setTimeout(()=>{
   setBusy(false);
   setLastDice(rolled);
   const legal=legalTokens(current,rolled,players);
   if(noteSix(rolled)){
    setDice(null);setChoices([]);
    setMessage("Three 6s in a row — turn forfeited!");
    setPassPending(true);passTimer.current=window.setTimeout(()=>nextTurn(),1100);
    return;
   }
   if(legal.length===0){
    setDice(null);setChoices([]);
    if(rolled===6){setMessage("Six! No token can move. Roll again.");}
    else{setMessage("No legal move. Turn passes to the next player.");setPassPending(true);passTimer.current=window.setTimeout(()=>nextTurn(),1100);}
    return;
   }
   setDice(rolled);setChoices(legal);const allHome=rolled===6&&current.tokens.every(token=>token.progress===-1);const autoIndex=!current.ai&&(legal.length===1||allHome)?legal[0]:null;if(autoIndex!==null){setAutoMoveIndex(autoIndex);setMessage(allHome?"All tokens are home. Token "+(autoIndex+1)+" moves automatically.":"Only one legal move. Moving automatically...");}else{setAutoMoveIndex(null);setMessage(rolled===6?"Six! Choose a token to move.":"Choose one of the highlighted tokens.");}
  },450);
 };
 const moveSelected=(tokenIndex:number)=>{
  if(dice===null||!choices.includes(tokenIndex)||!current||champion||resetRequest?.status==="pending"||(mode==="online"&&!onlineSeatIndices.includes(turn)))return;
  setAutoMoveIndex(null);
  const rolled=dice;
  const result=moveToken(players,turn,tokenIndex,rolled);
  if(result.players===players)return;
  if(result.captured>0)matchCapturesRef.current+=result.captured;
  const originalProgress=current.tokens[tokenIndex].progress;
  const stepsToAnimate=originalProgress===-1?1:rolled;
  const animateStep=(step:number)=>{
   const progress=originalProgress===-1?0:originalProgress+step;
   setAnimatedToken({playerIndex:turn,tokenIndex,pos:tokenPosition(current.color,{progress},tokenIndex)});
   if(step<stepsToAnimate){
    tokenMoveTimer.current=window.setTimeout(()=>animateStep(step+1),175);
    return;
   }
   tokenMoveTimer.current=window.setTimeout(()=>{
    setAnimatedToken(null);
    const finishMove=()=>{
    setPlayers(result.players);
    playSound(result.captured>0?"capture":"move");
    if(winner(result.players[turn])){
     playSound("win");
     setChampion(current.name);setMessage(current.name+" wins the game!");setDice(null);setChoices([]);if(mode==="online")void syncOnlineState({players:result.players,turn,dice:null,lastDice,choices:[],message:current.name+" wins the game!",champion:current.name,started:true});
     setMatchHistory(history=>[{id:Date.now(),date:new Date().toISOString(),mode,players:result.players.map(player=>player.name),winner:current.name,durationSeconds:gameStartedAtRef.current?Math.max(0,Math.round((Date.now()-gameStartedAtRef.current)/1000)):undefined,captures:matchCapturesRef.current,sixes:matchSixesRef.current,progress:result.players.map(player=>playerProgressPercent(player))},...history].slice(0,50));
     // Phase B — the same win is also recorded on the server. Online
     // matches are recorded (verified) so every player sees them in the
     // public history; local/AI matches are queued as short records and
     // uploaded when the phone is online. Both are best-effort: a failed
     // record must never break the win screen.
     if(mode==="online"){
      void (async()=>{try{await supabase.rpc("ludo_record_online_match",{p_player_names:result.players.map(player=>player.name),p_winner_name:current.name});void refreshServerHistory();}catch{/* This match stays in the local history only. */}})();
     }else{
      const queued=loadUploadQueue();
      queued.push({players:result.players.map(player=>player.name),winner:current.name,mode:mode as "local"|"ai",date:new Date().toISOString()});
      saveUploadQueue(queued);
      void flushUploadQueue();
     }
     return;
    }
    if(rolled===6||result.captured>0||result.finished){
     const msg=result.finished?"Token reached the centre! You get another turn.":result.captured>0?"Captured "+result.captured+" opponent token"+(result.captured>1?"s":"")+"! You get another turn.":"Six! You get another turn.";setDice(null);setChoices([]);setMessage(msg);if(mode==="online")void syncOnlineState({players:result.players,turn,dice:null,lastDice,choices:[],message:msg,champion:null,started:true});
     return;
    }
    nextTurn(result.players);
    };
    if(result.captured>0){
     const landPos=tokenPosition(current.color,{progress:originalProgress===-1?0:originalProgress+rolled},tokenIndex);
     setCaptureFx({pos:landPos,key:Date.now()});
     const ghosts=result.players.flatMap((player,pi)=>player.tokens.map((token,ti)=>({player,pi,ti,token})).filter(({pi,ti,token})=>pi!==turn&&token.progress===-1&&players[pi].tokens[ti].progress!==-1).map(({player,ti})=>({color:player.color,from:tokenPosition(player.color,players[result.players.indexOf(player)].tokens[ti],ti),to:(()=>{const spot=tokenPosition(player.color,{progress:-1},ti);return [spot[0]-0.5,spot[1]-0.5] as [number,number];})()})));
     const ghostStart=Date.now();
     const ghostTick=()=>{
      const t=Math.min(1,(Date.now()-ghostStart)/650);
      const ease=1-Math.pow(1-t,3);
      setCaptureGhosts(ghosts.map(g=>({color:g.color,pos:[g.from[0]+(g.to[0]-g.from[0])*ease,g.from[1]+(g.to[1]-g.from[1])*ease-Math.sin(t*Math.PI)*1.6] as [number,number],spin:t*320})));
      if(t<1){tokenMoveTimer.current=window.setTimeout(ghostTick,30);return;}
      setCaptureGhosts([]);setCaptureFx(null);finishMove();
     };
     ghostTick();
    }else finishMove();
   },175);
  };
  setChoices([]);
  animateStep(1);
 };
 useEffect(()=>{if(autoMoveIndex===null||dice===null||!choices.includes(autoMoveIndex)||!started||champion||busy||resetRequest?.status==="pending"||(mode==="online"&&!onlineSeatIndices.includes(turn)))return;const timer=window.setTimeout(()=>{moveSelected(autoMoveIndex);setAutoMoveIndex(null);},700);return()=>window.clearTimeout(timer);},[autoMoveIndex,dice,choices,started,champion,busy,resetRequest?.status,mode,onlineSeatIndices,turn,players]);
 useEffect(()=>{
  if(!started||mode==="online"||!current?.ai||champion||busy||passPending)return;
  aiTimer.current=window.setTimeout(()=>{
   if(dice===null)rollDice();
   else if(choices.length)moveSelected(chooseAiToken(players,turn,dice,choices,aiDifficulty));
  },850);
  return()=>{if(aiTimer.current!==undefined)window.clearTimeout(aiTimer.current)};
 },[started,current?.ai,turn,dice,choices,busy,champion,passPending,players,aiDifficulty]);
 // Online turn timer (Phase 1 / A3): 45 seconds per turn. When the time runs
 // out, my own turn rolls the dice or auto-moves with the AI pick; anyone
 // else's idle turn is skipped on the server (ludo_skip_turn) so a missing
 // player can never stall the game. Rooms created before turnStartedAt
 // existed fall back to a local 45s window per turn (the server also treats
 // a missing turnStartedAt as timed out).
 useEffect(()=>{
  if(mode!=="online"||!started||champion||!activeRoomCode||!players.length)return;
  const tick=()=>{
   let startedAt=turnStartedAt;
   if(startedAt===null){
    if(turnFallbackRef.current?.turn!==turn)turnFallbackRef.current={turn,at:Date.now()};
    startedAt=turnFallbackRef.current.at;
   }
   const left=Math.max(0,Math.ceil(45-(Date.now()-startedAt)/1000));
   setTurnSecondsLeft(left);
   if(left>0)return;
   if(onlineSeatIndices.includes(turn)){
    if(dice===null){if(!busy)void rollDice();}
    else if(choices.length){const pick=chooseAiToken(players,turn,dice,choices,"medium");if(pick>=0)setAutoMoveIndex(pick);}
    return;
   }
   const key=turn+":"+(turnStartedAt??0);
   const last=lastSkipRef.current;
   if(last&&last.key===key&&Date.now()-last.at<10000)return;
   lastSkipRef.current={key,at:Date.now()};
   void (async()=>{
    const {error}=await supabase.rpc("ludo_skip_turn",{p_code:activeRoomCode,p_token:getOnlineToken()});
    if(error)return; // server says the turn has not timed out (clock skew) — retry on a later tick
    const {data}=await supabase.rpc("ludo_get_room",{p_code:activeRoomCode,p_token:getOnlineToken()});
    const row=Array.isArray(data)?data[0]:data;
    if(row?.room_state)applyOnlineState(row.room_state);
   })();
  };
  tick();
  const id=window.setInterval(tick,1000);
  return()=>window.clearInterval(id);
 },[mode,started,champion,activeRoomCode,turn,turnStartedAt,dice,choices,busy,players,onlineSeatIndices]);
 useEffect(()=>()=>clearTimers(),[]);
 useEffect(()=>{
  if(!activeRoomCode||mode!=="online")return;
  let cancelled=false;
  const refreshRoom=async()=>{
   const {data,error}=await supabase.rpc("ludo_get_room",{p_code:activeRoomCode,p_token:getOnlineToken()});
   if(cancelled)return;
   if(error){setOnlineError(error.message);return;}
   const row=Array.isArray(data)?data[0]:data;
   const {data:seatData,error:seatError}=await supabase.rpc("ludo_get_my_seats",{p_code:activeRoomCode,p_token:getOnlineToken()});
   if(cancelled)return;
   if(seatError){setOnlineError(seatError.message);return;}
   const seats=(seatData||[row?.your_index??onlineIndex]) as number[];
   setOnlineSeatIndices(current=>current.length===seats.length&&current.every((seat,index)=>seat===seats[index])?current:seats);
   localStorage.setItem("mishads-ludo-online-session",JSON.stringify({roomCode:activeRoomCode,playerIndex:row?.your_index??onlineIndex,playerIndices:seats,name:onlineName.trim()}));
   if(row?.room_state)applyOnlineState(row.room_state);
  };
  setPresenceReady(false);
  setOnlinePlayers([]);
  const channel=supabase.channel("ludo-room-"+activeRoomCode+"-"+reconnectKey);roomChannelRef.current=channel;
  channel
   .on("postgres_changes",{event:"UPDATE",schema:"public",table:"ludo_rooms",filter:"code=eq."+activeRoomCode},payload=>{
    if(!cancelled)applyOnlineState((payload.new as any).state);
   })
   .on("presence",{event:"sync"},()=>{
    if(cancelled)return;
    const state=channel.presenceState<{playerIndex:number;playerIndices?:number[];name:string}>();
    const connected=Object.values(state).flat().flatMap(meta=>Array.isArray(meta.playerIndices)?meta.playerIndices:[meta.playerIndex]).filter(index=>Number.isInteger(index));
    setOnlinePlayers(Array.from(new Set(connected)));
    setPresenceReady(true);
   })
   .subscribe(status=>{
    if(status==="SUBSCRIBED"){
     void refreshRoom();
     void channel.track({playerIndex:onlineIndex,playerIndices:onlineSeatIndices,name:onlineName.trim(),onlineAt:new Date().toISOString()});
    }
    else if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"){
     setOnlineError("Room connection interrupted. Reconnecting…");
    }
   });
  return()=>{cancelled=true;if(roomChannelRef.current===channel)roomChannelRef.current=null;void supabase.removeChannel(channel);};
 },[activeRoomCode,mode,reconnectKey,onlineIndex,onlineName]);
 useEffect(()=>{
  if(!activeRoomCode||mode!=="online")return;
  const reconnect=()=>{if(document.visibilityState==="visible"&&navigator.onLine){setOnlineError("");setReconnectKey(value=>value+1);}};
  window.addEventListener("online",reconnect);
  window.addEventListener("pageshow",reconnect);
  document.addEventListener("visibilitychange",reconnect);
  return()=>{window.removeEventListener("online",reconnect);window.removeEventListener("pageshow",reconnect);document.removeEventListener("visibilitychange",reconnect);};
 },[activeRoomCode,mode]);
 // Online games start through applyOnlineState, not resetGame — stamp the
 // match start (and reset the per-match counters) when a game begins here.
 useEffect(()=>{if(started&&gameStartedAtRef.current===null){gameStartedAtRef.current=Date.now();matchCapturesRef.current=0;matchSixesRef.current=0;}if(!started)gameStartedAtRef.current=null;},[started]);
 useEffect(()=>{try{localStorage.setItem("mishads-ludo-ai-difficulty",aiDifficulty);}catch{/* Difficulty remains available for this session if storage is unavailable. */}},[aiDifficulty]);
 useEffect(()=>{try{localStorage.setItem("mishads-ludo-history",JSON.stringify(matchHistory));}catch{/* History remains available for this session if storage is unavailable. */}},[matchHistory]);
 useEffect(()=>{try{localStorage.setItem("mishads-ludo-theme",theme);}catch{/* Theme remains available for this session if storage is unavailable. */}},[theme]);
 useEffect(()=>{try{localStorage.setItem("mishads-ludo-board-view",boardView);}catch{/* Board view remains available for this session if storage is unavailable. */}},[boardView]);
 // Phase B — load the server's public history once, and flush any queued
 // local/AI uploads whenever the phone comes back online.
 useEffect(()=>{void refreshServerHistory();void flushUploadQueue();const onOnline=()=>void flushUploadQueue();window.addEventListener("online",onOnline);return()=>window.removeEventListener("online",onOnline);},[]);
 // ---- Phase A: history dashboard, filters, detail, rematch, share ----
 // Phase B: the home history merges the device's local records with the
 // server's public online records, newest first. An online match finished
 // on this device exists in both places — the server row (verified) wins
 // and the local copy is dropped from the display.
 const displayHistory:DisplayMatch[]=(()=>{
  const local:DisplayMatch[]=matchHistory.map(match=>({key:"local-"+match.id,id:match.id,date:match.date,mode:match.mode,players:match.players,winner:match.winner,durationSeconds:match.durationSeconds,captures:match.captures,sixes:match.sixes,progress:match.progress,source:"local"}));
  const server:DisplayMatch[]=serverMatches.map(match=>({key:"srv-"+match.id,id:match.id,date:match.played_at,mode:match.mode,players:match.player_names,winner:match.winner_name,source:"server"}));
  const merged=[...server];
  for(const item of local){
   const dup=item.mode==="online"&&server.some(s=>s.winner===item.winner&&s.players.length===item.players.length&&s.players.every((name,i)=>name===item.players[i])&&Math.abs(new Date(s.date).getTime()-new Date(item.date).getTime())<120000);
   if(!dup)merged.push(item);
  }
  return merged.sort((a,b)=>new Date(b.date).getTime()-new Date(a.date).getTime());
 })();
 // Win streaks are read oldest-first: a player's streak only survives
 // their own matches, so a loss resets it and a match they sat out
 // leaves it alone.
 const playerStreaks=(()=>{const streaks:Record<string,{current:number;best:number}>={};for(const match of [...displayHistory].reverse()){for(const name of match.players){streaks[name]??={current:0,best:0};if(name===match.winner){streaks[name].current+=1;streaks[name].best=Math.max(streaks[name].best,streaks[name].current);}else{streaks[name].current=0;}}}return streaks;})();
 const bestStreakEntry=Object.entries(playerStreaks).sort((a,b)=>b[1].best-a[1].best||b[1].current-a[1].current)[0];
 const longestMatch=displayHistory.reduce<DisplayMatch|null>((best,match)=>match.durationSeconds!==undefined&&(!best||(best.durationSeconds??0)<match.durationSeconds)?match:best,null);
 const mostCapturesMatch=displayHistory.reduce<DisplayMatch|null>((best,match)=>match.captures!==undefined&&(!best||(best.captures??0)<match.captures)?match:best,null);
 const historyPlayerNames=Array.from(new Set(displayHistory.flatMap(match=>match.players))).sort();
 const filteredHistory=displayHistory.filter(match=>(historyModeFilter==="all"||match.mode===historyModeFilter)&&(historyPlayerFilter==="all"||match.players.includes(historyPlayerFilter)));
 const matchSummary=(match:DisplayMatch)=>{const others=match.players.filter(name=>name!==match.winner);let text=match.winner+" won"+(others.length?" vs "+others.join(", "):"")+" — Ludo ("+modeLabel(match.mode)+")";if(match.durationSeconds!==undefined)text+=", "+formatDuration(match.durationSeconds);if(match.captures!==undefined)text+=", "+match.captures+" capture"+(match.captures===1?"":"s");return text;};
 const shareMatch=async(match:DisplayMatch)=>{const text=matchSummary(match);try{if(navigator.share){await navigator.share({text});return;}if(!navigator.clipboard?.writeText)throw new Error("Clipboard unavailable");await navigator.clipboard.writeText(text);setShareError("");setSharedMatchId(match.id);if(shareTimer.current!==undefined)window.clearTimeout(shareTimer.current);shareTimer.current=window.setTimeout(()=>setSharedMatchId(null),2000);}catch(error){if(error instanceof Error&&error.name==="AbortError")return;setSharedMatchId(null);setShareError("Sharing didn't work — copy this: "+text);}};
 const rematch=(match:DisplayMatch)=>{
  setExpandedMatchId(null);
  if(match.mode==="online"){
   // Online rematch never rejoins the old room: it opens the online
   // setup screen with the same player count and names, ready to create
   // or join a fresh room.
   setMode("online");setStarted(false);setActiveRoomCode(null);
   setOnlinePlayerCount(Math.min(4,Math.max(1,match.players.length)));
   setOnlinePlayerNames(Array.from({length:4},(_,i)=>match.players[i]||"Player "+(i+1)));
   setOnlineName(match.players[0]||"");
   return;
  }
  // Local / Vs AI rematch starts immediately with the same players.
  resetGame(match.mode,match.players.length,match.players);
 };
 const playerStats=displayHistory.reduce<Record<string,{played:number;won:number}>>((stats,match)=>{
  for(const name of match.players){stats[name]??={played:0,won:0};stats[name].played+=1;if(name===match.winner)stats[name].won+=1;}
  return stats;
 },{});
 const rankedStats=Object.entries(playerStats).sort((a,b)=>b[1].won-a[1].won||b[1].played-a[1].played);
 // Phase C — the hidden admin route. The panel itself handles the PIN;
 // this only decides which screen to show.
 if(typeof window!=="undefined"&&window.location.pathname==="/admin")return <AdminPanel/>;
 return <main className="app-shell" data-theme={theme}>
  <header className="topbar"><div className="brand"><div className="brand-mark">M</div><div><strong>MISHAD'S LUDO</strong><small>THE CLASSIC. YOUR WAY.</small></div></div><div className="header-actions"><button className="rules-header-btn" type="button" onClick={()=>setShowRules(true)} aria-label="How to play Ludo"><span aria-hidden="true">?</span><span>How to play</span></button><button className="sound-header-toggle" type="button" onClick={()=>setSoundEnabled(value=>!value)} aria-label={soundEnabled?"Turn sound off":"Turn sound on"} aria-pressed={soundEnabled} title={soundEnabled?"Sound on":"Sound off"}>{soundEnabled?"🔊":"🔇"}</button><button className="theme-toggle" type="button" onClick={()=>setTheme(value=>value==="light"?"dark":"light")} aria-label={theme==="light"?"Switch to night mode":"Switch to light mode"} aria-pressed={theme==="dark"}><span aria-hidden="true">{theme==="light"?"☾":"☀"}</span><span>{theme==="light"?"Night Mode":"Light Mode"}</span></button><span className="edition">A MISHAD ORIGINAL</span></div></header>
  {mode==="online"&&activeRoomCode&&<div className="room-communication"><RoomChat roomCode={activeRoomCode} playerIndex={onlineIndex}/></div>}
  {!started?<section className="setup-wrap">
   <div className="hero"><span className="eyebrow">A timeless game, made for good company</span><h1>Gather around.<br/><em>Let’s play.</em></h1><p>Bring everyone together for a classic game of Ludo.</p></div>
   
   {onlineNotice&&<p className="online-notice" role="status">{onlineNotice}</p>}
   <div className="setup-card"><span className="step">01 / GAME SETUP</span><h2>Choose how you want to play</h2>
    {mode==="online"?<OnlinePanel names={onlinePlayerNames} setNames={values=>{setOnlinePlayerNames(values);setOnlineName(values[0]||"");}} code={joinCode} setCode={setJoinCode} playerCount={onlinePlayerCount} setPlayerCount={setOnlinePlayerCount} activeCode={activeRoomCode} players={players} onlineIndex={onlineIndex} onlineSeatIndices={onlineSeatIndices} onlinePlayers={onlinePlayers} presenceReady={presenceReady} error={onlineError} busy={onlineBusy} createBusy={creatingRoom} joinBusy={joiningRoom} onCreate={createOnlineRoom} onJoin={joinOnlineRoom} onStart={startOnlineRoom} onBack={()=>void exitOnlineRoom()} onLeave={()=>void exitOnlineRoom()} sharedRoomCode={getRoomFromUrl()}/>:<>
    <div className="mode-grid">
     <button className={"mode-card "+(mode==="local"?"selected":"")} onClick={()=>setMode("local")}><span className="mode-icon">♟</span><span><b>Local Player</b><small>Pass one device between players</small></span></button>
     <button className={"mode-card "+(mode==="ai"?"selected":"")} onClick={()=>setMode("ai")}><span className="mode-icon">✦</span><span><b>AI Player</b><small>Play against computer opponents</small></span></button>
     <button className="mode-card" onClick={()=>setMode("online")}><span className="mode-icon">◎</span><span><b>Online Multiplayer</b><small>Create a room or join friends</small></span></button>
    </div>
    <label className="field-label">NUMBER OF PLAYERS</label><div className="player-count">{[2,3,4].map(number=><button key={number} className={count===number?"selected":""} onClick={()=>setCount(number)}>{number} Players</button>)}</div>
    <label className="field-label name-field-label">PLAYER NAMES</label><div className="name-fields">{Array.from({length:count},(_,index)=><label className="name-field" key={index}><span>{mode==="ai"&&index>0?"COMPUTER":"PLAYER "+(index+1)}</span><input value={mode==="ai"&&index>0?"Computer":playerNames[index]} disabled={mode==="ai"&&index>0} maxLength={20} onChange={event=>setPlayerNames(values=>values.map((name,i)=>i===index?event.target.value:name))} placeholder={"Player "+(index+1)}/></label>)}</div>
    {mode==="ai"&&<><label className="field-label">AI DIFFICULTY</label><div className="difficulty-grid" role="group" aria-label="AI difficulty">{AI_DIFFICULTIES.map(level=><button key={level.id} type="button" className={"difficulty-card"+(aiDifficulty===level.id?" selected":"")} onClick={()=>setAiDifficulty(level.id)} aria-pressed={aiDifficulty===level.id}><b>{level.label}</b><small>{level.hint}</small></button>)}</div></>}
    <button className="primary-btn" onClick={()=>resetGame()}>START NEW GAME <span>→</span></button><p className="footnote">Free to play · No account needed · Made by Mishad</p>
    </>}
   </div>
   {<section className="history-panel"><div className="history-heading"><div><span className="step">MATCH HISTORY</span><h2>Match History &amp; Statistics</h2></div><div className="history-heading-actions"><span className="history-total">{displayHistory.length} MATCHES</span>{matchHistory.length>0&&<button className="history-clear" type="button" onClick={()=>{setMatchHistory([]);setExpandedMatchId(null);}}>Clear history</button>}</div></div>
    {serverHistoryError&&<p className="history-share-error" role="alert">{serverHistoryError}</p>}
    {displayHistory.length===0?<p className="history-empty">No matches yet — play your first game! Finished games will show up here with the winner, the mode and the date.</p>:<>
    <div className="history-stats"><div><strong>{displayHistory.length}</strong><span>Matches played</span></div><div><strong>{bestStreakEntry?bestStreakEntry[1].best+" in a row":"—"}</strong><span>Best win streak{bestStreakEntry?" · "+bestStreakEntry[0]:""}</span></div><div><strong>{longestMatch&&longestMatch.durationSeconds!==undefined?formatDuration(longestMatch.durationSeconds):"—"}</strong><span>Longest match{longestMatch?" · "+longestMatch.winner+" won":""}</span></div><div><strong>{mostCapturesMatch&&mostCapturesMatch.captures!==undefined?String(mostCapturesMatch.captures):"—"}</strong><span>Most captures in one match{mostCapturesMatch?" · "+mostCapturesMatch.winner:""}</span></div></div>
    <div className="history-columns"><div className="history-block"><h3>Player Statistics</h3>{rankedStats.map(([name,stat])=><div className="history-player" key={name}><span>{name}</span><small>{stat.won} wins · {stat.played} played · best streak {playerStreaks[name]?.best??0}</small><b>{stat.played?Math.round(stat.won/stat.played*100):0}%</b></div>)}</div>
     <div className="history-block"><h3>Recent Matches</h3>
      <div className="history-filters"><label><span>MODE</span><select value={historyModeFilter} onChange={e=>setHistoryModeFilter(e.target.value as "all"|Mode)} aria-label="Filter matches by mode"><option value="all">All modes ({displayHistory.length})</option><option value="local">Local ({displayHistory.filter(match=>match.mode==="local").length})</option><option value="ai">Vs AI ({displayHistory.filter(match=>match.mode==="ai").length})</option><option value="online">Online ({displayHistory.filter(match=>match.mode==="online").length})</option></select></label><label><span>PLAYER</span><select value={historyPlayerFilter} onChange={e=>setHistoryPlayerFilter(e.target.value)} aria-label="Filter matches by player"><option value="all">All players</option>{historyPlayerNames.map(name=><option value={name} key={name}>{name}</option>)}</select></label></div>
      {filteredHistory.length===0?<p className="history-empty">No matches match these filters. Try another mode or player.</p>:<p className="history-filter-count">Showing {filteredHistory.length} of {displayHistory.length} matches · newest first</p>}
      {filteredHistory.map(match=><div className={"history-match"+(expandedMatchId===match.id?" is-open":"")} key={match.key} role="button" tabIndex={0} aria-expanded={expandedMatchId===match.id} onClick={()=>setExpandedMatchId(value=>value===match.id?null:match.id)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setExpandedMatchId(value=>value===match.id?null:match.id);}}}><div><b>{match.winner} won</b><small>{new Date(match.date).toLocaleDateString()} · {modeLabel(match.mode)} · {match.players.length} players{match.source==="server"?" · Server record":""}</small></div><span className="history-expand" aria-hidden="true">›</span>{expandedMatchId===match.id&&<div className="history-detail" onClick={e=>e.stopPropagation()}>
       <div className="history-detail-row"><span>Date</span><b>{new Date(match.date).toLocaleString([],{dateStyle:"medium",timeStyle:"short"})}</b></div>
       <div className="history-detail-row"><span>Mode</span><b>{modeLabel(match.mode)}</b></div>
       <div className="history-detail-row"><span>Winner</span><b>{match.winner}</b></div>
       {match.players.map((name,index)=><div className="history-detail-row" key={name}><span>{name}</span><b>{match.progress?.[index]!==undefined?match.progress[index]+"% progress":"—"}</b></div>)}
       <div className="history-detail-row"><span>Duration</span><b>{match.durationSeconds!==undefined?formatDuration(match.durationSeconds):"—"}</b></div>
       <div className="history-detail-row"><span>Captures</span><b>{match.captures!==undefined?String(match.captures):"—"}</b></div>
       <div className="history-detail-row"><span>Sixes rolled</span><b>{match.sixes!==undefined?String(match.sixes):"—"}</b></div>
       <div className="history-actions"><button className="history-rematch" type="button" onClick={e=>{e.stopPropagation();rematch(match);}}>↻ Rematch</button><button className="history-share" type="button" onClick={e=>{e.stopPropagation();void shareMatch(match);}}>{sharedMatchId===match.id?"Copied! ✓":"Share result"}</button></div>
       {shareError&&<p className="history-share-error" role="alert">{shareError}</p>}
      </div>}</div>)}
     </div></div>
    </>}
   </section>}

  </section>:<section className="play-wrap">
   {champion&&<div className="winner-celebration" role="status" aria-live="assertive"><div className="winner-confetti" aria-hidden="true">{Array.from({length:18},(_,i)=><i key={i} style={{"--piece":i} as React.CSSProperties}/>)}</div><div className="winner-content"><span className="winner-kicker">GAME COMPLETE</span><strong>{champion} wins!</strong><p>Well played. Ready for another round?</p><button className="winner-replay" onClick={mode==="online"?()=>void requestOnlineReset():()=>resetGame()} disabled={mode==="online"&&((onlineIndex!==0&&!hostDeparted)||onlineBusy||resetRequest?.status==="pending")}>{mode==="online"?"REQUEST REPLAY":"PLAY AGAIN"} <span>↻</span></button></div></div>}
   {mode==="online"&&resetRequest&&<div className="reset-request" role="status">
    {resetRequest.status==="pending"?<>
     <b>Host requested a game reset</b>
     <p>Approval: {(resetRequest.approvals||[]).length}/{resetRequest.required} devices · 60-second response window.</p>
     {onlineIndex!==0&&<div className="reset-actions"><button type="button" disabled={onlineBusy||Date.now()>Number(resetRequest.expiresAt)} onClick={()=>void respondOnlineReset(true)}>ACCEPT RESET</button><button type="button" disabled={onlineBusy||Date.now()>Number(resetRequest.expiresAt)} onClick={()=>void respondOnlineReset(false)}>DECLINE</button></div>}
    </>:resetRequest.status==="declined"?<p>A player declined the reset. The game was not reset.</p>:resetRequest.status==="expired"?<p>Reset request expired. The game was not reset.</p>:resetRequest.status==="approved"?<p>Everyone approved. The game has been reset.</p>:null}
   </div>}
   <div className="game-heading"><button className="back-btn" onClick={backToSetup}>← Setup</button><div className="game-heading-actions"><div className="board-view-switch" role="group" aria-label="Board view"><button type="button" className={boardView==="2d"?"selected":""} aria-pressed={boardView==="2d"} onClick={()=>setBoardView("2d")}>2D</button><button type="button" className={boardView==="3d"?"selected":""} aria-pressed={boardView==="3d"} onClick={()=>setBoardView("3d")}>3D</button></div>{mode==="online"?<><button className="back-btn" onClick={backToSetup} disabled={onlineBusy}>🚪 Leave</button>{(onlineIndex===0||hostDeparted)&&<button className="back-btn" onClick={()=>void requestOnlineReset()} disabled={onlineBusy||resetRequest?.status==="pending"}>↻ Request Reset</button>}</>:<button className="back-btn" onClick={()=>resetGame()}>↻ Restart</button>}</div></div>
   <div className="game-status">
    <div className="turn-banner" style={{borderColor:current?PALETTE[current.color]:undefined,boxShadow:current?`0 10px 30px ${PALETTE[current.color]}55,inset 0 0 0 1px ${PALETTE[current.color]}66`:undefined}}><i className="turn-dot" style={{background:current?PALETTE[current.color]:"#8a9187"}} aria-hidden="true"/><div><span className="turn-label">{champion?"GAME OVER":"CURRENT TURN"}</span><strong>{champion?champion+" wins the game!":current?current.name+"’s turn":"Your turn"}</strong></div>{sixStreak>0&&!champion&&<span className="turn-dice six-streak" title="Consecutive sixes — three in a row forfeits the turn">🔥 6 ×{sixStreak}</span>}{mode==="ai"&&<span className="turn-dice ai-chip" title="AI difficulty">🤖 {aiDifficulty==="easy"?"Easy":aiDifficulty==="hard"?"Hard":"Medium"}</span>}{(dice??lastDice)!==null&&<span className="turn-dice">🎲 {dice??lastDice}</span>}{mode==="online"&&started&&!champion&&turnSecondsLeft!==null&&<span className={"turn-timer"+(turnSecondsLeft<=10?" is-low":"")} title="Time left for this turn">⏱ {turnSecondsLeft}s</span>}</div>
    <p className="game-message" role="status" aria-live="polite">{message}</p>
    <div className="score-list">{players.map((player,index)=><div className={"score-row"+(index===turn&&!champion?" is-turn":"")+(player.departed?" is-left":"")} key={player.color}><i style={{background:PALETTE[player.color]}} aria-hidden="true"/><span>{player.name}</span>{player.departed&&<small className="score-left">left</small>}<span className="score-dots">{player.tokens.map((token,tokenIndex)=><b key={tokenIndex} className={token.progress===56?"done":""}>●</b>)}</span><small>{playerProgressPercent(player)}% · {player.tokens.filter(token=>token.progress===56).length}/4 home</small></div>)}</div>
    <p className="game-progress" aria-live="polite">Game progress: {gameProgressPercent(players)}% — each token counts its journey from base (0%) to the centre (100%).</p>
   </div>
   <div className="game-layout"><div className="board-frame"><Board view={boardView} players={players} turn={turn} choices={mode==="online"&&(!onlineSeatIndices.includes(turn)||resetRequest?.status==="pending")?[]:choices} dice={dice} lastDice={lastDice} rolling={busy} canRoll={started&&dice===null&&!busy&&!champion&&!passPending&&!current?.ai&&resetRequest?.status!=="pending"&&(mode!=="online"||onlineSeatIndices.includes(turn))} onRoll={()=>void rollDice()} onMove={moveSelected} animatedToken={animatedToken} captureFx={captureFx} captureGhosts={captureGhosts} onSwitchTo2D={()=>setBoardView("2d")}/></div>
    
   </div>
  </section>}
  {!started&&<footer>© {new Date().getFullYear()} Mishad's Ludo <span>·</span> MISHAD EDITION</footer>}
  {showRules&&<div className="rules-modal" role="dialog" aria-modal="true" aria-label="How to play Ludo" onClick={()=>setShowRules(false)}><div className="rules-card" onClick={event=>event.stopPropagation()}><button className="rules-close" type="button" onClick={()=>setShowRules(false)} aria-label="Close rules">✕</button><span className="step">HOW TO PLAY</span><h2>How to play Ludo</h2><ol><li>Roll a <b>6</b> to move a token out of your base onto the board.</li><li>Tap a highlighted token to move it. Roll a 6, capture an opponent, or bring a token home to roll again.</li><li>Land on an opponent’s token to send it back to its base — except on a safe <b>✦</b> square, where tokens can’t be captured.</li><li>Two tokens of the same colour on one square form a blockade: <b>opponents</b> can’t pass through it. Your own tokens can stack together on one square.</li><li><b>Three 6s in a row forfeits your turn</b> — roll a third 6 and the turn passes to the next player.</li><li>You need an exact roll to reach the centre. First to bring all <b>4 tokens home</b> wins!</li></ol><button className="primary-btn" type="button" onClick={()=>setShowRules(false)}>GOT IT</button></div></div>}
 </main>;
}
