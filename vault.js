/* Pranju OS · document vault (1 Nov 2026; rebuilt 12 Nov 2026 around the "Gemini Vault Index" Google Sheet).
   Since 8 Nov Gemini no longer writes master_document_vault.json; it keeps one row per Drive file in the sheet
   "Gemini Vault Index" (tab "Index", columns A–Z; from 2 Dec also AA keywords, AB topic). From 12 Nov Pranju OS reads Drive files itself with fixed rules,
   no AI (vault-rules.js + vault-scan.js), and writes its rows to a second tab, "Auto index", with the same columns.
   Files the rules cannot read or classify are listed in a third tab, "Needs review", which is the only work left for
   Gemini (or for you, by hand).
   This file reads both tabs straight from Google with the Worker's short-lived token (?mode=drive&op=token), merges
   them and keeps the result on the phone (IndexedDB "pos-vault").
   Which row wins for a file: Gemini's row in "Index" > a later row in "Auto index" > an earlier one. "Auto index" is
   only ever added to, never edited, so the phone fetches just the rows it has not seen yet.
   22 Nov 2026: Gemini cannot edit a file over 1 MB, so the sheet is kept small. Older Gemini rows are moved into
   read-only archive spreadsheets ("Gemini Vault Index – Archive …", same folder), and the rules' rows live in their
   own spreadsheet, "Pranju OS Auto Index" (tab "Auto index"), never in Gemini's sheet. This file reads all of them;
   archives are read once and kept on the phone until they change.
   1 Dec 2026: links that pointed at copies the duplicate clean-up moved to Drive's bin opened nothing. Every
   copy the clean-up moves is marked posDup=<id of the copy kept>, so the vault now reads Drive's bin, sends each
   record of a binned copy to the copy that was kept, and folds records of the same file into ONE (the fullest
   summary wins). The pairs are written to the tab "Moved copies" of "Pranju OS Auto Index" (old_id, kept_id,
   when) so they outlive the bin's 30 days and every phone shares them. Records of files you binned yourself
   are left out of the vault until the file is back.
   Needs pos-guard.js loaded first.
   window.PosVault:
     load()            -> {meta, entries, queue, log} from the phone (no network); null before the first download
     ensure(force)     -> checks the sheet for changes, reads what is new, returns the same. force "full" re-reads all
     search(q, max)    -> [{t,id,u,d,x,src,score}] best first (every word must match)
     manual(id,type,note) -> you reviewed a queued file yourself: adds a row saying so and takes it off the queue
     coverage(progress)-> how much of Drive has a record
     domainLabel(d)    -> "Office order"
     g                 -> the Google helpers vault-scan.js shares (token, fetch with retry, sheet reading)
   entry: t file name · id Drive file id · u view url · d document type · x the other columns as one text line ·
          src "ai" (Gemini) | "rules" (Pranju OS) | "manual" (you) · c confidence · m modified · p folder */
(function(){
"use strict";
var DB="pos-vault",ST="kv",KEY="data6",CK="pos-vault-checked",DEF="https://total-recall-ticktick.pranjuchakrapani90.workers.dev";
var API="https://www.googleapis.com/drive/v3",SH="https://sheets.googleapis.com/v4/spreadsheets/";
var SHEET_NAME="Gemini Vault Index",T_AI="Index",T_AUTO="Auto index",T_QUEUE="Needs review";
var AUTO_NAME="Pranju OS Auto Index",ARCH_PREFIX="Gemini Vault Index – Archive",T_MOVED="Moved copies",IMG_PREFIX="Gemini Vault – Images";
var AUTO_HEAD=["file_id","file_name","view_url","folder_path","file_type","modified_time","created_time","source","doc_type","consumer_nos","memo_letter_nos","receipt_nos","names","places","amounts","summary","handwritten","confidence","verified","uncertain","discrepancies","analyst_note","read_complete","status","duplicate_of","indexed_at"];
var mem=null,tok=null;
function idb(){return new Promise(function(ok,no){var r=indexedDB.open(DB,1);r.onupgradeneeded=function(){r.result.createObjectStore(ST)};r.onsuccess=function(){ok(r.result)};r.onerror=function(){no(r.error)}})}
async function get(k){var d=await idb();return new Promise(function(ok,no){var r=d.transaction(ST).objectStore(ST).get(k);r.onsuccess=function(){ok(r.result)};r.onerror=function(){no(r.error)}})}
async function set(k,v){var d=await idb();return new Promise(function(ok,no){var t=d.transaction(ST,"readwrite");t.objectStore(ST).put(v,k);t.oncomplete=function(){ok()};t.onerror=function(){no(t.error)}})}
function base(){var u=null;try{u=localStorage.getItem("totalRecallTickTickUrl")}catch(e){}return u||window.TOTAL_RECALL_TICKTICK_URL||DEF}
function sleep(ms){return new Promise(function(ok){setTimeout(ok,ms)})}

/* ---------- Google access ---------- */
async function token(fresh){
  if(!fresh&&tok&&tok.exp>Date.now()+90000)return tok;
  var u=base(),r=await fetch(u+(u.indexOf("?")>=0?"&":"?")+"mode=drive&op=token",{cache:"no-store"}),d={};
  try{d=await r.json()}catch(e){}
  if(!r.ok||d.error){var e=new Error(d.error||"Could not get Google Drive access (HTTP "+r.status+")");e.code=d.code||"";throw e}
  tok={token:d.token,exp:Date.now()+(d.expiresIn||1800)*1000,folders:d.folders||{}};return tok}
/* Sheets allows about 60 reads a minute for one person: calls to it are spaced a second apart */
var gate=Promise.resolve();
function sheetTurn(){var p=gate.then(function(){return sleep(1050)});gate=p.catch(function(){});return p}
/* fetch with the token; retries when Google says "slow down", on server errors and on a dropped connection */
async function gfetch(url,init){
  var sheets=url.indexOf("sheets.googleapis.com")>=0,fresh=false,r=null;
  for(var i=0;i<6;i++){
    var t=await token(fresh);fresh=false;var o=Object.assign({},init||{}),h=new Headers(o.headers||{});h.set("Authorization","Bearer "+t.token);o.headers=h;
    if(sheets)await sheetTurn();
    try{r=await fetch(url,o)}catch(e){if(i<4){await sleep(900*Math.pow(2,i));continue}throw new Error("No connection to Google ("+(e&&e.message||e)+")")}
    if(r.status===401&&i<2){tok=null;fresh=true;continue}
    var slow=r.status===429||r.status>=500;
    if(r.status===403){var b="";try{b=await r.clone().text()}catch(e){}slow=/rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT|Quota exceeded/i.test(b)}
    if(slow&&i<5){await sleep(1500*Math.pow(2,i)+Math.random()*700);continue}
    return r}
  return r}
async function fail(r,what){var m="";try{var d=await r.clone().json();m=d.error&&d.error.message||""}catch(e){}
  var e=new Error(what+" failed (Google HTTP "+r.status+(m?": "+m:"")+")");e.status=r.status;return e}
async function gjson(url,init,what){var r=await gfetch(url,init);if(!r.ok)throw await fail(r,what||"Google request");return r.json()}
async function findSheet(){
  var q="name='"+SHEET_NAME+"' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and 'me' in owners";
  var d=await gjson(API+"/files?spaces=drive&pageSize=1&orderBy="+encodeURIComponent("modifiedTime desc")+"&fields=files(id,name,modifiedTime,parents)&q="+encodeURIComponent(q),null,"Looking for the index sheet");
  var f=(d.files||[])[0];if(!f)throw new Error('No Google Sheet named "'+SHEET_NAME+'" was found in your Drive.');return f}
/* the rules' own spreadsheet; made (next to Gemini's sheet) when create is true and it does not exist yet */
async function findAuto(create,near){
  var q="name='"+AUTO_NAME+"' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and 'me' in owners";
  var d=await gjson(API+"/files?spaces=drive&pageSize=1&orderBy="+encodeURIComponent("modifiedTime desc")+"&fields=files(id,name,modifiedTime)&q="+encodeURIComponent(q),null,"Looking for the auto index");
  var f=(d.files||[])[0];if(f||!create)return f||null;
  var c=await gjson(SH,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({properties:{title:AUTO_NAME},
    sheets:[{properties:{title:T_AUTO,gridProperties:{rowCount:1000,columnCount:26,frozenRowCount:1}}}]})},"Making the auto index");
  await gjson(SH+c.spreadsheetId+"/values/"+encodeURIComponent(a1(T_AUTO,"A1"))+"?valueInputOption=RAW",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({values:[AUTO_HEAD]})},"Making the auto index");
  if(near&&near.parents&&near.parents[0])try{await gfetch(API+"/files/"+encodeURIComponent(c.spreadsheetId)+"?addParents="+encodeURIComponent(near.parents[0])+"&removeParents=root&fields=id",{method:"PATCH"})}catch(e){}
  return {id:c.spreadsheetId,name:AUTO_NAME,modifiedTime:new Date().toISOString()}}
/* Gemini's archive volumes: read-only copies of older "Index" rows */
async function findArchives(){
  var q="name contains '"+ARCH_PREFIX+"' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and 'me' in owners";
  var d=await gjson(API+"/files?spaces=drive&pageSize=100&fields=files(id,name,modifiedTime)&q="+encodeURIComponent(q),null,"Looking for the archives");
  return (d.files||[]).filter(function(f){return f.name.indexOf(ARCH_PREFIX)===0})}
/* 2 Dec 2026: Gemini's image reviews live in "Gemini Vault – Images" (tab "Images") and its archive volumes
   "Gemini Vault – Images archive vol NN". Columns A–I: file_id, file name, date, source, status, category, summary,
   keywords, Drive link. Rows marked looked (Gemini read the photo) or rules (BESD survey name) become vault records,
   so a photo of a letter or a field site can be found by search like any document. */
async function findImages(){
  var q="name contains '"+IMG_PREFIX+"' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and 'me' in owners";
  var d=await gjson(API+"/files?spaces=drive&pageSize=100&fields=files(id,name,modifiedTime)&q="+encodeURIComponent(q),null,"Looking for the image sheets");
  return (d.files||[]).filter(function(f){return f.name.indexOf(IMG_PREFIX)===0})}
function imgEntry(r){
  var id=String(r[0]||"").trim(),st=String(r[4]||"").trim().toLowerCase();
  if(!DRIVEID.test(id)||(st!=="looked"&&st!=="rules"))return null;
  var name=String(r[1]||id),date=String(r[2]||"").trim(),cat=String(r[5]||"").trim(),sum=clean(r[6]),kw=clean(r[7]).replace(/\s*,\s*/g," | ");
  var x=[sum,"photo"+(cat?" · "+cat:""),String(r[3]||"")==="BESD survey"?"BESD survey":""].filter(Boolean).join(" · ");
  return {id:id,kw:kw,s:sum.slice(0,700),k:topicOf(name+" "+sum+" "+kw,"",""),t:name,u:view(id),p:"",ft:"image",
    m:/^\d{4}-\d\d-\d\d$/.test(date)?date+"T00:00":date,d:"photo",x:x,c:"",st:"reviewed",dup:"",why:"",src:"ai",img:cat||"photo"}}
function isOwnSheet(n){n=String(n||"");return n===SHEET_NAME||n===AUTO_NAME||n.indexOf(SHEET_NAME+" –")===0}
function a1(tab,range){return "'"+String(tab).replace(/'/g,"''")+"'!"+range}
async function values(id,range){var d=await gjson(SH+id+"/values/"+encodeURIComponent(range)+"?majorDimension=ROWS",null,"Reading the index sheet");return d.values||[]}
/* 2 Dec 2026: Gemini's sheet has two more columns, AA keywords and AB topic. Older archives stop at Z, and asking a
   sheet for columns it does not have is an error, so those are read to Z. */
async function wide(id,tab,from){try{return await values(id,a1(tab,from+":AB"))}catch(e){if(!/exceeds grid|grid limits|Unable to parse range/i.test(String(e&&e.message||e)))throw e;return values(id,a1(tab,from+":Z"))}}
async function tabs(id){var d=await gjson(SH+id+"?fields="+encodeURIComponent("sheets.properties(title,sheetId,gridProperties(rowCount))"),null,"Reading the index sheet");
  return (d.sheets||[]).map(function(s){return s.properties})}

/* ---------- topics: every record goes under ONE topic ----------
   Each topic has a list of words. A record's whole row is read (name, summary, memo numbers, places, names,
   amounts, document type) and the topic whose words appear most often wins. Two stronger signals are added on top:
   the APDCL file code inside a memo number (T-9 is theft, T-7 estimates, Rev-1 revenue…), which is worth three
   words, and the document type, worth one and a half, so a bill with a scanner-generated name still lands under
   Billing. Nothing matching at all stays "Other". Changing these lists re-sorts the vault on the next page load;
   no re-scan is needed. */
var TOPICS=[
 ["Theft & enforcement",/theft|hooking|pilfer|unauthori[sz]ed|section\s*1(?:26|35|63)|compound|assessment bill|raid|enforcement|tamper|\bFIR\b|police|seizure|penal|malpractice|direct hook|meter burn/gi],
 ["Accidents & safety",/accident|electrocut|fatal|\bptw\b|permit to work|safety|earthing|injur|snapped conductor|live wire|ex.?gratia|casualt/gi],
 ["Smart meters",/smart ?meter|non.?comm?\b|non.?communicat|prepaid|postpaid|\bmdm\b|meter replacement|defective meter|not working meter|\brdss\b|\bgenus\b|\bHPL\b|meter installation|\blot-?\d|utilisation certificate|utilization certificate/gi],
 ["Billing & revenue",/electricity bill|\bbill\b|billing|receipt|arrear|revenue|collection|payment|outstanding|\bdues\b|disconnect|\btdc\b|defaulter|tariff|unbilled|\bdemand\b|surcharge|waiver|waival|instal?ment|lok adalat|realisation|realization|e-?suvidha|easypay|\bbbps\b|meter reading|\bMRBC\b|\bDC\b|collection gap|energy charge|mobile tower|\bPDC\b|zero unit/gi],
 ["Estimates & works",/estimate|\bboq\b|cost abstract|\bsor\b|deposit work|sanction|\bscheme\b|tender|work order|ab cable|\bmvcc\b|utility shifting|crossing|renovation|augmentation|erection|material|supervision charge|turnkey|\bdpr\b/gi],
 ["Network & DTR",/\bdtr\b|transformer|feeder|\b(?:11|33|132) ?kv\b|sub-?station|\bptr\b|\bsld\b|single line|indexing|\bpole\b|conductor|line checking|line status|line inspection|interruption|storm|energy audit|\bjmr\b|injection|shut ?down|outage|jungle|tree cutting|\bvcb\b|\bbay\b|\bscada\b|network status|\bLAR\b|jumper|insulator|\bO&M\b|preventive/gi],
 ["Consumers & connections",/new (?:service )?connection|\bnsc\b|load (?:extension|sanction|enhancement)|application|petition|complain|grievance|consumer list|rooftop|solar|\bjjm\b|\bpwss\b|water supply|reconnection|name change|\bagri\b|irrigation|street ?light|\bBPL\b|feasibility|charging permission|charging approval/gi],
 ["Staff & office",/office order|transfer|posting|promotion|superannuation|retire|gratuity|\bDCRG\b|\bleave\b|salary|\bpay\b|imprest|establishment|attendance|deployment|election|meeting|minutes|circular|notification|vacanc|seniority|training|\baudit\b|income tax|\bIPR\b|tour programme|disciplinar|suspension|inauguration|invitation/gi],
 ["Rules & references",/specification|standard bidding|bid document|\bmanual\b|handbook|gazette|regulation|\bact,? ?(?:19|20)\d\d|\bSOP\b|guideline|\bBIS\b|\bIS ?\d{3,}|study material|tariff order|amendment|policy/gi]];
var TOPIC_NAMES=TOPICS.map(function(t){return t[0]}).concat("Other");
/* APDCL file codes seen inside memo numbers (SDE/SESD/APDCL/T-9/2026/3504) */
var CODES=[
 [/\bT-?9\b|\bPol-?1\b/i,"Theft & enforcement"],
 [/\bT-?7\b|\bT-?26\b|\bDW-?\d/i,"Estimates & works"],
 [/\bT-?1\b|\bT-?2\b|\bT-?4\b|\bT-?5\b|\bT-?30\b|\bM-?1\b|\bInjection-?\d/i,"Network & DTR"],
 [/\bT-?14\b|\bSolar-?\d/i,"Consumers & connections"],
 [/\bT-?20\b|\bRev-?\d/i,"Billing & revenue"],
 [/\bE-?[1-9]\b|\bElec-?\d/i,"Staff & office"]];
/* what the document type alone says, when the words are thin */
var BYTYPE={invoice:"Billing & revenue",receipt:"Billing & revenue",estimate:"Estimates & works",sld:"Network & DTR",
  petition:"Consumers & connections",complaint:"Consumers & connections","office order":"Staff & office",circular:"Staff & office",
  certificate:"Staff & office",agreement:"Staff & office",form:"Staff & office",reference:"Rules & references"};
function topicOf(text,dtype,memos){
  var sc={},add=function(k,n){if(k)sc[k]=(sc[k]||0)+n};
  text=String(text||"");
  TOPICS.forEach(function(t){t[1].lastIndex=0;var m=text.match(t[1]);if(m)add(t[0],m.length)});
  if(memos)CODES.forEach(function(c){if(c[0].test(memos))add(c[1],3)});
  add(BYTYPE[String(dtype||"").trim().toLowerCase()],1.5);
  var best="Other",top=0;Object.keys(sc).forEach(function(k){if(sc[k]>top){top=sc[k];best=k}});
  return best}
/* words that mean nearly the same thing in APDCL paperwork: a search for one also offers the others as "related".
   1 Dec 2026: list widened (LA, VCB, CT/PT, GSS/DSS, SoR, officer titles, Assamese "ejahar"…). A member with a space
   ("lightning arrester") is matched as a phrase when you type it, so "lightning arrester" also finds "LA". */
var ALIKE=[["dtr","transformer","distribution transformer"],["ptr","power transformer"],["theft","hooking","pilferage","unauthorised","section 135","section 126"],["accident","electrocution","electrocuted","fatal"],
 ["fir","police","ejahar"],["bill","invoice","billing"],["receipt","payment"],["estimate","boq","cost abstract"],["non-comm","non comm","non com","non communicating","not working meter"],
 ["feeder","line"],["substation","sub-station","33/11"],["pole","psc"],["shutdown","ptw","permit to work","outage","interruption"],["complaint","grievance","petition"],
 ["connection","nsc","new service connection","load extension"],["solar","rooftop"],["arrear","outstanding","dues","defaulter"],["disconnection","tdc","disconnected"],["reconnection","rc"],["railway","rail crossing","track crossing"],
 ["tree","jungle"],["storm","damage","restoration"],["transfer","posting","office order"],["retirement","superannuation"],["sld","single line diagram"],["ab cable","abc","rdss"],
 ["indexing","gis"],["energy audit","jmr","at&c"],["smart meter","prepaid","postpaid"],["letter","memo"],
 ["la","lightning arrester","lightning arrestor","surge arrester"],["vcb","breaker","circuit breaker"],["ct","current transformer"],["pt","potential transformer"],
 ["gss","grid substation","grid sub-station"],["dss","distribution substation"],["sor","schedule of rates"],["mf","multiplying factor"],["ht","high tension"],["lt","low tension"],
 ["agm","assistant general manager"],["cgm","chief general manager"],["dgm","deputy general manager"],["sde","sub divisional engineer","sub-divisional engineer"],
 ["noc","no objection"],["repair","repairing","rewinding"],["earthing","earth pit","grounding"],["mvcc","covered conductor"],["meter","metre"],["imprest","advance"],["conductor","acsr","aaac"]];
function alike(w){var out=[];ALIKE.forEach(function(g){var n=g.map(nq);if(n.indexOf(w)>=0)n.forEach(function(x){if(x!==w&&out.indexOf(x)<0)out.push(x)})});
  if(w.length>3&&/s$/.test(w)&&!/\d/.test(w))out.push(w.slice(0,-1));return out}
/* ---------- rows -> entries ---------- */
var LBL=[[9,"consumer nos"],[10,"memo nos"],[11,"receipt / bill nos"],[12,"names"],[13,"places"],[14,"amounts"],[19,"unclear"],[20,"discrepancies"],[21,"note"]];
/* 1 Dec 2026: about 500 of Gemini's older rows (archive vol 01) were written in other column orders, so the
   view_url column held "application/pdf" or "pdf" and tapping the card opened a 404 page. A row is read by its
   columns only when it is in the standard order; any other row is read by what its cells look like. The link is
   always built from the file id, never taken from the sheet. */
var EMPTY=/^(none|null|n\/a|na|nil|-|undefined|none \(reconciled\))$/i;
function clean(v){v=String(v==null?"":v).trim();return EMPTY.test(v)?"":v}
var ISO=/^\d{4}-\d\d-\d\dT\d\d:\d\d/,DRIVEID=/^[A-Za-z0-9_-]{25,}$/,STAT=/^(reviewed|verified|duplicate|needs_review|needs review|skipped|manual|auto)$/i;
var FT=/^(pdf|sheet|doc|docx|xlsx|xls|csv|spreadsheet|document|word|excel|image|slides|pptx?)$/i;
function standard(r){var m=String(r[5]||"").trim();return /^https?:/i.test(String(r[2]||""))&&(!m||ISO.test(m))}
function loose(r,src){
  var id=String(r[0]||"").trim(),c=r.map(clean),m="",ft="",st="",dup="",d="other",texts=[],sum="";
  for(var i=2;i<c.length;i++){var v=c[i];if(!v)continue;
    if(!m&&ISO.test(v)){m=v;continue}
    if(!ft&&(FT.test(v)||/^(application|image|text)\//i.test(v))){ft=/\//.test(v)?kind(v,c[1]).replace(/s$/,"").toLowerCase():v.toLowerCase();continue}
    if(STAT.test(v)){st=v.toLowerCase().replace(" ","_");continue}
    if(DRIVEID.test(v)&&v!==id){dup=v;continue}
    if(/^https?:/i.test(v)||/^[\d.]+$/.test(v)||/^\d{4}-\d\d-\d\d$/.test(v)||v===c[1])continue;
    if(v.length>sum.length&&v.length>40)sum=v;
    texts.push(v)}
  if(st==="verified")st="reviewed";
  var all=texts.join(" · ");
  /* a row that says it is a copy of another file, and names that file, is a duplicate row */
  if(!dup){var mm=all.match(/(?:primary|duplicate of|copy of|tracked under)[^A-Za-z0-9]*(?:record\s+)?(?:tracked\s+under\s+)?([A-Za-z0-9_-]{25,})/i);if(mm&&mm[1]!==id)dup=mm[1]}
  if(dup&&/duplicate/i.test(all))st="duplicate";
  if(!st)st="reviewed";
  ["invoice","receipt","estimate","sld","petition","complaint","office order","circular","certificate","agreement","form","reference"].some(function(t){
    if(new RegExp("\\b"+t+"\\b","i").test(all)){d=t;return true}});
  var x=[sum].concat(texts.filter(function(t){return t!==sum})).join(" · ");if(x.length>2600)x=x.slice(0,2600)+"…";
  return {id:id,s:sum.slice(0,700),k:topicOf(c[1]+" "+c[1]+" "+x,d,all),t:c[1]||id,u:view(id),p:"",ft:ft,m:m,d:d,x:x,c:"",st:st,dup:dup,why:"",src:src==="ai"?"ai":"rules"}}
function entry(r,src){
  var id=String(r[0]||"").trim();if(!id||id==="file_id")return null;
  if(!standard(r)){if(!DRIVEID.test(id))return null;return loose(r,src)}
  r=r.map(clean);
  var st=String(r[23]||"").trim().toLowerCase(),x=[];if(r[15])x.push(String(r[15]));
  LBL.forEach(function(l){if(l[0]===19&&st==="needs_review")return;if(r[l[0]])x.push(l[1]+": "+r[l[0]])});
  var s=x.join(" · ");if(s.length>2600)s=s.slice(0,2600)+"…";
  var gk=String(r[26]||"").trim(),gt=String(r[27]||"").trim();
  return {id:id,kw:gk,s:String(r[15]||"").slice(0,700),k:TOPIC_NAMES.indexOf(gt)>=0?gt:topicOf(String(r[1]||"")+" "+String(r[1]||"")+" "+s+" "+String(r[8]||"")+" "+gk,r[8],String(r[10]||"")),t:String(r[1]||id),u:view(id),p:String(r[3]||""),ft:String(r[4]||""),m:String(r[5]||""),
    d:String(r[8]||"other").trim().toLowerCase()||"other",x:s,c:String(r[17]||""),st:st,dup:String(r[24]||""),why:String(r[19]||""),src:src==="ai"?"ai":(st==="manual"?"manual":"rules")}}
/* how much a row says about its file: a real record beats "waiting for review", which beats "skipped", which
   beats "exact copy of another file". A weaker row never replaces a stronger one for the same file (this matters
   once copies are folded into the kept file: a copy's "duplicate" row must not hide the kept file's summary) */
function strength(e){return e.st==="duplicate"?0:e.st==="skipped"?1:e.st==="needs_review"?2:3}
function merge(ai,auto){
  /* a file Gemini looked at and could not use (status "skipped") leaves the review queue for good: it stays
     findable by name, but it is not work waiting to be done */
  var by={},order=[],given={};
  /* 3 Dec 2026: Gemini marking a file "duplicate" also settles it. Before, the rules' "needs_review" row
     outranked Gemini's "duplicate" row, so files Gemini had already dealt with sat in the queue for good */
  var gdup={};
  ai.forEach(function(e){if(e.st==="skipped")given[e.id]=1;if(e.st==="duplicate")gdup[e.id]=1});
  var put=function(e){var o=by[e.id];if(!o){order.push(e.id);by[e.id]=e;return}if(strength(e)>=strength(o))by[e.id]=e};
  auto.forEach(put);
  ai.forEach(function(e){if(e.st==="skipped"&&by[e.id])return;put(e)});
  var entries=[],queue=[],dups=[],doms={},tops={},n={ai:0,rules:0,manual:0};
  order.forEach(function(id){var e=by[id];
    if(e.st==="duplicate"||(e.st==="needs_review"&&gdup[id])){dups.push(id);return}
    if(e.st==="needs_review"&&!given[e.id]){queue.push(e);return}
    entries.push(e);doms[e.d]=(doms[e.d]||0)+1;tops[e.k]=(tops[e.k]||0)+1;n[e.src]=(n[e.src]||0)+1});
  queue.sort(function(a,b){return a.m<b.m?1:-1});
  return {entries:entries,queue:queue,log:{ids:dups},counts:n,domains:doms,topics:tops}}
/* one Gemini row per file across the sheet and its archives: the fullest one wins (the 18 Nov archive keeps the
   long summaries that were emptied in the sheet); on a tie the newer source wins */
function allAi(st,fix){var by={},order=[],arch=st.arch||{};fix=fix||function(l){return l};
  var lists=Object.keys(arch).sort(function(a,b){return (arch[a].name||"")<(arch[b].name||"")?-1:1}).map(function(k){return fix(arch[k].rows||[])});
  var im=st.img||{};Object.keys(im).forEach(function(k){lists.unshift(fix(im[k].rows||[]))});
  lists.push(fix(st.ai||[]));
  lists.forEach(function(l){l.forEach(function(e){var o=by[e.id];if(!o)order.push(e.id);
    if(!o||strength(e)>strength(o)||(strength(e)===strength(o)&&(e.x||"").length>=(o.x||"").length))by[e.id]=e})});
  return order.map(function(id){return by[id]})}
/* ---------- binned copies ---------- */
function view(id){return "https://drive.google.com/file/d/"+encodeURIComponent(id)+"/view"}
/* where a file id lives now: itself, the copy kept in its place, or null when it sits in the bin for good */
function resolver(st){var mv=st.moved||{},gone=st.gone||{},memo={};
  return function(id){if(id in memo)return memo[id];var to=id;
    for(var i=0;i<6&&mv[to];i++)to=mv[to];
    return memo[id]=gone[to]?null:to}}
function relinker(st,tally){var res=resolver(st);
  return function(list){var out=[];list.forEach(function(e){if(!e)return;var to=res(e.id);
    if(to===null){tally.gone[e.id]=1;return}
    if(to!==e.id){tally.moved[e.id]=1;e=Object.assign({},e,{from:e.id,id:to,u:view(to)})}
    out.push(e)});return out}}
function build(st){var tally={gone:{},moved:{}},fix=relinker(st,tally);
  var m=merge(allAi(st,fix),fix(st.auto||[]));
  m.meta={v:3,sheetId:st.sheetId,modified:st.modified,fetched:st.fetched,count:m.entries.length,domains:m.domains,topics:m.topics,ai:m.counts.ai,rules:m.counts.rules,manual:m.counts.manual,
    queue:m.queue.length,dups:m.log.ids.length,autoRows:st.autoRows,hasAuto:st.hasAuto,autoId:st.autoId||"",archives:Object.keys(st.arch||{}).length,images:Object.keys(st.img||{}).reduce(function(n,k){return n+((st.img[k].rows||[]).length)},0),
    relinked:Object.keys(tally.moved).length,binned:Object.keys(tally.gone).length,binAt:st.binAt||""};
  m.raw=st;return m}

function checkedAt(){var n=0;try{n=Number(localStorage.getItem(CK)||0)}catch(e){}return n||0}
async function load(){if(mem)return mem;var st=null;try{st=await get(KEY)}catch(e){}mem=st?build(st):null;return mem}
async function save(){if(mem&&mem.raw)await set(KEY,mem.raw)}
var busy=null;
function ensure(force){if(busy)return busy;busy=ensure1(force).finally(function(){busy=null});return busy}
async function ensure1(force){
  var cur=await load();
  if(!force&&cur&&Date.now()-checkedAt()<10*60000)return cur;
  var f=await findSheet(),af=await findAuto(false),arcs=await findArchives(),imgs=[];try{imgs=await findImages()}catch(e){}
  try{localStorage.setItem(CK,String(Date.now()))}catch(e){}
  var old=cur&&cur.raw,sig=[f.id,f.modifiedTime,af?af.id+":"+af.modifiedTime:"-"].concat(arcs.concat(imgs).map(function(a){return a.id+":"+a.modifiedTime}).sort()).join("|");
  if(old&&old.sig===sig&&force!=="full"){
    if(await scanBin(old,false)){await set(KEY,old);mem=build(old);try{window.dispatchEvent(new CustomEvent("posvault",{detail:mem.meta}))}catch(e){}}
    return mem}
  var tb=await tabs(f.id),has=function(n){return tb.some(function(t){return t.title===n})};
  if(!has(T_AI))throw new Error('The sheet "'+SHEET_NAME+'" has no "'+T_AI+'" tab.');
  var st={v:4,sig:sig,sheetId:f.id,modified:f.modifiedTime,fetched:new Date().toISOString(),ai:[],auto:[],autoRows:0,autoId:af?af.id:"",hasAuto:!!af,hasQueue:has(T_QUEUE),arch:{},img:{},
    moved:old&&old.moved||{},movedRows:old&&old.autoId===(af&&af.id)&&force!=="full"?old.movedRows||0:0,gone:old&&old.gone||{},binAt:old&&old.binAt||"",binFull:old&&old.binFull||""};
  (await wide(f.id,T_AI,"A2")).forEach(function(r){var e=entry(r,"ai");if(e)st.ai.push(e)});
  /* archives never change once written: re-read one only when Drive says it changed */
  for(var i=0;i<arcs.length;i++){var a=arcs[i],was=old&&old.arch&&old.arch[a.id];
    if(was&&was.modified===a.modifiedTime&&force!=="full"){st.arch[a.id]=was;continue}
    var at=await tabs(a.id),t=(at.filter(function(x){return /^Index/.test(x.title)})[0]||at[0]||{}).title;if(!t)continue;
    var rows=[];(await wide(a.id,t,"A2")).forEach(function(r){var e=entry(r,"ai");if(e)rows.push(e)});
    st.arch[a.id]={name:a.name,modified:a.modifiedTime,rows:rows}}
  /* image sheets: the live one changes often, archives never */
  for(var j=0;j<imgs.length;j++){var g=imgs[j],had=old&&old.img&&old.img[g.id];
    if(had&&had.modified===g.modifiedTime&&force!=="full"){st.img[g.id]=had;continue}
    var it=(await tabs(g.id)).filter(function(x){return /^Images/.test(x.title)}),irows=[];
    for(var k=0;k<it.length;k++)(await values(g.id,a1(it[k].title,"A2:I"))).forEach(function(r){var e=imgEntry(r);if(e)irows.push(e)});
    st.img[g.id]={name:g.name,modified:g.modifiedTime,rows:irows}}
  if(af){
    var same=old&&old.autoId===af.id,keep=same&&force!=="full"&&old.autoRows>0?old.autoRows:0;
    if(keep){ /* the last row already on the phone must still be where it was; if not, read the whole tab again */
      var chk=await values(af.id,a1(T_AUTO,"A"+(keep+1)+":A"+(keep+1))),lastId=old.auto.length?old.auto[old.auto.length-1].id:"";
      if(!chk.length||String(chk[0][0]||"")!==String(old.autoLast||lastId))keep=0}
    st.auto=keep?old.auto.slice():[];st.autoRows=keep;st.autoLast=keep?old.autoLast:"";
    var ar=await values(af.id,a1(T_AUTO,"A"+(keep+2)+":Z"));
    ar.forEach(function(r){st.autoRows++;st.autoLast=String(r[0]||"");var e=entry(r,"rules");if(e)st.auto.push(e)});
    /* pairs other phones (or this one, earlier) found in the bin; the tab is only ever added to */
    var at2=await tabs(af.id);
    if(at2.some(function(t){return t.title===T_MOVED})){
      (await values(af.id,a1(T_MOVED,"A"+(st.movedRows+2)+":B"))).forEach(function(r){st.movedRows++;var a=String(r[0]||"").trim(),b=String(r[1]||"").trim();
        if(!a||a==="old_id")return;if(b)st.moved[a]=b;else delete st.moved[a]})}}
  await scanBin(st,force==="full");
  await set(KEY,st);mem=build(st);
  try{window.dispatchEvent(new CustomEvent("posvault",{detail:mem.meta}))}catch(e){}
  return mem}
/* Drive's bin: copies the duplicate clean-up moved there carry posDup=<kept id>; anything else in the bin was put
   there by hand. A short look (only what changed since the last look) runs each time the vault is opened; the whole
   bin is read once a week, or when asked, which also notices files taken back out of the bin.
   Returns true when anything changed. */
async function scanBin(st,full){
  if(!full&&st.binChecked&&Date.now()-st.binChecked<120000)return false;
  full=full||!st.binAt||Date.now()-new Date(st.binFull||0).getTime()>7*86400000;
  var started=new Date().toISOString(),since=full?"":new Date(new Date(st.binAt).getTime()-6*3600000).toISOString();
  var q="trashed=true and 'me' in owners and mimeType!='application/vnd.google-apps.folder'"+(since?" and modifiedTime > '"+since+"'":"");
  var mv=st.moved=st.moved||{},gone=full?{}:Object.assign({},st.gone||{}),fresh=[],page="",changed=false;
  for(var i=0;i<500;i++){
    var d=await gjson(API+"/files?spaces=drive&pageSize=1000&fields="+encodeURIComponent("nextPageToken,files(id,appProperties)")+"&q="+encodeURIComponent(q)+(page?"&pageToken="+encodeURIComponent(page):""),null,"Reading Drive's bin");
    (d.files||[]).forEach(function(f){var k=f.appProperties&&f.appProperties.posDup;
      if(k){if(mv[f.id]!==k){mv[f.id]=k;fresh.push([f.id,k,started]);changed=true}}else gone[f.id]=1});
    if(!d.nextPageToken)break;page=d.nextPageToken}
  var before=Object.keys(st.gone||{}),after=Object.keys(gone);
  if(before.length!==after.length||after.some(function(k){return !st.gone[k]}))changed=true;
  st.gone=gone;st.binAt=started;st.binChecked=Date.now();if(full)st.binFull=started;
  if(fresh.length)try{await keepPairs(st,fresh)}catch(e){}   /* the phone still has them; the next look writes them again */
  return changed}
/* writes [old id, kept id, when] rows to "Moved copies", making the tab the first time */
async function keepPairs(st,rows){
  var aid=st.autoId;if(!aid){var af=await findAuto(true,await findSheet());aid=st.autoId=af.id;st.hasAuto=true}
  var tb=await tabs(aid);
  if(!tb.some(function(t){return t.title===T_MOVED})){
    await gjson(SH+aid+":batchUpdate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({requests:[{addSheet:{properties:{title:T_MOVED,gridProperties:{rowCount:1000,columnCount:3,frozenRowCount:1}}}}]})},"Making the Moved copies tab");
    rows=[["old_id","kept_id","found_at"]].concat(rows)}
  for(var i=0;i<rows.length;i+=4000){
    var r=await gfetch(SH+aid+"/values/"+encodeURIComponent(a1(T_MOVED,"A1"))+":append?valueInputOption=RAW&insertDataOption=INSERT_ROWS",
      {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({values:rows.slice(i,i+4000)})});
    if(!r.ok)throw await fail(r,"Saving the moved copies")}}
/* "Restore what this moved" put these files back: their records point at themselves again */
async function unmove(ids){var cur=await load();if(!cur||!cur.raw||!ids||!ids.length)return cur;var st=cur.raw,now=new Date().toISOString(),rows=[];
  ids.forEach(function(id){if(st.moved&&st.moved[id]){delete st.moved[id];rows.push([id,"",now])}if(st.gone)delete st.gone[id]});
  if(rows.length)try{await keepPairs(st,rows)}catch(e){}
  await set(KEY,st);mem=build(st);return mem}
/* vault-scan.js has just added these rows to the "Auto index" tab: take them into the phone's copy without re-reading */
function absorb(rows,autoId){if(!mem||!mem.raw)return;var st=mem.raw;st.hasAuto=true;if(autoId)st.autoId=autoId;
  rows.forEach(function(r){st.autoRows++;st.autoLast=String(r[0]||"");var e=entry(r,"rules");if(e)st.auto.push(e)});
  mem=build(st)}
/* you looked at a queued file yourself */
async function manual(id,type,note){
  var cur=await load();if(!cur)throw new Error("Open the vault first.");
  var q=cur.queue.filter(function(e){return e.id===id})[0];if(!q)throw new Error("That file is not waiting for review any more.");
  var now=new Date(Date.now()+19800000).toISOString().slice(0,16)+"+05:30";
  var row=[q.id,q.t,q.u,q.p,q.ft,q.m,"","drive",type||"other","","","","","","",String(note||"").slice(0,1500),"","","yes","","","Reviewed by hand in Pranju OS","","manual","",now];
  var aid=cur.raw.autoId;if(!aid){var af=await findAuto(true,await findSheet());aid=af.id}
  var r=await gfetch(SH+aid+"/values/"+encodeURIComponent(a1(T_AUTO,"A1"))+":append?valueInputOption=RAW&insertDataOption=INSERT_ROWS",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({values:[row]})});
  if(!r.ok)throw await fail(r,"Saving your review");
  absorb([row],aid);await save();return mem}

/* ---------- coverage: every file you own in Drive against the index ---------- */
/* working sheets of Pranju OS and of the AI reviews themselves: not documents to review */
var OWN=/^(WA Review learning log|Pranju OS Drafts)$/i;
function junkName(n){return /\.(tmp|thumb|nomedia)$/i.test(n)||/\.thumb\.tmp$/i.test(n)}
/* rows: [id, name, mimeType, modifiedTime, createdTime, size, md5, parent] */
async function listDrive(progress,opt){
  opt=opt||{};var rows=[],page="",junk=0,q="trashed=false and mimeType!='application/vnd.google-apps.folder' and 'me' in owners"+(opt.q?" and ("+opt.q+")":"");
  var skipId=mem&&mem.raw?mem.raw.sheetId:"";
  for(var i=0;i<20000;i++){   /* ends when Drive has no more pages; pages can be much smaller than 1000 */
    var d=await gjson(API+"/files?spaces=drive&pageSize=1000&fields="+encodeURIComponent("nextPageToken,files(id,name,mimeType,modifiedTime,createdTime,size,md5Checksum,parents,appProperties)")+"&q="+encodeURIComponent(q)+(page?"&pageToken="+encodeURIComponent(page):""),null,"Drive listing");
    (d.files||[]).forEach(function(f){
      if((f.appProperties&&f.appProperties.pos)||f.id===skipId||/\.(vault|gpx)$/i.test(f.name)||f.name==="master_document_vault.json"||f.name==="reviewed_files_log.json"||isOwnSheet(f.name)||OWN.test(f.name))return;
      if(junkName(f.name)){junk++;return}
      rows.push([f.id,f.name,f.mimeType,f.modifiedTime,f.createdTime||"",Number(f.size||0),f.md5Checksum||"",(f.parents||[])[0]||""])});
    if(progress)progress(rows.length+junk);
    if(!d.nextPageToken)break;page=d.nextPageToken}
  return {files:rows,junk:junk,at:new Date().toISOString()}}
function kind(m,n){m=String(m||"");n=String(n||"").toLowerCase();
  if(m.indexOf("image/")===0)return "Images";if(m.indexOf("video/")===0)return "Videos";if(m.indexOf("audio/")===0)return "Audio";
  if(m==="application/pdf")return "PDFs";if(/spreadsheet|excel|csv/.test(m)||/\.(xlsx?|csv|ods)$/.test(n))return "Sheets";
  if(/document|word|text\/plain|rtf|presentation|powerpoint/.test(m)||/\.(docx?|txt|rtf|odt|pptx?)$/.test(n))return "Docs";return "Other"}
async function coverage(progress){var cur=await load();if(!cur)throw new Error("Open the vault first.");
  var d=await listDrive(progress),files=d.files||[],rec={},dup={},que={};
  cur.entries.forEach(function(e){rec[e.id]=1});cur.log.ids.forEach(function(i){dup[i]=1});cur.queue.forEach(function(e){que[e.id]=1});
  var res={junk:d.junk,total:files.length,records:0,logged:0,waiting:0,none:0,byType:{},missing:[]};
  files.forEach(function(f){var ty=kind(f[2],f[1]),b=res.byType[ty]=res.byType[ty]||{total:0,records:0,logged:0,waiting:0,none:0};b.total++;
    if(rec[f[0]]){res.records++;b.records++}else if(dup[f[0]]){res.logged++;b.logged++}else if(que[f[0]]){res.waiting++;b.waiting++}else{res.none++;b.none++;res.missing.push(f)}});
  res.missing.sort(function(a,b){return a[3]<b[3]?1:-1});res.at=d.at;return res}

function label(k){k=String(k||"").replace(/[_-]+/g," ").trim();return k?k.charAt(0).toUpperCase()+k.slice(1):"Other"}
function norm(s){return String(s||"").toLowerCase()}
/* ---------- search (1 Dec 2026: smarter matching) ----------
   Text and what you type are put in the same shape first: lower case, "25 kVA" / "25-kva" / "25kva" all become
   "25kva", "₹20,650" becomes "rs 20650", slashes and dashes become spaces (memo SDE/SESD/T-9/2026/3504 can be found
   by 3504). Words of 1–2 letters must be a whole word (LA, CT, DC), 3 letters the start of a word (dtr → DTRs),
   longer ones anywhere. A word found nowhere in the vault is matched to the closest spelling that is there
   (Bilashipara → bilasipara, Hazarika → hajarika, a slip of one or two letters), and the page says so. */
var UNIT=/(\d)\s*-?\s*(kwh|kva|kv|kw|mva|mw|mu|km|sq\.?\s?mm|mm|mtrs?)(?![a-z])/g;
function nq(s){s=String(s==null?"":s).toLowerCase().replace(/₹/g," rs ").replace(/(\d),(?=\d)/g,"$1")
  .replace(UNIT,function(m,d,u){return d+u.replace(/[^a-z]/g,"")});
  return s.replace(/(\d)\.(?=\d)/g,"$1\u0001").replace(/\./g," ").replace(/\u0001/g,".").replace(/[^a-z0-9.&ঀ-৿ऀ-ॿ]+/g," ").replace(/\s+/g," ").trim()}
/* ---------- keywords (2 Dec 2026) ----------
   Every record gets extra search words, made here by rules with no AI and never saved, so all old records have them
   the moment the page loads: the full form of each abbreviation it uses and the other way round (DTR ↔ distribution
   transformer, ESD ↔ electrical sub-division), the words of each ALIKE group it touches (transfer → posting), the
   month and year of every date in it ("May 2025", "2025"), and "assamese" for files written in Assamese script.
   Gemini also writes its own keywords for new rows (column AA); both are searched. A word found only through a
   keyword counts as a full match, so "posting" finds a transfer petition straight away. */
var ABBR=[["esd","electrical sub-division","electrical sub division"],["sde","sub-divisional engineer"],["sdo","sub-divisional officer"],["ceo","chief executive officer"],
 ["je","junior engineer"],["smr","meter reader"],["sbo","substation operator"],["fme","field maintenance"],["rti","right to information","information request"],["pio","public information officer"],
 ["jjm","jal jeevan mission"],["pwss","piped water supply scheme","water supply"],["phe","public health engineering"],["pwd","public works department"],["t&c","testing and commissioning","testing"],
 ["ctpt","ct pt","metering unit"],["rdss","revamped distribution sector scheme"],["ddugjy","deen dayal upadhyaya gram jyoti yojana"],["ipds","integrated power development scheme"],
 ["dpr","detailed project report"],["boq","bill of quantities"],["bpl","below poverty line"],["aerc","electricity regulatory commission"],["cgrf","grievance redressal forum"],
 ["nec","nagaon electrical circle"],["ned","nagaon electrical division"],["besd","bilasipara electrical sub-division","bilasipara esd"],["sesd","samaguri electrical sub-division","samaguri esd"],
 ["o&m","operation and maintenance","maintenance"],["gst","goods and services tax"],["ddma","disaster management"],["nhidcl","national highway"],["nsc","new service connection"],
 ["ab cable","aerial bunched cable"],["mu","million units"],["lok adalat","court"],["first appeal","rti appeal"]];
/* ALIKE members too common or too short to say what a file is about: they never add words, though typing them
   still finds the group */
var WEAK=/^(line|damage|advance|payment|memo|letter|pay|meter|metre|bill|rc|lt|ht|ct|pt|la|mf|dc|abc|psc|tree|receipt|application|connection|sanction|testing|maintenance|court|water supply)$/;
var MON=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
var KWG=null;
function kwGroups(){if(KWG)return KWG;KWG=ALIKE.concat(ABBR).map(function(g){var n=g.map(nq);
  return {all:n,trig:n.filter(function(m){return !WEAK.test(m)&&m.length>=3})}}).filter(function(g){return g.trig.length});return KWG}
var DT=/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})\b/g,DT2=/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(20\d\d)\b/gi;
function ruleWords(e,src){src=src||" "+nq(e.t+" "+e.x+" "+e.d+" "+(e.kw||""))+" ";var out=[],seen={};
  /* one pass over the record's words, then each trigger is a quick look-up (phrases: a text search) */
  var set={};src.split(" ").forEach(function(w){if(w)set[w]=1});
  var put=function(w){if(!seen[w]&&!set[w]){seen[w]=1;out.push(w)}};
  kwGroups().forEach(function(g){for(var i=0;i<g.trig.length;i++){var m=g.trig[i];
    var sp=m.indexOf(" ");if(sp>=0?set[m.slice(0,sp)]&&src.indexOf(" "+m+" ")>=0:set[m]||set[m+"s"]){g.all.forEach(put);return}}});
  var m,txt=String(e.x||"")+" "+String(e.t||"");DT.lastIndex=0;DT2.lastIndex=0;
  while((m=DT.exec(txt))){var mo=+m[2],y=+m[3];if(y<100)y+=2000;if(mo>=1&&mo<=12&&y>=2000&&y<=2035){put(MON[mo-1]+" "+y);put(String(y))}}
  while((m=DT2.exec(txt))){put(m[1].toLowerCase()+" "+m[2]);put(m[2])}
  if(e.ft==="image"&&(m=/^(\d{4})-(\d\d)/.exec(String(e.m||"")))&&+m[2]>=1&&+m[2]<=12){put(MON[+m[2]-1]+" "+m[1]);put(m[1])}
  if(/[\u0980-\u09FF]/.test(txt)||set.assamese)put("assamese");
  return out.join(" ")}
var hays=new WeakMap();
function hay(e){var h=hays.get(e);if(!h){var a=" "+nq(e.t+" "+e.x+" "+e.d+" "+e.p)+" ",g=e.kw?nq(e.kw)+" ":"",k=g+ruleWords(e,a+g);
  h={t:" "+nq(e.t)+" ",s:" "+nq(e.s)+" ",a:a+k+" ",k:k};hays.set(e,h)}return h}
function has(h,w){if(w.indexOf(" ")>=0||w.length>3)return h.indexOf(w)>=0;if(w.length<=2)return h.indexOf(" "+w+" ")>=0;return h.indexOf(" "+w)>=0}
/* Assamese/Bengali names are spelt many ways in English: sh/s, ph/f, z/j, w/v, y/i, ee/i, oo/u, doubled letters */
function skel(w){return w.replace(/([bcdgkpst])h/g,"$1").replace(/ph/g,"f").replace(/z/g,"j").replace(/w/g,"v").replace(/y/g,"i").replace(/ee|ii/g,"i").replace(/oo|uu/g,"u").replace(/(.)\1+/g,"$1")}
function lev(a,b,cap){if(Math.abs(a.length-b.length)>cap)return cap+1;var p=[],i,j;for(j=0;j<=b.length;j++)p[j]=j;
  for(i=1;i<=a.length;i++){var c=[i],lo=i;for(j=1;j<=b.length;j++){c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));if(c[j]<lo)lo=c[j]}if(lo>cap)return cap+1;p=c}
  return p[b.length]}
var vocab=null,vocabOf=null;
function words(){if(vocab&&vocabOf===mem)return vocab;var f=new Map();
  mem.entries.forEach(function(e){hay(e).a.split(" ").forEach(function(w){if(w.length>=4&&!/\d/.test(w))f.set(w,(f.get(w)||0)+1)})});
  vocab=f;vocabOf=mem;return f}
function known(w){var v=words(),hit=false;v.forEach(function(n,k){if(!hit&&k.indexOf(w)>=0)hit=true});return hit}
function closest(w){var v=words(),sk=skel(w),cap=w.length>=8?2:1,out=[];
  v.forEach(function(n,k){if(Math.abs(k.length-w.length)>2)return;var same=skel(k)===sk,d=same?0:lev(w,k,cap);if(same||d<=cap)out.push({k:k,d:same?0:d,n:n})});
  out.sort(function(a,b){return a.d-b.d||b.n-a.n});return out.slice(0,3).map(function(x){return x.k})}
/* what you typed -> [{w, alts, fix}] ; phrases from the list above are kept together */
function terms(q){var s=" "+nq(q)+" ",out=[];
  ALIKE.forEach(function(g){g.forEach(function(m){m=nq(m);if(m.indexOf(" ")<0)return;var at=s.indexOf(" "+m+" ");
    if(at>=0){out.push({w:m,alts:alike(m),fix:null});s=s.slice(0,at)+" "+s.slice(at+m.length+1)}})});
  s.split(" ").filter(Boolean).forEach(function(w){out.push({w:w,alts:alike(w),fix:null})});
  if(mem)out.forEach(function(t){if(t.w.length>=4&&!/\d/.test(t.w)&&t.w.indexOf(" ")<0&&!known(t.w)){var c=closest(t.w);if(c.length)t.fix=c}});
  return out}
/* null when a word is missing; else {score, loose} */
function match(e,ts){var h=hay(e),score=0,loose=false;
  for(var i=0;i<ts.length;i++){var t=ts[i],w=t.w;
    if(has(h.a,w)){score+=has(h.t,w)?6:has(h.s,w)?3:1;continue}
    var j,hit=false;
    if(t.fix)for(j=0;j<t.fix.length;j++)if(has(h.a,t.fix[j])){hit=true;score+=has(h.t,t.fix[j])?5:2;break}
    if(hit)continue;
    for(j=0;j<t.alts.length;j++)if(has(h.a,t.alts[j])){hit=true;break}
    if(!hit)return null;loose=true;score+=1}
  return {score:score,loose:loose}}
/* builds the search text of every record in small bites after the page opens, so the first search is instant */
var warming=null;
function warm(){if(!mem||warming===mem)return;var m=warming=mem,list=m.entries,i=0;
  (function step(){if(mem!==m)return;var end=Math.min(list.length,i+400);for(;i<end;i++)hay(list[i]);
    if(i<list.length)setTimeout(step,0);else if(mem===m)words()})()}
function search(q,max){var ts=terms(q);if(!ts.length||!mem)return [];var res=[];
  mem.entries.forEach(function(e){var m=match(e,ts);if(m&&!m.loose)res.push(Object.assign({score:m.score},e))});
  res.sort(function(a,b){return b.score-a.score||(a.m<b.m?1:-1)});
  return res.slice(0,max||50)}
/* search-first lookup. Returns {exact, related, words, fixed}: "exact" has every word you typed (or its corrected
   spelling); "related" has, for at least one word, only a word that means the same (DTR for transformer).
   fixed = [[typed, used]] for words that were matched to a spelling found in the vault. opt.topic keeps to one
   topic. No words + a topic = that topic's newest records. */
function find(q,opt){opt=opt||{};var out={exact:[],related:[],words:[],fixed:[]};if(!mem)return out;
  var ts=terms(q),max=opt.max||40;
  out.words=String(q||"").toLowerCase().split(/\s+/).filter(Boolean);
  ts.forEach(function(t){if(t.fix){out.fixed.push([t.w,t.fix[0]]);t.fix.forEach(function(f){out.words.push(f)})}});
  if(!ts.length){if(!opt.topic)return out;
    out.exact=mem.entries.filter(function(e){return e.k===opt.topic}).sort(function(a,b){return a.m<b.m?1:-1}).slice(0,max);return out}
  mem.entries.forEach(function(e){if(opt.topic&&e.k!==opt.topic)return;var m=match(e,ts);if(!m)return;
    (m.loose?out.related:out.exact).push({e:e,score:m.score})});
  /* a correction that found nothing is not worth mentioning */
  if(!out.exact.length&&!out.related.length)out.fixed=[];
  var srt=function(a,b){return b.score-a.score||(a.e.m<b.e.m?1:-1)},pick=function(a){return a.sort(srt).slice(0,max).map(function(x){return x.e})};
  out.nExact=out.exact.length;out.nRelated=out.related.length;out.exact=pick(out.exact);out.related=pick(out.related);return out}

/* ---------- answer cards: figures (1 Dec 2026) ----------
   Ask for a rate, cost, charge or amount ("25 kVA repair rate", "pole grouting cost", "compounding charge") and the
   vault reads the matching records for money figures sitting next to what you asked about, each with the memo
   number and date found beside it and a link to the file. Newest first. When records give different figures, the
   card says so and marks the newest; the memo is still the authority. Pure text reading on the phone, no AI. */
var INTENT=/^(rate|rates|cost|costs|price|prices|amount|amounts|charge|charges|fee|fees|value|rs|inr|how|much|figure|figures|tariff)$/;
var STOP=/^(of|for|the|a|an|per|what|is|are|in|to|and|at|on|by|with|me|show|give|tell|current|latest|new)$/;
var UNITQ=/^\d+(?:\.\d+)?(kwh|kva|kv|kw|mva|mw|km|sqmm|mm)$/;
var AMT=/(?:₹|\bRs\.?|\bINR)\s*([\d,]*\d(?:\.\d+)?)(\s*(?:lakhs?|lacs?|crores?|cr\b|L\b))?(?:\s*\/-)?(\s*(?:\/|per)\s*(?:km|kw|kva|unit|manday|man-day|day|consumer|meter|month|pole|set|metre|m)\b)?|\b(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d{4,}(?:\.\d+)?)\s*\/-/gi;
var DATE=/\b(?:dt\.?|dated|date[d:]?)\s*(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/i;
var MEMO=/\b[A-Z][A-Za-z()&.]*(?:\/[A-Za-z0-9()&.-]+(?: [A-Za-z0-9()&.-]+(?=\/))?){3,}/;
function reOf(t){var parts=t.match(/\d+(?:\.\d+)?|[a-z&]+|[^\sa-z\d]+/g)||[t];
  return new RegExp((/^[a-z\d]/.test(t)?"\\b":"")+parts.map(function(p){return p.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}).join("[\\s,.\\/-]*"),"gi")}
function isoOf(m){if(!m)return "";var y=+m[3];if(y<100)y+=2000;var mo=+m[2],d=+m[1];if(mo<1||mo>12||d<1||d>31)return "";
  return y+"-"+String(mo).padStart(2,"0")+"-"+String(d).padStart(2,"0")}
function amountOf(m){if(m[4])return {val:parseFloat(m[4].replace(/,/g,"")),per:"",txt:"₹"+m[4]};
  var v=parseFloat(m[1].replace(/,/g,"")),mul=m[2]?/cr/i.test(m[2])?1e7:1e5:1,per=m[3]?m[3].replace(/\s*(?:\/|per)\s*/i,"").toLowerCase():"";
  return {val:v*mul,per:per,txt:"₹"+m[1]+(m[2]?" "+m[2].trim():"")+(per?"/"+per:"")}}
function clip(text,a,b){var s=Math.max(0,a),e=Math.min(text.length,b),p=text.lastIndexOf(" · ",a);if(p>=s-40&&p>=0)s=p+3;
  var n=text.indexOf(" · ",b);if(n>=0&&n<=e+40)e=n;return (s>0?"…":"")+text.slice(s,e).trim()+(e<text.length?"…":"")}
function figures(q,opt){opt=opt||{};if(!mem)return null;
  var all=terms(q);if(!all.length)return null;
  var intent=all.some(function(t){return INTENT.test(t.w)||UNITQ.test(t.w)});if(!intent)return null;
  var ts=all.filter(function(t){return !INTENT.test(t.w)&&!STOP.test(t.w)});if(!ts.length)return null;
  var anchor=ts.filter(function(t){return /\d/.test(t.w)})[0]||ts.slice().sort(function(a,b){return b.w.length-a.w.length})[0];
  var ares=[anchor.w].concat(anchor.fix||[],anchor.alts).map(reOf);
  var cands=[];mem.entries.forEach(function(e){if(opt.topic&&e.k!==opt.topic)return;var m=match(e,ts);if(m)cands.push({e:e,score:m.score-(m.loose?2:0)})});
  cands.sort(function(a,b){return b.score-a.score||(a.e.m<b.e.m?1:-1)});
  var items=[],seen={};
  cands.slice(0,150).forEach(function(c){var e=c.e,text=String(e.x||e.s||"");if(!text)return;var got=0;
    ares.forEach(function(re){re.lastIndex=0;var am,k=0;
      while(got<3&&k++<6&&(am=re.exec(text))){var aEnd=am.index+am[0].length,hit=null;
        AMT.lastIndex=aEnd;var f=AMT.exec(text);
        if(f&&f.index-aEnd<=90)hit=f;
        else{var back=text.slice(Math.max(0,am.index-60),am.index),bm,last=null,r2=new RegExp(AMT.source,"gi");while((bm=r2.exec(back)))last=bm;
          if(last){hit=last;hit.index+=Math.max(0,am.index-60)}}
        if(!hit)continue;
        var amt=amountOf(hit);if(!amt.val||amt.val<10)continue;
        var near=text.slice(Math.max(0,hit.index-250),hit.index+250),dm=near.match(DATE)||text.match(DATE),iso=isoOf(dm);
        var mm=near.replace(/memo nos: [^·]+/,"").match(MEMO),memo=mm?mm[0]:"";
        if(!memo){var mf=text.match(/memo nos: ([^·]+)/);if(mf)memo=mf[1].split(/\s*[|,;]\s*/)[0].trim()}
        var key=amt.val+"|"+amt.per,dk=memo?key+"|"+memo:e.id+"|"+key;if(seen[dk])continue;seen[dk]=1;got++;
        items.push({amt:amt.txt,val:amt.val,per:amt.per,key:key,snip:clip(text,Math.min(am.index,hit.index)-50,Math.max(aEnd,hit.index+hit[0].length)+40),
          date:iso||String(e.m||"").slice(0,10),dated:!!iso,memo:memo,e:e})}})});
  if(!items.length)return null;
  items.sort(function(a,b){return a.date<b.date?1:a.date>b.date?-1:0});
  var keys={};items.forEach(function(i){keys[i.key]=1});
  return {anchor:anchor.w,items:items.slice(0,opt.max||6),total:items.length,conflict:Object.keys(keys).length>1}}
/* every file in Drive, reviewed or not, photos included: Google's own index of names and of the text inside files */
async function driveSearch(q,skip){var words=String(q||"").split(/\s+/).filter(function(w){return w.length>=2}).slice(0,6);if(!words.length)return [];
  var qs="trashed=false and 'me' in owners and mimeType!='application/vnd.google-apps.folder' and "+words.map(function(w){return "fullText contains '"+w.replace(/\\/g,"\\\\").replace(/'/g,"\\'")+"'"}).join(" and ");
  var d=await gjson(API+"/files?spaces=drive&pageSize=40&fields="+encodeURIComponent("files(id,name,mimeType,modifiedTime,appProperties)")+"&q="+encodeURIComponent(qs),null,"Drive search");
  skip=skip||{};return (d.files||[]).filter(function(f){return !skip[f.id]&&!f.appProperties&&!junkName(f.name)&&!isOwnSheet(f.name)&&!OWN.test(f.name)}).slice(0,20)
    .map(function(f){return {id:f.id,t:f.name,u:"https://drive.google.com/file/d/"+encodeURIComponent(f.id)+"/view",m:f.modifiedTime||"",kind:kind(f.mimeType,f.name)}})}
window.PosVault={unmove:unmove,find:find,figures:figures,warm:warm,driveSearch:driveSearch,topicOf:topicOf,coverage:coverage,checkedAt:checkedAt,load:load,ensure:ensure,search:search,domainLabel:label,manual:manual,absorb:absorb,save:save,listDrive:listDrive,kind:kind,
  names:{sheet:SHEET_NAME,ai:T_AI,auto:T_AUTO,queue:T_QUEUE,autoSheet:AUTO_NAME},
  /* {file id: status} for every Gemini row, sheet and archives (vault-scan.js uses it so archived files count as done) */
  aiStatus:function(){var o={};if(mem&&mem.raw)allAi(mem.raw).forEach(function(e){o[e.id]=e.st||"reviewed"});return o},
  g:{token:token,gfetch:gfetch,gjson:gjson,fail:fail,findSheet:findSheet,findAuto:findAuto,values:values,tabs:tabs,a1:a1,sleep:sleep,API:API,SH:SH},
  _:{entry:entry,imgEntry:imgEntry,merge:merge,build:build,scanBin:scanBin,nq:nq,skel:skel,ruleWords:ruleWords,wide:wide,use:function(st){mem=build(st);return mem}}};
})();
