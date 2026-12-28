/* Pranju OS · APDCL Studio, probable bypass finder (28 Dec 2026).
   Reads up to 24 consumer-wise MRRs together and lists the consumers whose pattern looks like a bypass.
   No screen code here: checked in Node by tools/test-apdcl-bypass.js.

   One MRR month is kept as a small "strip" (units, payment, balance, type per consumer), so 24 months fit on a phone.
   What the reports mean (checked on the Nov 2026 MRR):
     - The MRR of bill month M holds the units and the payments of month M−1 (every payment date in the Nov MRR is in October).
     - For prepaid consumers "Payment Date" is the last recharge of that month; no date = no recharge.
     - "Negative Balance" is a positive figure: the amount below zero.
     - "Not Billed" postpaid rows show 0 units because nobody billed them: that is "unknown", never "zero units".
     - The MRR does not say whether a prepaid meter is disconnected. ARMS's Prepaid Consumers list does ("Disconnection State").
       Without that list, zero units + negative balance + no recharge is taken as "probably disconnected". */
(function(root){
"use strict";
var A=typeof require!=="undefined"&&typeof module!=="undefined"?require("./apdcl-rev.js"):root.ApdclRev,U=A.util;
var DEF={zeroM:3,lowM:6,lowU:20,dropPct:70,dropMin:50,noRcD:90,negMin:500,billedM:6};
var TYPES=["NORMAL","TDC","PDC","SPREPD","PREPAID","CONVERTED","NON EXISTING"];
var F={UNKNOWN:1,DEFECT:2,SOLAR:4};
/* farm and temporary connections are often idle; Jeevan Dhara homes normally use very little */
var SEASONAL={"51":1,"54":1,"55":1,"69":1},LIFELINE={"43":1,"44":1};
var SIGNALS={
  gone:{label:"Balance over, no recharge, zero units",hint:"Prepaid. Supply should be off. If the house has light, it is a bypass or a direct line."},
  tdcUnits:{label:"TDC, but units recorded",hint:"The meter ran after disconnection: unauthorised reconnection."},
  payZero:{label:"Zero units, but still paying",hint:"Someone lives there and recharges or pays, yet the meter records nothing."},
  zero:{label:"Zero units since long",hint:"A connected consumer whose meter has recorded nothing month after month."},
  drop:{label:"Units fell suddenly",hint:"Uses far less than it did in the same months last year (or in the six months before)."},
  low:{label:"Low units since long",hint:"Every month stays at or below the low-unit limit."},
  tdcNoPay:{label:"TDC, no recharge or payment",hint:"Disconnected and never came back to pay. Check whether the premises is occupied and has light."},
  noRc:{label:"No recharge since long",hint:"Prepaid, no recharge within the limit, whatever the units."},
  neg:{label:"Negative balance",hint:"Prepaid, below zero by more than the limit."}};

function dayNo(d){return d?Math.round(Date.parse(d+"T00:00:00Z")/864e5):0;}
function isoDay(x){return x?new Date(x*864e5).toISOString().slice(0,10):"";}
function lastDay(m){return isoDay(dayNo(U.addMonth(m,1)+"-01")-1);}

/* ---------------- one month, kept small ---------------- */
function strip(month,cons){var N=cons.length,o={v:1,month:month,no:new Array(N),u:new Float32Array(N),neg:new Float32Array(N),pd:new Uint16Array(N),t:new Uint8Array(N),f:new Uint8Array(N)};
  cons.forEach(function(c,i){o.no[i]=c.no;o.u[i]=c.uc;o.neg[i]=Math.abs(c.neg||0);o.pd[i]=Math.max(0,dayNo(c.payDate));var k=TYPES.indexOf(c.type);o.t[i]=k<0?255:k;
    var prepaid=c.type==="SPREPD"||c.type==="PREPAID";
    o.f[i]=(!prepaid&&c.bill==="Not Billed"&&!(c.uc>0)?F.UNKNOWN:0)|(c.meter==="DEFECTIVE"?F.DEFECT:0)|(c.sol>0?F.SOLAR:0);});
  return o;}

/* ---------------- ARMS "Prepaid Consumers" list ---------------- */
var SMART_WANT=["Consumer No","Disconnection State","Last Communicated Date","Remaining Amount"];
function detectSmart(sheets){for(var i=0;i<sheets.length;i++){var h=A.header(sheets[i].rows,SMART_WANT);if(h)return {kind:"smart",label:"Prepaid consumers (connection state)",sheet:i,h:h};}return null;}
function parseSmart(sheet,h){var by={},asOf="",N=0,st={};
  sheet.rows.slice(h.i+1).forEach(function(r){if(!r)return;var g=function(k){var j=h.col[k];return j===undefined?"":r[j];};var no=U.cno(g("consumer no"));if(!/^\d{3}[0-9A-Z]{5,}$/.test(no))return;
    var c={state:U.s(g("disconnection state")).toUpperCase(),comm:U.day(g("last communicated date")),ncd:g("non communicated days")===""?null:U.n(g("non communicated days")),rc:U.day(g("last recharge date")),rcAmt:U.n(g("last recharge amount")),bal:U.n(g("remaining amount")),conv:U.day(g("converted date"))};
    if(!by[no])N++;by[no]=c;st[c.state||"—"]=(st[c.state||"—"]||0)+1;if(c.comm>asOf)asOf=c.comm;});
  return {asOf:asOf,n:N,states:st,by:by};}

/* ---------------- money received after the last MRR ----------------
   pays: [{no,date}] . A report is trusted only as far as it runs on without a missing month from the last MRR's payments. */
function later(pays,latest){var last={},seen={},to="";(pays||[]).forEach(function(p){if(!p.date)return;var m=p.date.slice(0,7);if(!seen[m])seen[m]=["",""];
    if(!seen[m][0]||p.date<seen[m][0])seen[m][0]=p.date;if(p.date>seen[m][1])seen[m][1]=p.date;if(!last[p.no]||p.date>last[p.no])last[p.no]=p.date;});
  for(var m=latest;seen[m]&&seen[m][0].slice(8)<="05";m=U.addMonth(m,1))to=seen[m][1];
  return {last:last,to:to};}

/* ---------------- the analysis ----------------
   strips: any order; cons: full rows of the newest strip; x: {settings, opt, recharges, receipts, bills, cases, smart} */
function analyse(strips,cons,x){x=x||{};var o=Object.assign({},DEF,x.opt||{}),set=x.settings||A.DEF_SETTINGS;
  strips=strips.slice().sort(function(a,b){return a.month<b.month?-1:1;}).slice(-24);if(!strips.length)return null;
  var K=strips.length,L=strips[K-1],months=strips.map(function(q){return q.month;}),missing=[];
  for(var m=months[0];m<L.month;m=U.addMonth(m,1))if(months.indexOf(m)<0)missing.push(m);
  var at=strips.map(function(q){var M=new Map();for(var i=0;i<q.no.length;i++)M.set(q.no[i],i);return M;});
  var ghost={},prob={};(set.ghostDtrs||[]).forEach(function(d){ghost[String(d).toUpperCase()]=1;});(set.prob||[]).forEach(function(p){prob[U.cno(p)]=1;});
  var rc=later(x.recharges,L.month),py=later((x.receipts||[]).filter(function(r){return String(r.type).toUpperCase()==="ENERGY BILL";}),L.month),base=lastDay(U.addMonth(L.month,-1));
  var theft={};(x.bills||[]).forEach(function(b){if(b.kind==="theft"&&(!theft[b.no]||b.date>theft[b.no]))theft[b.no]=b.date;});
  var cases={};(x.cases||[]).forEach(function(c){var no=U.cno(c.ConsumerNo);if(no&&/bypass|hook|tamper|reconnect/i.test(U.s(c.Type)))cases[no]=U.s(c.Type);});
  var smart=x.smart&&x.smart.by||null,today=[base,rc.to,smart?x.smart.asOf:""].sort().pop(),billedFrom=isoDay(dayNo(today)-Math.round(o.billedM*30.4));
  var out=[],counts={checked:0,prepaid:0,postpaid:0,excluded:0};
  cons.forEach(function(c){
    var g=A.group(c,set,ghost,prob,null);if(!/^(prepaid|normal|tdc)/.test(g)){counts.excluded++;return;}
    counts.checked++;var pre=g==="prepaid";counts[pre?"prepaid":"postpaid"]++;
    var u=new Array(K),ty=new Array(K),solar=false,lp=0,seen="",i,k;
    for(k=0;k<K;k++){i=at[k].get(c.no);if(i===undefined){u[k]=null;ty[k]=-1;continue;}if(!seen)seen=months[k];var f=strips[k].f[i];ty[k]=strips[k].t[i];
      u[k]=(f&(F.UNKNOWN|F.DEFECT))?null:Math.round(strips[k].u[i]*10)/10;if(f&F.SOLAR)solar=true;if(strips[k].pd[i]>lp)lp=strips[k].pd[i];}
    /* last payment and how long ago, judged only up to the date the reports really cover */
    var src=pre?rc:py,upto=src.to||base,s=smart&&smart[c.no],lastPay=isoDay(lp);if(src.last[c.no]>lastPay&&src.last[c.no]<=upto)lastPay=src.last[c.no];
    if(pre&&s){if(s.rc>lastPay)lastPay=s.rc;if(x.smart.asOf>upto)upto=x.smart.asOf;}
    var ever=!!lastPay,idle=dayNo(upto)-dayNo(ever?lastPay:lastDay(U.addMonth(seen||L.month,-2)));
    var bal=pre?(s?s.bal:-L.neg[at[K-1].get(c.no)]):null;
    /* latest run of zero / low months; months with no reading are skipped, not counted */
    var z=0,lo=0,start=K,done=false;for(k=K-1;k>=0;k--){if(u[k]===null)continue;if(!done&&u[k]<=0){z++;start=k;}else done=true;}
    done=false;for(k=K-1;k>=0&&!done;k--){if(u[k]===null)continue;if(u[k]<=o.lowU)lo++;else done=true;}
    var known=u.filter(function(v){return v!==null;}).length,tdcPost=c.type==="TDC",now=u[K-1];
    /* what it used before the zero run (its best guide to what the house really uses) */
    var pv=[];for(k=start-1;k>=0&&pv.length<12;k--)if(u[k]!==null&&u[k]>0)pv.push(u[k]);var before=z&&pv.length>=2?Math.round(pv.reduce(function(a,b){return a+b;},0)/pv.length):null;
    /* sudden fall: last 3 known months against the same months a year ago, else against the 6 before them */
    var fall=null,r3=[],y3=[],b6=[];for(k=K-1;k>=0&&k>=K-3;k--)if(u[k]!==null){r3.push(u[k]);var q=months.indexOf(U.addMonth(months[k],-12));if(q>=0&&u[q]!==null)y3.push(u[q]);}
    var avg=function(a){return a.reduce(function(p,v){return p+v;},0)/a.length;};
    if(r3.length===3&&!solar&&!tdcPost){if(y3.length===3)fall={was:avg(y3),how:"same months last year"};
      else{for(k=K-4;k>=0&&b6.length<6;k--)if(u[k]!==null)b6.push(u[k]);if(b6.length===6)fall={was:avg(b6),how:"the 6 months before"};}
      if(fall){fall.now=avg(r3);fall.pct=fall.was?Math.round((1-fall.now/fall.was)*100):0;if(fall.was<o.dropMin||fall.pct<o.dropPct)fall=null;}}
    var state=pre?(s&&s.state?s.state:"")||"":c.type,off=pre&&(state==="TDC"||state==="PDC"),nonComm=!!(s&&s.ncd!==null&&s.ncd>7);
    var seasonal=!!SEASONAL[c.cat],life=!!LIFELINE[c.cat],sig={},why=[],P=0,add=function(k,p,t){sig[k]=1;P+=p;if(t)why.push(t);};
    var noRc=pre&&idle>=o.noRcD,noTxt=ever?"last recharge "+dmy(lastPay)+" ("+idle+" days)":"no recharge in the uploaded reports";
    var goneNow=noRc&&now!==null&&now<=0&&(off||(!state&&bal<0));
    if(goneNow){add("gone",30,"zero units, "+noTxt+", balance "+rs(bal)+(off?", meter "+state:""));}
    var tu=0;if(tdcPost)for(k=K-1;k>0&&k>=K-3;k--)if(TYPES[ty[k]]==="TDC"&&TYPES[ty[k-1]]==="TDC"&&u[k]>0)tu+=u[k];
    if(tu>0)add("tdcUnits",60,Math.round(tu)+" units recorded while TDC");
    if(!tdcPost&&!seasonal&&z>=o.zeroM){add("zero",20+(z>=6?5:0),"zero units for "+z+" month"+(z>1?"s":"")+(z===known?" (every month uploaded)":""));
      var from=U.addMonth(months[start],-1)+"-01";if(ever&&lastPay>=from){add("payZero",30,"but paid on "+dmy(lastPay));}}
    if(before!==null&&before>o.lowU&&(sig.zero||sig.gone)){P+=25;why.push("used about "+before+" units a month earlier");}
    if(fall){add("drop",z?0:35,z?"":"down "+fall.pct+"%: "+Math.round(fall.was)+" → "+Math.round(fall.now)+" units a month, against "+fall.how);}
    if(!tdcPost&&!solar&&!seasonal&&!life&&!sig.zero&&!sig.gone&&lo>=o.lowM&&known>=o.lowM)add("low",20,"at or below "+o.lowU+" units for "+lo+" months");
    if(tdcPost&&idle>=o.noRcD||off&&noRc)add("tdcNoPay",off&&sig.gone?0:10,sig.gone?"":pre?"TDC, "+noTxt:"TDC, "+(ever?"last payment "+dmy(lastPay)+" ("+idle+" days)":"no payment in the uploaded reports"));
    if(noRc)add("noRc",sig.gone?0:now>o.lowU?5:10,sig.gone||sig.tdcNoPay?"":noTxt+(now>o.lowU?", still using "+Math.round(now)+" units: auto-disconnection not working":""));
    if(pre&&bal<=-o.negMin)add("neg",bal<=-5000?10:5,sig.gone?"":"balance "+rs(bal));
    if(!Object.keys(sig).length)return;
    if(theft[c.no]){P+=15;why.push("theft bill on "+dmy(theft[c.no]));}
    if(cases[c.no]&&!theft[c.no]){P+=15;why.push("field register: "+cases[c.no]);}
    if((sig.zero||sig.low||sig.drop||sig.gone)&&!life&&!/^4[6-7]$/.test(c.cat)&&!seasonal){P+=10;why.push("non-domestic");}
    if(nonComm&&(sig.zero||sig.gone||sig.drop||sig.low)){P-=20;why.push("meter not communicating for "+s.ncd+" days, so units may be missing");}
    if(seasonal&&!sig.tdcUnits)P-=10;
    P=Math.max(0,Math.min(100,P));
    out.push({no:c.no,name:c.name,addr:c.addr,ph:c.ph,cat:c.cat,catName:c.catName,load:c.load,dtr:c.dtr,feeder:c.feeder,type:c.type,pre:pre,state:state||(goneNow?"probably off":pre?"":c.type),
      sig:sig,why:why.filter(Boolean),score:P,level:P>=60?"high":P>=35?"medium":"low",units:u,z:z,before:before,lastPay:lastPay,idle:idle,bal:bal,out:c.out,theft:theft[c.no]||"",billed:!!(theft[c.no]&&theft[c.no]>=billedFrom),nonComm:nonComm});});
  out.sort(function(a,b){return b.score-a.score||(b.before||0)-(a.before||0)||(a.bal||0)-(b.bal||0);});
  return {latest:L.month,months:months,missing:missing,opt:o,rechTo:rc.to,payBase:base,smartAsOf:smart?x.smart.asOf:"",counts:counts,list:out,
    can:{zero:K>=o.zeroM,low:K>=o.lowM,drop:K>=9,year:K>=13}};}
function dmy(d){return d?d.slice(8,10)+"."+d.slice(5,7)+"."+d.slice(0,4):"—";}
function rs(v){return (v<0?"−":"")+"₹"+Math.round(Math.abs(v)).toLocaleString("en-IN");}
/* filter: {sig, level, dtr, feeder, cat, q, hideBilled} */
function pick(list,f){f=f||{};var q=U.s(f.q).toLowerCase();return list.filter(function(r){return !(f.hideBilled&&r.billed)&&(!f.sig||r.sig[f.sig])&&(!f.level||r.level===f.level)&&(!f.dtr||r.dtr===f.dtr)&&(!f.feeder||r.feeder===f.feeder)&&(!f.cat||r.cat===f.cat)&&
    (!q||(r.no+" "+r.name+" "+r.addr+" "+r.ph).toLowerCase().indexOf(q)>=0);});}
/* DTRs with the most high and medium suspects: where one raid covers most */
function hotDtrs(list,cons){var n={},D={};cons.forEach(function(c){n[c.dtr]=(n[c.dtr]||0)+1;});
  list.forEach(function(r){if(r.level==="low")return;var d=D[r.dtr]||(D[r.dtr]={dtr:r.dtr||"—",feeder:r.feeder,high:0,medium:0,neg:0,consumers:n[r.dtr]||0});d[r.level]++;if(r.bal<0)d.neg-=r.bal;});
  return Object.keys(D).map(function(k){return D[k];}).sort(function(a,b){return b.high-a.high||b.medium-a.medium;});}

var API={DEF:DEF,SIGNALS:SIGNALS,strip:strip,detectSmart:detectSmart,parseSmart:parseSmart,analyse:analyse,pick:pick,hotDtrs:hotDtrs};
if(typeof module!=="undefined"&&module.exports)module.exports=API;else root.ApdclBypass=API;
})(typeof window!=="undefined"?window:this);
