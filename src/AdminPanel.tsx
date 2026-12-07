import {useEffect,useState} from "react";
import {supabase} from "./supabase";

// Phase C — admin panel, hidden route /admin (no link on the home page).
// Simple records only, exactly as decided: date/time, mode, player names,
// winner. No captures, no sixes, no join/leave logs — the server stays
// light; players see full detail on their own phones at match end.
//
// PIN security: the PIN is checked by Supabase RPCs, never only in this
// file. It lives only in this component's state while the panel is open —
// never in localStorage, never in code, never in a commit. No PIN is
// configured by the migration; the owner sets it here the first time.
type AdminMatch={id:string;played_at:string;mode:string;player_names:string[];winner_name:string;verified:boolean;hidden:boolean};
type AdminStats={total_matches:number;total_players:number;online_matches:number;local_ai_matches:number;hidden_matches:number;daily:{day:string;matches:number;players:number}[]};
type LocalByName={name:string;played:number;won:number};

const ADMIN_CSS=`
.admin-shell{max-width:920px;margin:0 auto;padding:28px 18px 60px;color:#24372f;font-family:inherit}
.admin-shell h1{font-size:24px;margin:6px 0 4px}
.admin-shell h2{font-size:16px;margin:26px 0 10px}
.admin-shell p{font-size:13px;line-height:1.6;color:#5b665c}
.admin-card{padding:20px;border:1px solid #d7d0bd;border-radius:14px;background:#f7f4ec;box-shadow:0 18px 45px #0003}
.admin-pin-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.admin-pin-row input{flex:1;min-width:140px;padding:12px;border:1px solid #c9bfa9;border-radius:10px;background:#fff;font-size:16px;letter-spacing:4px}
.admin-btn{padding:12px 18px;border:none;border-radius:10px;background:#244a3e;color:#f7f4ec;font-weight:800;font-size:12px;letter-spacing:.5px;cursor:pointer}
.admin-btn:disabled{opacity:.5;cursor:default}
.admin-btn.secondary{background:transparent;border:1px solid #c9a66b;color:#8b6c37}
.admin-btn.danger{background:transparent;border:1px solid #b0523c;color:#b0523c}
.admin-error{color:#a03d2a;font-size:12px;margin-top:10px}
.admin-note{color:#7d887d;font-size:12px;margin-top:10px;line-height:1.6}
.admin-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}
.admin-stats>div{display:grid;gap:4px;padding:13px;border-radius:8px;background:#efede5}
.admin-stats strong{font-size:23px;color:#244a3e}
.admin-stats span{font-size:10px;color:#7d887d}
.admin-match{display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid #e4dfd3;font-size:12px;flex-wrap:wrap}
.admin-match>div{flex:1;min-width:180px}
.admin-match b{display:block}
.admin-match small{color:#828b80;font-size:10px}
.admin-match.is-hidden{opacity:.55}
.admin-tag{padding:3px 8px;border-radius:20px;background:#eee8d9;color:#82683b;font-size:9px;font-weight:800}
.admin-day{display:flex;justify-content:space-between;padding:8px 0;border-top:1px solid #e4dfd3;font-size:12px}
.admin-name{display:flex;justify-content:space-between;padding:8px 0;border-top:1px solid #e4dfd3;font-size:12px}
.admin-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
.admin-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
@media(max-width:560px){.admin-stats{grid-template-columns:repeat(2,1fr)}}
.admin-shell[data-theme="dark"]{color:#e9e4d6}
.admin-shell[data-theme="dark"] .admin-card{background:#192a2d;border-color:#42534d}
.admin-shell[data-theme="dark"] p,.admin-shell[data-theme="dark"] .admin-note{color:#aab5a9}
.admin-shell[data-theme="dark"] .admin-stats>div{background:#26383a}
.admin-shell[data-theme="dark"] .admin-stats strong{color:#d8c18d}
.admin-shell[data-theme="dark"] .admin-match,.admin-shell[data-theme="dark"] .admin-day,.admin-shell[data-theme="dark"] .admin-name{border-color:#3b4c47}
.admin-shell[data-theme="dark"] .admin-match small{color:#aab5a9}
.admin-shell[data-theme="dark"] .admin-tag{background:#35443b;color:#e3ca91}
.admin-shell[data-theme="dark"] .admin-pin-row input{background:#26383a;border-color:#42534d;color:#e9e4d6}
.admin-shell[data-theme="dark"] .admin-btn.secondary{color:#e0c486}
`;

function modeLabel(mode:string){return mode==="ai"?"Vs AI":mode==="online"?"Online":"Local";}
function formatWhen(iso:string){try{return new Date(iso).toLocaleString([],{dateStyle:"medium",timeStyle:"short"});}catch{return iso;}}

export default function AdminPanel(){
 const [status,setStatus]=useState<"loading"|"setup"|"login"|"authed">("loading");
 const [pinInput,setPinInput]=useState("");
 const [pinConfirm,setPinConfirm]=useState("");
 const [currentPin,setCurrentPin]=useState("");
 const [pin,setPin]=useState("");
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [busy,setBusy]=useState(false);
 const [matches,setMatches]=useState<AdminMatch[]>([]);
 const [stats,setStats]=useState<AdminStats|null>(null);
 const [localByName,setLocalByName]=useState<LocalByName[]>([]);
 const [showChangePin,setShowChangePin]=useState(false);
 const [newPin,setNewPin]=useState("");

 const loadAdminData=async(activePin:string)=>{
  const [{data:matchData,error:matchError},{data:statsData,error:statsError},{data:nameData,error:nameError}]=await Promise.all([
   supabase.rpc("ludo_admin_list_matches",{p_pin:activePin,p_limit:100}),
   supabase.rpc("ludo_admin_stats",{p_pin:activePin}),
   supabase.rpc("ludo_admin_local_by_name",{p_pin:activePin}),
  ]);
  if(matchError)throw matchError;
  if(statsError)throw statsError;
  if(nameError)throw nameError;
  setMatches((matchData||[]) as AdminMatch[]);
  setStats(statsData as AdminStats);
  setLocalByName((nameData||[]) as LocalByName[]);
 };

 const refresh=async(activePin:string)=>{
  setBusy(true);setError("");
  try{await loadAdminData(activePin);}
  catch(e){setError(e instanceof Error?e.message:"Could not load admin data.");}
  setBusy(false);
 };

 useEffect(()=>{
  void (async()=>{
   try{
    const {data,error}=await supabase.rpc("ludo_admin_pin_status");
    if(error)throw error;
    setStatus(data?"login":"setup");
   }catch(e){setError(e instanceof Error?e.message:"Could not reach the server.");setStatus("login");}
  })();
 },[]);

 const validPin=(value:string)=>/^\d{4,8}$/.test(value);

 const setupPin=async()=>{
  if(!validPin(pinInput)){setError("PIN must be 4 to 8 digits.");return;}
  if(pinInput!==pinConfirm){setError("The two PINs do not match.");return;}
  setBusy(true);setError("");
  try{
   const {data,error}=await supabase.rpc("ludo_admin_set_pin",{p_pin:pinInput,p_current_pin:null});
   if(error)throw error;
   if(!data)throw new Error("PIN could not be set.");
   setPin(pinInput);setPinInput("");setPinConfirm("");
   setNotice("PIN set. You are logged in.");
   setStatus("authed");
   await loadAdminData(pinInput);
  }catch(e){setError(e instanceof Error?e.message:"Could not set the PIN.");}
  setBusy(false);
 };

 const login=async()=>{
  if(!validPin(pinInput)){setError("PIN must be 4 to 8 digits.");return;}
  setBusy(true);setError("");setNotice("");
  try{
   const {data,error}=await supabase.rpc("ludo_admin_check_pin",{p_pin:pinInput});
   if(error)throw error;
   if(!data){setError("Wrong PIN. After 5 wrong tries the panel locks for 15 minutes.");setBusy(false);return;}
   setPin(pinInput);setPinInput("");
   setStatus("authed");
   await loadAdminData(pinInput);
  }catch(e){setError(e instanceof Error?e.message:"Could not check the PIN.");}
  setBusy(false);
 };

 const logout=()=>{
  setPin("");setMatches([]);setStats(null);setLocalByName([]);
  setStatus("login");setNotice("");setError("");setShowChangePin(false);
 };

 const changePin=async()=>{
  if(!validPin(newPin)){setError("New PIN must be 4 to 8 digits.");return;}
  setBusy(true);setError("");setNotice("");
  try{
   const {data,error}=await supabase.rpc("ludo_admin_set_pin",{p_pin:newPin,p_current_pin:pin});
   if(error)throw error;
   if(!data)throw new Error("PIN could not be changed.");
   setPin(newPin);setNewPin("");setShowChangePin(false);
   setNotice("PIN changed.");
  }catch(e){setError(e instanceof Error?e.message:"Could not change the PIN.");}
  setBusy(false);
 };

 const setHidden=async(match:AdminMatch,hidden:boolean)=>{
  setBusy(true);setError("");
  try{
   const {error}=await supabase.rpc("ludo_admin_set_hidden",{p_pin:pin,p_match_id:match.id,p_hidden:hidden});
   if(error)throw error;
   await loadAdminData(pin);
   setNotice(hidden?"Match hidden from public history.":"Match is public again.");
  }catch(e){setError(e instanceof Error?e.message:"Could not update the match.");}
  setBusy(false);
 };

 const deleteMatch=async(match:AdminMatch)=>{
  if(!window.confirm("Delete this match for good? This cannot be undone."))return;
  setBusy(true);setError("");
  try{
   const {error}=await supabase.rpc("ludo_admin_delete_match",{p_pin:pin,p_match_id:match.id});
   if(error)throw error;
   await loadAdminData(pin);
   setNotice("Match deleted.");
  }catch(e){setError(e instanceof Error?e.message:"Could not delete the match.");}
  setBusy(false);
 };

 const runCleanup=async()=>{
  setBusy(true);setError("");setNotice("");
  try{
   const {data,error}=await supabase.rpc("ludo_admin_cleanup",{p_pin:pin});
   if(error)throw error;
   const result=data as {deleted_local_ai?:number;deleted_online?:number}|null;
   await loadAdminData(pin);
   setNotice("Cleanup done — removed "+(result?.deleted_local_ai??0)+" local/AI and "+(result?.deleted_online??0)+" online records older than 7 / 30 days.");
  }catch(e){setError(e instanceof Error?e.message:"Could not run cleanup.");}
  setBusy(false);
 };

 return <main className="admin-shell" data-theme="light"><style>{ADMIN_CSS}</style>
  <div className="admin-top"><div><span className="step">MISHAD'S LUDO · ADMIN ONLY</span><h1>Admin panel</h1><p>Simple match records only — date, mode, players, winner. Nothing else is stored here.</p></div>
  {status==="authed"&&<button className="admin-btn secondary" type="button" onClick={logout}>Log out</button>}</div>
  {status==="loading"&&<div className="admin-card"><p>Checking the admin setup…</p></div>}
  {status==="setup"&&<div className="admin-card"><h2>Set up your admin PIN</h2>
   <p>No PIN exists yet. Choose a 4–8 digit PIN — only you will know it, and it is stored on the server as a hash, never as plain text.</p>
   <div className="admin-pin-row"><input type="password" inputMode="numeric" maxLength={8} value={pinInput} onChange={e=>setPinInput(e.target.value.replace(/\D/g,"").slice(0,8))} placeholder="New PIN" aria-label="New admin PIN"/><input type="password" inputMode="numeric" maxLength={8} value={pinConfirm} onChange={e=>setPinConfirm(e.target.value.replace(/\D/g,"").slice(0,8))} placeholder="Repeat PIN" aria-label="Repeat admin PIN"/><button className="admin-btn" type="button" disabled={busy} onClick={()=>void setupPin()}>{busy?"…":"SET PIN"}</button></div>
   {error&&<p className="admin-error" role="alert">{error}</p>}
   <p className="admin-note">Keep this PIN private. If you forget it, it can only be reset from the Supabase dashboard — the app has no reset link on purpose.</p>
  </div>}
  {status==="login"&&<div className="admin-card"><h2>Enter your admin PIN</h2>
   <p>This panel is for Mishad only. The PIN is checked on the server.</p>
   <div className="admin-pin-row"><input type="password" inputMode="numeric" maxLength={8} value={pinInput} onChange={e=>setPinInput(e.target.value.replace(/\D/g,"").slice(0,8))} placeholder="PIN" aria-label="Admin PIN" onKeyDown={e=>{if(e.key==="Enter")void login();}}/><button className="admin-btn" type="button" disabled={busy} onClick={()=>void login()}>{busy?"…":"LOG IN"}</button></div>
   {error&&<p className="admin-error" role="alert">{error}</p>}
   <p className="admin-note">The PIN is kept only while this page is open. Closing the page logs you out.</p>
  </div>}
  {status==="authed"&&<>
   {notice&&<p className="admin-note" role="status">{notice}</p>}
   {error&&<p className="admin-error" role="alert">{error}</p>}
   {stats&&<><h2>Overall</h2><div className="admin-stats">
    <div><strong>{stats.total_matches}</strong><span>Total matches</span></div>
    <div><strong>{stats.total_players}</strong><span>Players (by name)</span></div>
    <div><strong>{stats.online_matches}</strong><span>Online matches</span></div>
    <div><strong>{stats.local_ai_matches}</strong><span>Local / AI matches</span></div>
    <div><strong>{stats.hidden_matches}</strong><span>Hidden matches</span></div>
    <div><strong>{stats.daily.length}</strong><span>Days with matches</span></div>
   </div>
   <h2>Daily use</h2><div className="admin-card">{stats.daily.length===0?<p>No matches recorded yet.</p>:stats.daily.map(day=><div className="admin-day" key={day.day}><span>{day.day}</span><b>{day.matches} matches · {day.players} players</b></div>)}</div></>}
   <h2>Local &amp; AI matches — by name</h2><div className="admin-card">{localByName.length===0?<p>No local or AI matches have been synced yet. They appear here after a phone plays and comes online.</p>:localByName.map(row=><div className="admin-name" key={row.name}><span>{row.name}</span><b>{row.won} wins · {row.played} played</b></div>)}</div>
   <h2>All matches</h2><div className="admin-card">{matches.length===0?<p>No matches recorded yet.</p>:matches.map(match=><div className={"admin-match"+(match.hidden?" is-hidden":"")} key={match.id}><div><b>{match.winner_name} won</b><small>{formatWhen(match.played_at)} · {modeLabel(match.mode)} · {match.player_names.join(", ")}</small></div>{match.verified?<span className="admin-tag">ONLINE</span>:<span className="admin-tag">LOCAL / AI</span>}{match.hidden&&<span className="admin-tag">HIDDEN</span>}<button className="admin-btn secondary" type="button" disabled={busy} onClick={()=>void setHidden(match,!match.hidden)}>{match.hidden?"UNHIDE":"HIDE"}</button><button className="admin-btn danger" type="button" disabled={busy} onClick={()=>void deleteMatch(match)}>DELETE</button></div>)}</div>
   <h2>Cleanup</h2><div className="admin-card"><p>Records older than 7 days (local / AI) and 30 days (online) are deleted automatically every day. Run it now if you want to free space immediately.</p><div className="admin-actions"><button className="admin-btn" type="button" disabled={busy} onClick={()=>void runCleanup()}>RUN CLEANUP NOW</button><button className="admin-btn secondary" type="button" disabled={busy} onClick={()=>void refresh(pin)}>REFRESH</button><button className="admin-btn secondary" type="button" onClick={()=>setShowChangePin(value=>!value)}>CHANGE PIN</button></div>
   {showChangePin&&<div className="admin-pin-row"><input type="password" inputMode="numeric" maxLength={8} value={newPin} onChange={e=>setNewPin(e.target.value.replace(/\D/g,"").slice(0,8))} placeholder="New PIN" aria-label="New admin PIN"/><button className="admin-btn" type="button" disabled={busy} onClick={()=>void changePin()}>SAVE NEW PIN</button></div>}
   </div>
  </>}
 </main>;
}
