/* Pranju OS · APDCL Studio engine (11 Dec 2026).
   Reads raw ARMS reports (as rows of cells, the way SheetJS gives them) and turns them into the SDE's figures.
   No screen code here, so it can be checked in Node: node tools/test-apdcl-rev.js

   Reports it recognises by their column headings:
     MRR consumer-wise (the monthly anchor), MRR commercial (category totals, used as a cross-check),
     energy audit workbook (EHD, injection month M is billed in month M+1), Billing Payment Status (postpaid dues now),
     Penalty (assessment) bills, All Collection, MIS daily collection, Smart negative balance list,
     Converted consumers, DTR complete list, Probable ghost list.

   The SDE's rules, carried over from the BESD Online Field Register:
     - Statement groups come from the MRR consumer type, in this order: consumer on a ghost DTR (GHDT) → "already shifted to GHDT";
       NORMAL/TDC on the probable-ghost list → "probable ghost"; SPREPD/PREPAID → prepaid; MRR PDC → final PDC;
       NORMAL / TDC (TDC even where billing status says PDC), each split smart postpaid / non-smart (meter type from billing status).
     - Revenue is monitored for Normal + TDC only; ghosts are shown separately and not monitored.
     - Actual dues = billing-status outstanding − energy-bill payments made after the last payment date that report already counts.
   How ARMS counts billed units (checked against the Nov 2026 commercial MRR to 0.4 kWh in 45 lakh):
     per consumer, the higher of Unit Consumed or (Unit Billed + Solar Unit Adjusted), plus Assessment Unit.
     Assessment Unit = detected − recorded consumption of an assessment bill, counted in the month it is paid.
   BE = (own billed units + IRCA MU billed, typed in) ÷ net injection of the energy audit billed in that month. */
(function(root){
"use strict";
var MONTHS=["january","february","march","april","may","june","july","august","september","october","november","december"];
var DEF_SETTINGS={esd:"Bilasipara",esdCode:"045",ghostDtrs:["GHDT"],dss:["GOPIGAON","RANIGANJ","KAZAIKATA"],
  /* MRR feeder number → words that identify it in the energy audit (feeder names as Billing Payment Status gives them) */
  feeders:{"1":{name:"Char",key:"CHAR"},"2":{name:"Bangalipara",key:"BANGALIPARA"},"3":{name:"Lakhiganj",key:"LAKHIGANJ"},
    "4":{name:"Gaurang Nagar",key:"GAURAN[GJ]"},"6":{name:"Town Upartary",key:"UPARTARY"},"10":{name:"Town RKM",key:"RAMKRISHNA|RAMKRISNA"},
    "13":{name:"Raniganj",key:"RANIGANJ"},"14":{name:"Baghmari",key:"BAGHMARI"},"15":{name:"Dhemdhema",key:"DHEMDHEMA"},"16":{name:"Futkibari",key:"FUTKIBARI"},
    "201":{name:"Hazipara",key:"HAZIPARA"},"202":{name:"Suapata",key:"SUAPATA"},"203":{name:"Nayer Alga",key:"NAYER\\s*ALGA"},"204":{name:"BLP",key:"BLP"},
    "9999999":{name:"Ghost feeder",key:""}}};

/* ---------------- cells ---------------- */
function s(v){if(v===null||v===undefined)return "";if(v instanceof Date)return iso(v);return String(v).trim();}
function n(v){if(typeof v==="number")return isFinite(v)?v:0;var t=s(v).replace(/,/g,"").replace(/[₹\s]/g,"");if(!t||t==="N/A"||t==="n/a"||t==="NA"||t==="-")return 0;
  var neg=/^\(.*\)$/.test(t);if(neg)t=t.slice(1,-1);var x=parseFloat(t);return isFinite(x)?(neg?-x:x):0;}
function r2(x){return Math.round(x*100)/100;}
function pad2(x){return ("0"+x).slice(-2);}
function iso(d){return d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate());}
/* any date ARMS writes → "YYYY-MM-DD" ("" if none) */
function day(v){if(v instanceof Date)return isNaN(v)?"":iso(v);
  if(typeof v==="number"&&v>20000&&v<80000){var d=new Date(Math.round((v-25569)*864e5));return d.getUTCFullYear()+"-"+pad2(d.getUTCMonth()+1)+"-"+pad2(d.getUTCDate());}
  var t=s(v),m;if(!t||/^n\/?a$/i.test(t))return "";
  if((m=t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)))return m[1]+"-"+pad2(m[2])+"-"+pad2(m[3]);
  if((m=t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/))){
    /* ARMS writes dd/mm/yyyy; a few exports use m/d/yyyy (e.g. 8/3/2025 beside 10/31/2026) — a first number above 12 can only be a day */
    var a=+m[1],b=+m[2];if(b>12&&a<=12){var x=a;a=b;b=x;}return m[3]+"-"+pad2(b)+"-"+pad2(a);}
  return "";}
function ym(d){return d?d.slice(0,7):"";}
function addMonth(m,k){var y=+m.slice(0,4),mo=+m.slice(5,7)-1+k;y+=Math.floor(mo/12);mo=((mo%12)+12)%12;return y+"-"+pad2(mo+1);}
function monthOf(name,year){var i=MONTHS.indexOf(s(name).toLowerCase());if(i<0)return "";var y=s(year).match(/\d{4}/);return y?y[0]+"-"+pad2(i+1):"";}
function monthLabel(m){if(!m)return "";var i=+m.slice(5,7)-1;return MONTHS[i].charAt(0).toUpperCase()+MONTHS[i].slice(1,3)+" "+m.slice(0,4);}
/* consumer numbers keep their leading zero even when Excel stored them as numbers */
function cno(v){var t=s(v).replace(/\.0+$/,"").toUpperCase();if(/^\d+$/.test(t)&&t.length<12)t=("000000000000"+t).slice(-12);return t;}
/* consumer numbers are digits, or digits with a letter block (045L00030972) */
function okNo(x){return /^\d{3}[0-9A-Z]{5,}$/i.test(x);}
function norm(h){return s(h).toLowerCase().replace(/\\_/g,"_").replace(/[^a-z0-9]+/g," ").trim();}

/* ---------------- header finding ---------------- */
/* Find the header row: the first of the top 15 rows holding every wanted heading. Returns {i, col:{name:index}} or null. */
function header(rows,want){for(var i=0;i<Math.min(rows.length,15);i++){var r=rows[i]||[],idx={};
    for(var j=0;j<r.length;j++){var h=norm(r[j]);if(!h)continue;if(!(h in idx))idx[h]=j;
      /* a title merged into the first heading ("All Collection - 1 Payment Date") */
      for(var w=0;w<want.length;w++){var k=norm(want[w]);if(!(k in idx)&&h.length>k.length&&h.slice(-k.length-1)===" "+k)idx[k]=j;}}
    if(want.every(function(w){return norm(w) in idx;}))return {i:i,col:idx};}
  return null;}
function getter(h){return function(row,name){var j=h.col[norm(name)];return j===undefined?"":row[j];};}
function body(rows,h){return rows.slice(h.i+1).filter(function(r){return r&&r.some(function(c){return s(c)!=="";});});}

var KINDS=[
  {kind:"irca",label:"IRCA MRR consumer-wise",want:["Consumer No","ESD Code","Feeder Name","Units Billed","Contracted Demand"]},
  {kind:"mrr",label:"MRR consumer-wise",want:["Consumer No","Consumer Type","Unit Consumed","Assessment Unit","Month","Year"]},
  {kind:"mrrCom",label:"MRR commercial",want:["Category Code","Category Name","Unit Billed","Total Cons","Month","Year"]},
  {kind:"bps",label:"Billing Payment Status",want:["Consumer No","Connection Status","Billing Status","Meter Type","Outstanding"]},
  {kind:"penalty",label:"Penalty (assessment) bills",want:["Consumer Number","Mal-Practice Type","Bill No","Detected Consumption"]},
  {kind:"coll",label:"All Collection",want:["Payment Date","Consumer No","Receipt No","Bill Type","Cashier Id"]},
  {kind:"mis",label:"MIS daily collection",want:["Date","Cash Amount","Collector Id"]},
  {kind:"recharge",label:"Smart prepaid recharges",want:["Payment Date","Consumer No","Receipt No","Collector ID"]},
  {kind:"negbal",label:"Smart negative balance list",want:["Consumer No","Current Balance","Last Recharge Date"]},
  {kind:"conv",label:"Converted consumers",want:["Consumer No","CONVERSION_DATE","OUTSTANDING_PRIN"]},
  {kind:"dtr",label:"DTR complete list",want:["DTR No","Feeder Name","Indexed Status","Consumer Count"]},
  {kind:"ghost",label:"Probable ghost list",want:["Consumer No","DTR No","Outstanding"]}];
/* sheets: [{name, rows}] ; fileName helps only where headings are shared (probable ghost list) */
function detect(sheets,fileName){
  if(isEhd(sheets))return {kind:"ehd",label:"Energy audit (EHD)"};
  for(var k=0;k<KINDS.length;k++){var K=KINDS[k];if(K.kind==="ghost"&&!/ghost/i.test(fileName||""))continue;
    for(var i=0;i<sheets.length;i++){var h=header(sheets[i].rows,K.want);if(h)return {kind:K.kind,label:K.label,sheet:i,h:h};}}
  return null;}

/* ---------------- MRR consumer-wise ---------------- */
function parseMrr(sheet,h){var g=getter(h),out=[],month="";
  body(sheet.rows,h).forEach(function(r){var no=cno(g(r,"Consumer No"));if(!okNo(no))return;
    var m=monthOf(g(r,"Month"),g(r,"Year"));if(m&&!month)month=m;
    var uc=n(g(r,"Unit Consumed")),ub=n(g(r,"Unit Billed")),sol=n(g(r,"Solar Unit Adjusted")),au=n(g(r,"Assessment Unit"));
    out.push({no:no,name:s(g(r,"Consumer Name")),addr:s(g(r,"Consumer Address")),ph:s(g(r,"Phone No")),
      cat:s(g(r,"Category Code")),catName:s(g(r,"Category Name")),load:n(g(r,"Connected Load")),type:s(g(r,"Consumer Type")).toUpperCase(),
      gov:s(g(r,"Government Type")),dtr:s(g(r,"DTR No")).toUpperCase(),feeder:s(g(r,"Feder No")||g(r,"Feeder No")).replace(/\.0+$/,""),
      meter:s(g(r,"Meter Status")).toUpperCase(),bill:s(g(r,"Bill Type")),pay:s(g(r,"Payment Mode")),
      uc:uc,ub:ub,sol:sol,au:au,units:Math.max(uc,ub+sol)+au,
      curDem:n(g(r,"Current Demand")),assDem:n(g(r,"Asses Current Demand")),totCur:n(g(r,"Total Current Demand")),
      arrDem:n(g(r,"Total Arrear Demand")),totDem:n(g(r,"Total Demand")),assPay:n(g(r,"Assessment Pay")),
      paid:n(g(r,"Total Payment")),grand:n(g(r,"Grand Total Collection")),govSub:n(g(r,"Government Subsidy")),tariff:n(g(r,"Tariff Adjustment")),
      govAdj:n(g(r,"Government Adjustment")),neg:n(g(r,"Negative Balance")),remConv:n(g(r,"Remaining Conversion Arrear")),
      out:n(g(r,"Outstanding")),freeze:n(g(r,"Freeze Amount")),payDate:day(g(r,"Payment Date"))});});
  return {month:month,consumers:out};}

function blank(){return {n:0,out:0,due:0,over10k:0,over50k:0};}
function addTo(b,o){b.n++;b.out+=o;if(o>0)b.due++;if(o>10000)b.over10k++;if(o>50000)b.over50k++;}
function round(o){Object.keys(o).forEach(function(k){if(typeof o[k]==="number")o[k]=r2(o[k]);else if(o[k]&&typeof o[k]==="object")round(o[k]);});return o;}
var GROUPS={normalN:"Normal · non-smart",normalS:"Normal · smart postpaid",tdcN:"TDC · non-smart",tdcS:"TDC · smart postpaid",
  ghdt:"Already shifted to GHDT",prob:"Probable ghost",prepaid:"Prepaid (smart)",pdc:"Final PDC",other:"Converted / non-existing"};
/* statement group of one consumer; meterType: {no:"SMART"|"NON_SMART"} from Billing Payment Status */
function group(c,set,ghostSet,probSet,meterType){
  if(ghostSet[c.dtr])return "ghdt";
  if((c.type==="NORMAL"||c.type==="TDC")&&probSet[c.no])return "prob";
  if(c.type==="SPREPD"||c.type==="PREPAID")return "prepaid";
  if(c.type==="PDC")return "pdc";
  var smart=String((meterType&&meterType[c.no])||"").toUpperCase()==="SMART";
  if(c.type==="NORMAL")return smart?"normalS":"normalN";
  if(c.type==="TDC")return smart?"tdcS":"tdcN";
  return "other";}
function sets(settings){var gs={},ps={};(settings.ghostDtrs||[]).forEach(function(d){gs[String(d).toUpperCase()]=1;});(settings.prob||[]).forEach(function(x){ps[cno(x)]=1;});return {ghost:gs,prob:ps};}

/* the month's figures from MRR consumer-wise; meterType optional (from billing status) */
function summariseMrr(mrr,settings,meterType){settings=settings||DEF_SETTINGS;var st=sets(settings);
  var S={month:mrr.month,consumers:mrr.consumers.length,groups:{},byType:{},byCat:{},feeders:{},
    units:{total:0,assess:0,solar:0,base:0},money:{curDem:0,assDem:0,totCur:0,arrDem:0,totDem:0,assPay:0,paid:0,grand:0,govSub:0,tariff:0,govAdj:0,neg:0,negN:0,remConv:0,freeze:0,out:0},
    assess:{n:0,units:0,amount:0,byType:{},zeroUnit:[]},notBilled:{},defective:{},smartKnown:!!(meterType&&Object.keys(meterType).length),
    statement:blank(),monitored:blank()};
  Object.keys(GROUPS).forEach(function(k){S.groups[k]=blank();});
  mrr.consumers.forEach(function(c){var g=group(c,settings,st.ghost,st.prob,meterType),o=c.out;addTo(S.groups[g],o);
    var t=S.byType[c.type]||(S.byType[c.type]={n:0,billed:0,units:0,assess:0,out:0,notBilled:0,defective:0,paid:0});
    t.n++;t.units+=c.units;t.assess+=c.au;t.out+=o;if(c.bill==="Billed")t.billed++;if(c.bill==="Not Billed")t.notBilled++;if(c.meter==="DEFECTIVE")t.defective++;if(/^paid/i.test(c.pay))t.paid++;
    var k=c.cat+"|"+c.catName,ca=S.byCat[k]||(S.byCat[k]={code:c.cat,name:c.catName,n:0,units:0,assess:0,out:0});ca.n++;ca.units+=c.units;ca.assess+=c.au;ca.out+=o;
    var f=S.feeders[c.feeder||"—"]||(S.feeders[c.feeder||"—"]={n:0,units:0,assess:0,monitored:blank(),ghost:blank(),prepaid:0});
    f.n++;f.units+=c.units;f.assess+=c.au;if(/^(normal|tdc)/.test(g))addTo(f.monitored,o);else if(g==="ghdt"||g==="prob")addTo(f.ghost,o);else if(g==="prepaid")f.prepaid++;
    S.units.total+=c.units;S.units.assess+=c.au;S.units.solar+=c.sol;S.units.base+=c.units-c.au;
    ["curDem","assDem","totCur","arrDem","totDem","assPay","paid","grand","govSub","tariff","govAdj","neg","remConv","freeze","out"].forEach(function(x){S.money[x]+=c[x];});
    if(c.neg)S.money.negN++;
    if(c.au||c.assDem){if(c.au){S.assess.n++;S.assess.units+=c.au;var at=S.assess.byType[c.type]||(S.assess.byType[c.type]={n:0,units:0,amount:0});at.n++;at.units+=c.au;at.amount+=c.assPay;}
      S.assess.amount+=c.assPay;if(!c.au&&c.assDem)S.assess.zeroUnit.push({no:c.no,type:c.type,amount:c.assDem});}
  });
  ["normalN","normalS","tdcN","tdcS"].forEach(function(k){merge(S.monitored,S.groups[k]);});
  ["normalN","normalS","tdcN","tdcS","ghdt","prob"].forEach(function(k){merge(S.statement,S.groups[k]);});
  return round(S);}
function merge(a,b){Object.keys(b).forEach(function(k){a[k]=(a[k]||0)+b[k];});}

/* ---------------- MRR commercial (category totals) ---------------- */
function parseCom(sheet,h){var g=getter(h),cats=[],month="",T={units:0,cons:0,regular:0,tdc:0,pdc:0,billed:0,notBilled:0,defective:0,curDem:0,arrDem:0,totDem:0,curColl:0,arrColl:0,govAdj:0,totColl:0,nonCash:0,govSub:0,tariff:0,grand:0,paidN:0,defaulters:0,arrRegTdc:0,arrPdc:0,freeze:0};
  body(sheet.rows,h).forEach(function(r){var name=s(g(r,"Category Name"));if(!name)return;var m=monthOf(g(r,"Month"),g(r,"Year"));if(m&&!month)month=m;
    var c={code:s(g(r,"Category Code")),name:name,units:n(g(r,"Unit Billed")),cons:n(g(r,"Total Cons")),regular:n(g(r,"Regular Cons")),tdc:n(g(r,"TDC")),pdc:n(g(r,"PDC")),
      billed:n(g(r,"Total Cons Billed")),notBilled:n(g(r,"Total Consumer Not Billed")),defective:n(g(r,"Total Defective Meter")),
      curDem:n(g(r,"Current Demand")),arrDem:n(g(r,"Arrear Demand")),totDem:n(g(r,"Total Demand")),curColl:n(g(r,"Current Demand Collection")),
      arrColl:n(g(r,"Arrear Collection")),govAdj:n(g(r,"Govt. Adjustment")),totColl:n(g(r,"Total Collection")),nonCash:n(g(r,"Non Cash Adjustment")),
      govSub:n(g(r,"Govt. Subsidy")),tariff:n(g(r,"Tariff Adjustment")),grand:n(g(r,"Grand Total Collection")),paidN:n(g(r,"No. Of Cons. Paid")),
      defaulters:n(g(r,"No. Of Defaulter")),arrRegTdc:n(g(r,"Arrear Reg TDC")),arrPdc:n(g(r,"Arrea PDC")||g(r,"Arrear PDC")),freeze:n(g(r,"Freeze Arrear"))};
    if(!c.cons&&!c.units&&!c.totDem&&!c.pdc)return;cats.push(c);Object.keys(T).forEach(function(k){T[k]+=c[k];});});
  return round({month:month,cats:cats,total:T});}
/* compare the commercial MRR with what the consumer-wise MRR adds up to */
function checkCom(com,sum){var diff=r2(com.total.units-sum.units.total),byCode={};
  Object.keys(sum.byCat).forEach(function(k){var c=sum.byCat[k];byCode[c.code]=(byCode[c.code]||0)+c.units;});
  /* commercial category numbers are 01, 02…; consumer-wise codes are 43, 46… — match by name instead */
  var byName={};Object.keys(sum.byCat).forEach(function(k){var c=sum.byCat[k];byName[norm(c.name).slice(0,20)]=(byName[norm(c.name).slice(0,20)]||0)+c.units;});
  var cats=com.cats.filter(function(c){return c.units||byName[norm(c.name).slice(0,20)];}).map(function(c){var mine=byName[norm(c.name).slice(0,20)]||0;return {name:c.name,com:c.units,mrr:r2(mine),diff:r2(c.units-mine)};});
  return {sameMonth:com.month===sum.month,units:{com:com.total.units,mrr:sum.units.total,diff:diff},ok:Math.abs(diff)<5,cats:cats,
    consumers:{com:com.total.cons,mrr:sum.consumers,pdc:com.total.pdc}};}

/* ---------------- energy audit (EHD) ---------------- */
function allText(sheets){return sheets.map(function(x){return x.name;}).join(" ");}
function isEhd(sheets){return sheets.some(function(x){return /SUB-DIVISION WISE BREAKUP/i.test(x.name);})||
  sheets.some(function(x){return (x.rows||[]).slice(0,6).some(function(r){return (r||[]).some(function(c){return /^For the Month of/i.test(s(c));});});})&&/BREAKUP|ENERGY AUDIT/i.test(allText(sheets));}
function lastNum(r,from){for(var j=r.length-1;j>from;j--){var c=r[j];if(typeof c==="number"&&isFinite(c))return c;var t=s(c);if(/^-?\d+(\.\d+)?$/.test(t))return +t;}return null;}
function parseEhd(sheets,settings){settings=settings||DEF_SETTINGS;var esd=new RegExp(settings.esd,"i"),inj="",net=null,feeders={},flags=[],dssSeen=[];
  sheets.forEach(function(sh){(sh.rows||[]).slice(0,8).forEach(function(r){(r||[]).forEach(function(c){var m=s(c).match(/For the Month of\s+([A-Za-z]+)\s*,?\s*(\d{4})/i);if(m&&!inj)inj=monthOf(m[1],m[2]);});});});
  var brk=sheets.filter(function(x){return /SUB-DIVISION WISE BREAKUP/i.test(x.name);})[0];
  if(brk)brk.rows.forEach(function(r){if(net===null&&(r||[]).some(function(c){return esd.test(s(c));})){var v=lastNum(r,0);if(v!==null)net=v;}});
  if(net===null)sheets.forEach(function(sh){sh.rows.forEach(function(r){var t=(r||[]).map(s).join(" ");if(net===null&&/net energy/i.test(t)&&esd.test(t)){var v=lastNum(r,0);if(v!==null)net=v;}});});
  var fk=settings.feeders||{},keys=Object.keys(fk).filter(function(k){return fk[k].key;});
  function scan(sh,mult,byEstimate){sh.rows.forEach(function(r){r=r||[];for(var j=0;j<r.length;j++){var t=s(r[j]);if(!/11\s*K\.?\s*V/i.test(t)||/33\s*K\.?\s*V|33\s*\/\s*11/i.test(t))continue;
      for(var q=0;q<keys.length;q++){var no=keys[q];if(feeders[no])continue;if(!new RegExp(fk[no].key,"i").test(t))continue;
        var v=lastNum(r,j);if(v===null)continue;var rest=r.slice(j+1).map(s).join(" "),est=byEstimate||/estimat/i.test(rest+" "+t),bad=/defect/i.test(rest);
        feeders[no]={kwh:r2(v*mult),sheet:sh.name,label:t,estimated:est,defective:bad};
        if(bad)flags.push(fk[no].name+" feeder meter marked defective ("+r2(v*mult/1000)+" MWh used)");
        if(est)flags.push(fk[no].name+" feeder energy is an estimate ("+Math.round(v*mult).toLocaleString("en-IN")+" kWh)");}}});}
  var dss=(settings.dss||[]).map(function(x){return String(x).toUpperCase();});
  sheets.forEach(function(sh){if(dss.indexOf(sh.name.trim().toUpperCase())<0)return;dssSeen.push(sh.name);scan(sh,1000);
    sh.rows.forEach(function(r){var t=(r||[]).map(s).join(" ");if(/station loss/i.test(t)){var v=lastNum(r,0);if(v!==null&&v<0)flags.push(sh.name+" DSS shows a negative station loss ("+r2(v)+" MWh): outgoing feeders exceed the incomer");}
      if(/^\s*\d*\s*ASEB|NA NA/.test(t)&&/\bNA\b/.test(t)&&/incomer|ASEB/i.test(t))flags.push(sh.name+" incomer reading is NA (energy not from a meter reading)");});});
  /* a feeder fed from another sub-division's DSS (BLP from Kokrajhar) is counted in the breakup sheet, in kWh */
  sheets.forEach(function(sh){if(/BREAKUP FORMULA/i.test(sh.name))scan(sh,1,true);});
  return {injMonth:inj,billedMonth:inj?addMonth(inj,1):"",net:net===null?null:r2(net),feeders:feeders,flags:flags,dss:dssSeen};}

/* ---------------- Billing Payment Status ---------------- */
function parseBps(sheet,h){var g=getter(h),out=[],cut="";
  body(sheet.rows,h).forEach(function(r){var no=cno(g(r,"Consumer No"));if(!okNo(no))return;var lp=day(g(r,"Last Payment Date"));if(lp>cut)cut=lp;
    out.push({no:no,name:s(g(r,"Consumer Name")),addr:s(g(r,"Consumer Address")),ph:s(g(r,"Mobile No")),cat:s(g(r,"Category")),load:n(g(r,"Connected Load")),
      meterNo:s(g(r,"Meter No")),meterStatus:s(g(r,"Meter Status")).toUpperCase(),meterType:s(g(r,"Meter Type")).replace(/\\_/g,"_").toUpperCase(),
      dtr:s(g(r,"Dtr No")).toUpperCase(),dtrName:s(g(r,"Dtr Name")),feeder:s(g(r,"Feeder No")).replace(/\.0+$/,""),feederName:s(g(r,"Feeder Name")),
      govt:s(g(r,"Govt Flag"))==="G",conn:s(g(r,"Connection Status")).toUpperCase(),billing:s(g(r,"Billing Status")),
      lastBill:day(g(r,"Last Bill Date")),lastPay:lp,lastPayAmt:n(g(r,"Last Payment Amount")),out:n(g(r,"Outstanding")),
      lat:n(g(r,"Latitude")),lng:n(g(r,"Longitude")),indexed:/^yes/i.test(s(g(r,"Indexed")))});});
  return {asOf:cut,consumers:out};}
/* energy-bill payments by consumer, from collection receipts: {no:[[date,amt]]} */
function energyPays(receipts){var by={};(receipts||[]).forEach(function(x){if(String(x.type).toUpperCase()!=="ENERGY BILL")return;(by[x.no]||(by[x.no]=[])).push([x.date,x.amt]);});return by;}
function paidSince(pays,cut,lastPay){if(!pays||!cut)return 0;var t=0;pays.forEach(function(p){if(p[0]>cut||(p[0]===cut&&(lastPay||"")<cut))t+=p[1];});return r2(t);}
/* today's dues by statement group, using the latest MRR consumer types (the SDE's rule) */
function summariseBps(bps,settings,mrrType,receipts){settings=settings||DEF_SETTINGS;var st=sets(settings),pays=energyPays(receipts),
  S={asOf:bps.asOf,consumers:bps.consumers.length,groups:{},mismatch:{normalBpsPdc:0,normalBpsTdc:0,tdcBpsRunning:0,tdcBpsPdc:0,notInMrr:0},
    paidSince:0,paidSinceN:0,meter:{smart:0,nonSmart:0,defective:0,inaccessible:0},govt:blank(),feeders:{},unindexed:0,noMobile:0,noGps:0,lastPayTo:""};
  Object.keys(GROUPS).forEach(function(k){S.groups[k]=blank();});
  bps.consumers.forEach(function(c){var t=mrrType&&mrrType[c.no];if(!t){S.mismatch.notInMrr++;t=c.conn==="RUNNING"?"NORMAL":c.conn;}
    var p=paidSince(pays[c.no],bps.asOf,c.lastPay),due=r2(c.out-p);if(p){S.paidSince+=p;S.paidSinceN++;}
    var g=group({no:c.no,type:t,dtr:c.dtr},settings,st.ghost,st.prob,(function(){var m={};m[c.no]=c.meterType;return m;})());addTo(S.groups[g],due);
    if(t==="NORMAL"&&c.conn==="PDC")S.mismatch.normalBpsPdc++;if(t==="NORMAL"&&c.conn==="TDC")S.mismatch.normalBpsTdc++;
    if(t==="TDC"&&c.conn==="RUNNING")S.mismatch.tdcBpsRunning++;if(t==="TDC"&&c.conn==="PDC")S.mismatch.tdcBpsPdc++;
    if(c.meterType==="SMART")S.meter.smart++;else S.meter.nonSmart++;if(c.meterStatus==="DEFECTIVE")S.meter.defective++;if(c.meterStatus==="INACCESSIBLE")S.meter.inaccessible++;
    if(/^(normal|tdc)/.test(g)){if(c.govt)addTo(S.govt,due);var f=S.feeders[c.feeder||"—"]||(S.feeders[c.feeder||"—"]={name:c.feederName,mon:blank()});addTo(f.mon,due);
      if(!c.indexed)S.unindexed++;if(!/\d{10}/.test(c.ph))S.noMobile++;if(!c.lat||!c.lng)S.noGps++;}});
  var mon=blank();["normalN","normalS","tdcN","tdcS"].forEach(function(k){merge(mon,S.groups[k]);});S.monitored=mon;
  var last="";Object.keys(pays).forEach(function(k){pays[k].forEach(function(p){if(p[0]>last)last=p[0];});});S.lastPayTo=last;
  return round(S);}

/* ---------------- Penalty (assessment) bills ---------------- */
function parsePenalty(sheet,h){var g=getter(h),out=[];
  body(sheet.rows,h).forEach(function(r){var bill=s(g(r,"Bill No")).replace(/\.0+$/,"");if(!bill)return;
    var type=s(g(r,"Mal-Practice Type")),fd=day(g(r,"Final Bill Date"));
    out.push({bill:bill,no:cno(g(r,"Consumer Number")),name:s(g(r,"Consumer Name")),addr:s(g(r,"Consumer Address")),cat:s(g(r,"Category")),
      load:n(g(r,"Connected Load")),detLoad:n(g(r,"Detected Load")),det:n(g(r,"Detected Consumption")),rec:n(g(r,"Recorded Consumption")),
      kind:/non\s*existing/i.test(type)?"nonExisting":"theft",type:type,days:n(g(r,"No Of Days")),
      date:day(g(r,"Provisional Bill Date")),pGross:n(g(r,"Provisional Bill Gross")),duty:n(g(r,"Electricity Duty")),
      demandCh:n(g(r,"Assessed Demand Charge")),energyCh:n(g(r,"Assessed Energy Charge")),compound:n(g(r,"Compound Amount")),
      pPaid:n(g(r,"Provisional Paid Amount")),fDate:fd,fGross:n(g(r,"Final Bill Gross")),fPaid:n(g(r,"Final Paid Amount")),
      adj:n(g(r,"Adjusted To Balance")),by:s(g(r,"Prepared By")).replace(/\.0+$/,"")});});
  return out;}
/* Prepaid consumers' assessment is "adjusted to balance": it is realised only as they recharge afterwards (the SDE's rule,
   as in the BESD register). Recharges are applied oldest first to that consumer's adjusted bills made on or before the recharge.
   Returns {billNo: amount recovered through recharges}. */
function rechargeRecovery(bills,recharges){var out={};rechargeLedger(bills,recharges).forEach(function(e){out[e.bill]=r2((out[e.bill]||0)+e.amt);});return out;}
/* the same recovery entry by entry: which recharge recovered how much of which bill, and what was then left of the adjusted amount */
function rechargeLedger(bills,recharges){var by={},used={},out=[];bills.forEach(function(b){if(b.adj>0)(by[b.no]||(by[b.no]=[])).push(b);});
  Object.keys(by).forEach(function(k){by[k].sort(function(a,b){return a.date<b.date?-1:a.date>b.date?1:0;});});
  (recharges||[]).slice().sort(function(a,b){return a.date<b.date?-1:a.date>b.date?1:0;}).forEach(function(r){var list=by[r.no];if(!list||!r.date)return;var amt=r.amt;
    for(var i=0;i<list.length&&amt>0;i++){var b=list[i];if(b.date>r.date)continue;var left=r2(b.adj-(used[b.bill]||0));if(left<=0)continue;var take=Math.min(left,amt);
      used[b.bill]=r2((used[b.bill]||0)+take);amt=r2(amt-take);
      out.push({bill:b.bill,no:b.no,name:b.name,billDate:b.date,adj:b.adj,date:r.date,receipt:r.receipt||"",recharge:r.amt,amt:r2(take),left:r2(b.adj-used[b.bill])});}});
  return out;}
function billFigures(b,rech){var gross=b.fDate?b.fGross:b.pGross,paid=b.fPaid+b.pPaid,rc=Math.min(b.adj,(rech&&rech[b.bill])||0),realised=r2(paid+rc),
    awaiting=r2(Math.max(0,b.adj-rc)),left=r2(Math.max(0,gross-paid-b.adj));
  return {gross:gross,paid:paid,adj:b.adj,rech:rc,realised:realised,awaiting:awaiting,left:left,units:r2(b.det-b.rec),
    state:left>0?(realised>0||b.adj>0?"part":"unpaid"):awaiting>0?"adjusted":"paid"};}
/* month by month (by provisional bill date). recharges optional: without them adjusted amounts stay "awaiting recharge". */
function penaltyMonths(bills,recharges){var rech=rechargeRecovery(bills,recharges),M={};
  bills.forEach(function(b){var m=ym(b.date)||"—",x=M[m]||(M[m]={month:m,bills:0,consumers:{},theft:0,nonExisting:0,gross:0,compound:0,paid:0,adj:0,rech:0,realised:0,awaiting:0,left:0,units:0,paidBills:0,partBills:0,unpaidBills:0,adjBills:0,byPreparer:{}});
    var f=billFigures(b,rech);x.bills++;x.consumers[b.no]=1;x[b.kind]++;x.gross+=f.gross;x.compound+=b.compound;x.paid+=f.paid;x.adj+=f.adj;x.rech+=f.rech;x.realised+=f.realised;x.awaiting+=f.awaiting;x.left+=f.left;x.units+=f.units;
    x[f.state==="paid"?"paidBills":f.state==="part"?"partBills":f.state==="adjusted"?"adjBills":"unpaidBills"]++;
    var p=x.byPreparer[b.by||"—"]||(x.byPreparer[b.by||"—"]={bills:0,gross:0,paid:0});p.bills++;p.gross+=f.gross;p.paid+=f.realised;});
  return Object.keys(M).sort().reverse().map(function(k){var x=M[k];x.consumers=Object.keys(x.consumers).length;x.realisedPct=x.gross?r2(x.realised/x.gross*100):0;return round(x);});}
/* cash basis: assessment money realised in each month, whatever month the bill was made in (the SDE's rule, 22 Dec 2026):
   assessment receipts in All Collection + recharges that recovered an adjusted bill, both in the month the money came.
   ownMonth/older/unknown split the receipts by bill month, rechOwn/rechOlder split the recharge recovery. */
function penaltyCash(bills,receipts,recharges){var byBill={},byCons={},M={};bills.forEach(function(b){byBill[b.bill]=b;(byCons[b.no]||(byCons[b.no]=[])).push(b);});
  Object.keys(byCons).forEach(function(k){byCons[k].sort(function(a,b){return a.date<b.date?-1:a.date>b.date?1:0;});});
  var get=function(m){return M[m]||(M[m]={month:m,receipts:0,amt:0,ownMonth:0,older:0,unknown:0,rechN:0,rech:0,rechOwn:0,rechOlder:0,cons:{}});};
  (receipts||[]).forEach(function(r){if(!/ASSESS|PENALTY/i.test(r.type))return;var m=ym(r.date);if(!m)return;var o=get(m);o.receipts++;o.amt+=r.amt;o.cons[r.no]=1;
    var b=byBill[r.bill]||(byCons[r.no]||[]).filter(function(x){return x.date<=r.date;}).pop();if(!b)o.unknown+=r.amt;else if(ym(b.date)<m)o.older+=r.amt;else o.ownMonth+=r.amt;});
  var seen={};rechargeLedger(bills,recharges).forEach(function(e){var m=ym(e.date),o=get(m),k=e.receipt?e.receipt+"|"+e.no:e.no+"|"+e.date+"|"+e.recharge;
    if(!seen[k]){seen[k]=1;o.rechN++;}o.rech+=e.amt;o.cons[e.no]=1;if(ym(e.billDate)<m)o.rechOlder+=e.amt;else o.rechOwn+=e.amt;});
  return Object.keys(M).sort().reverse().map(function(k){var o=M[k];o.consumers=Object.keys(o.cons).length;delete o.cons;o.total=o.amt+o.rech;return round(o);});}
/* which assessment units in the MRR come from which bill: units = detected − recorded on a bill of that consumer */
function matchAssessment(mrr,bills){var by={};bills.forEach(function(b){(by[b.no]||(by[b.no]=[])).push(b);});var out={matched:0,unmatched:[],noBill:[],units:0};
  mrr.consumers.forEach(function(c){if(!c.au)return;var list=by[c.no];if(!list){out.noBill.push({no:c.no,type:c.type,units:c.au,amount:c.assPay});return;}
    var ok=list.some(function(b){return Math.abs((b.det-b.rec)-c.au)<1||Math.abs(b.det-c.au)<1;});
    if(ok){out.matched++;out.units+=c.au;}else out.unmatched.push({no:c.no,type:c.type,units:c.au,bills:list.map(function(b){return b.bill+" ("+r2(b.det-b.rec)+" u)";}).join(", ")});});
  out.units=r2(out.units);return out;}

/* ---------------- collections ---------------- */
function parseColl(sheet,h){var g=getter(h),out=[];
  body(sheet.rows,h).forEach(function(r){var no=cno(g(r,"Consumer No")),rc=s(g(r,"Receipt No")).replace(/\.0+$/,"");if(!rc||!okNo(no))return;
    var a=n(g(r,"Amt. No. 1"))+n(g(r,"Amt. No. 2"));if(!a)a=n(g(r,"Bill Amount"));var cashier=s(g(r,"Cashier Id")).replace(/\.0+$/,"");
    out.push({key:rc+"|"+no,receipt:rc,no:no,bill:s(g(r,"Bill No")).replace(/\.0+$/,""),date:day(g(r,"Payment Date")),amt:r2(a),type:s(g(r,"Bill Type")).toUpperCase(),mode:s(g(r,"Payment Mode")).toLowerCase(),
      cashier:cashier,online:/^online$/i.test(cashier)||/BBPS|BILLDESK|EASYPAY/i.test(s(g(r,"Ref. No. 1"))),ref:s(g(r,"Ref. No. 1"))});});
  return out;}
function collMonths(receipts){var M={};receipts.forEach(function(x){var m=ym(x.date)||"—",o=M[m]||(M[m]={month:m,n:0,amt:0,byType:{},byMode:{},online:0,onlineN:0,counter:0,counterN:0,byCashier:{},byDay:{},from:"",to:""});
    o.n++;o.amt+=x.amt;add2(o.byType,x.type||"—",x.amt);add2(o.byMode,x.mode||"—",x.amt);if(x.online){o.online+=x.amt;o.onlineN++;}else{o.counter+=x.amt;o.counterN++;add2(o.byCashier,x.cashier||"—",x.amt);}
    add2(o.byDay,x.date,x.amt);if(!o.from||x.date<o.from)o.from=x.date;if(x.date>o.to)o.to=x.date;});
  return Object.keys(M).sort().reverse().map(function(k){return round(M[k]);});}
function add2(o,k,a){var x=o[k]||(o[k]={n:0,amt:0});x.n++;x.amt+=a;}
function parseMis(sheet,h){var g=getter(h),out=[];
  body(sheet.rows,h).forEach(function(r){var d=day(g(r,"Date"));if(!d)return;var c=s(g(r,"Collector Id")).replace(/\.0+$/,"");
    var cash=n(g(r,"Cash Amount")),chq=n(g(r,"Cheque Amount")),rtgs=n(g(r,"RTGS")),gov=n(g(r,"Govt Adjustment")),board=n(g(r,"Board Adjustment")),tower=n(g(r,"Tower Adjustment"));
    out.push({key:d+"|"+c,date:d,collector:c,cash:cash,chq:chq,rtgs:rtgs,gov:gov,board:board,tower:tower,total:r2(cash+chq+rtgs+gov+board+tower)});});
  return out;}

/* smart prepaid recharge report (ARMS) / the register's Recharges tab */
function parseRecharge(sheet,h){var g=getter(h),out=[];
  body(sheet.rows,h).forEach(function(r){var no=cno(g(r,"Consumer No")),rc=s(g(r,"Receipt No")).replace(/\.0+$/,"");if(!rc||!okNo(no))return;
    var a=n(g(r,"Paid Amount"));if(!a)a=n(g(r,"Amount"));var col=s(g(r,"Collector ID")).replace(/\.0+$/,"");
    out.push({key:rc+"|"+no,receipt:rc,no:no,date:day(g(r,"Payment Date")),amt:r2(a),mode:s(g(r,"Payment Mode")).toLowerCase(),collector:col,online:/^online/i.test(col),ref:s(g(r,"Reference")||g(r,"Cheque Reference No"))});});
  return out;}
function rechargeMonths(list){var M={};list.forEach(function(x){var m=ym(x.date)||"—",o=M[m]||(M[m]={month:m,n:0,amt:0,cons:{},online:0,onlineN:0,counter:0,counterN:0,byCollector:{},from:"",to:""});
    o.n++;o.amt+=x.amt;o.cons[x.no]=1;if(x.online){o.online+=x.amt;o.onlineN++;}else{o.counter+=x.amt;o.counterN++;add2(o.byCollector,x.collector||"—",x.amt);}
    if(!o.from||x.date<o.from)o.from=x.date;if(x.date>o.to)o.to=x.date;});
  return Object.keys(M).sort().reverse().map(function(k){var o=M[k];o.consumers=Object.keys(o.cons).length;delete o.cons;return round(o);});}

/* BESD Online Field Register (Nov–Dec 2026, now stopped): revenue activities, cases and Pole to Pole survey, kept as an archive */
function rowsAsObjects(rows){var h=(rows[0]||[]).map(s);return rows.slice(1).filter(function(r){return r&&r.some(function(c){return s(c)!=="";});}).map(function(r){var o={};h.forEach(function(k,i){o[k]=r[i]===undefined?"":r[i];});return o;});}
function summariseField(revenue,cases,survey){var F={revenue:{n:0,amount:0,byMonth:{},byActivity:{},byStaff:{},unauth:0,from:"",to:""},cases:{n:0,byType:{},byStatus:{},billed:0,billAmt:0},
    survey:{n:0,consumers:0,found:0,notFound:0,unauth:0,irregular:0,byResult:{},byStaff:{},dtrs:0,otherDtr:0,from:"",to:""}};
  (revenue||[]).forEach(function(o){var d=day(o.Timestamp),m=ym(d),act=s(o.Activity)||"—",who=s(o.ByName)||s(o.ByID)||"—",amt=n(o.Amount),R=F.revenue;R.n++;R.amount+=amt;
    if(!R.from||d<R.from)R.from=d;if(d>R.to)R.to=d;if(/^y/i.test(s(o.Unauth)))R.unauth++;
    var bm=R.byMonth[m]||(R.byMonth[m]={n:0,amount:0});bm.n++;bm.amount+=amt;var ba=R.byActivity[act]||(R.byActivity[act]={n:0,amount:0,outcomes:{}});ba.n++;ba.amount+=amt;var oc=s(o.Outcome)||"—";ba.outcomes[oc]=(ba.outcomes[oc]||0)+1;
    var bs=R.byStaff[who]||(R.byStaff[who]={n:0,amount:0});bs.n++;bs.amount+=amt;});
  (cases||[]).forEach(function(o){var C=F.cases,t=s(o.Type)||"—",st=s(o.Status)||"Detected";C.n++;C.byType[t]=(C.byType[t]||0)+1;C.byStatus[st]=(C.byStatus[st]||0)+1;if(s(o.BillNo)){C.billed++;C.billAmt+=n(o.BillAmount);}});
  var seen={},dtrs={},latest={};(survey||[]).forEach(function(o){var k=s(o.ConsumerNo)||s(o.ID);if(!latest[k]||s(o.Timestamp)>s(latest[k].Timestamp))latest[k]=o;});
  Object.keys(latest).forEach(function(k){var o=latest[k],S=F.survey,res=s(o.ConnFound)||"—",d=day(o.Timestamp),who=s(o.ByName)||"—";S.consumers++;S.byResult[res]=(S.byResult[res]||0)+1;if(/not found|vacant|demolish/i.test(res))S.notFound++;else S.found++;if(/^y/i.test(s(o.Unauth)))S.unauth++;
    if(s(o.Irregularity)&&!/^(none|no|ok)$/i.test(s(o.Irregularity)))S.irregular++;var dt=s(o.ActualDTR)||s(o.SystemDTR);if(dt)dtrs[dt]=1;
    if(s(o.ActualDTR)&&s(o.SystemDTR)&&s(o.ActualDTR)!==s(o.SystemDTR))S.otherDtr++;S.byStaff[who]=(S.byStaff[who]||0)+1;if(!S.from||d<S.from)S.from=d;if(d>S.to)S.to=d;});
  F.survey.n=(survey||[]).length;F.survey.dtrs=Object.keys(dtrs).length;
  F.cases.billAmt=r2(F.cases.billAmt);return round(F);}

/* ---------------- prepaid: negative balance, converted ---------------- */
function parseNegbal(sheet,h){var g=getter(h),out=[],asOf="";
  body(sheet.rows,h).forEach(function(r){var no=cno(g(r,"Consumer No"));if(!okNo(no))return;var lr=day(g(r,"Last Reading Date"));if(lr>asOf)asOf=lr;
    out.push({no:no,name:s(g(r,"Consumer Name")),addr:s(g(r,"Consumer Address")),cat:s(g(r,"Category Code")),ph:s(g(r,"Mobile No")),dept:s(g(r,"Department Name")),
      bal:n(g(r,"Current Balance")),lastRc:day(g(r,"Last Recharge Date")),lastRcAmt:n(g(r,"Last Recharge Amount")),lastRead:lr});});
  return {asOf:asOf,consumers:out};}
function dayDiff(a,b){return Math.round((Date.parse(b)-Date.parse(a))/864e5);}
function summariseNegbal(nb,settings){var S={asOf:nb.asOf,n:0,amt:0,byCat:{},age:{"0–30 days":blank(),"31–90 days":blank(),"91–365 days":blank(),"over a year":blank(),"never recharged":blank()},govt:blank(),
  over10k:0,over50k:0,staleReading:0};
  nb.consumers.forEach(function(c){if(c.bal>=0)return;var a=-c.bal;S.n++;S.amt+=a;add2(S.byCat,c.cat||"—",a);if(a>10000)S.over10k++;if(a>50000)S.over50k++;
    var k="never recharged";if(c.lastRc){var d=dayDiff(c.lastRc,nb.asOf||c.lastRc);k=d<=30?"0–30 days":d<=90?"31–90 days":d<=365?"91–365 days":"over a year";}addTo(S.age[k],a);
    if(c.dept)addTo(S.govt,a);if(c.lastRead&&nb.asOf&&dayDiff(c.lastRead,nb.asOf)>30)S.staleReading++;});
  return round(S);}
function parseConv(sheet,h){var g=getter(h),out=[];
  body(sheet.rows,h).forEach(function(r){var no=cno(g(r,"Consumer No"));if(!okNo(no))return;
    out.push({no:no,name:s(g(r,"Consumer Name")),cat:s(g(r,"CATEGORY_CODE")),dtr:s(g(r,"DTR_NO")),date:day(g(r,"CONVERSION_DATE")),
      prin:n(g(r,"OUTSTANDING_PRIN")),surc:n(g(r,"OUTSTANDING_SURC")),freeze:n(g(r,"FREEZE_AMT")),rem:n(g(r,"REM_AMT")),instLeft:n(g(r,"INST_NO_OS")),inst:n(g(r,"INST_AMT_OS"))});});
  return out;}
function summariseConv(list){var S={n:list.length,prin:0,surc:0,freeze:0,rem:0,withArrear:0,byMonth:{}};
  list.forEach(function(c){S.prin+=c.prin;S.surc+=c.surc;S.freeze+=c.freeze;S.rem+=c.rem;if(c.rem>0)S.withArrear++;add2(S.byMonth,ym(c.date)||"—",c.prin+c.surc);});return round(S);}

/* ---------------- DTRs, probable ghosts ---------------- */
function parseDtr(sheet,h){var g=getter(h),out=[];
  body(sheet.rows,h).forEach(function(r){var no=s(g(r,"DTR No")).toUpperCase();if(!no)return;
    out.push({no:no,name:s(g(r,"DTR Name")),feederName:s(g(r,"Feeder Name")),kva:n(g(r,"Capacity")),metering:s(g(r,"Metering Side")),
      meterNo:s(g(r,"DTR Meter Number")),dedicated:/^yes/i.test(s(g(r,"Dedicated DTR"))),urban:/^yes/i.test(s(g(r,"Urban DTR"))),
      indexed:/^yes/i.test(s(g(r,"Indexed Status"))),consumers:n(g(r,"Consumer Count")),load:n(s(g(r,"Present Load")).replace(/kw/i,""))});});
  return out;}
function summariseDtr(list){var S={n:list.length,indexed:0,metered:0,kva:0,consumers:0,feeders:{}};
  list.forEach(function(d){var f=S.feeders[d.feederName||"—"]||(S.feeders[d.feederName||"—"]={n:0,indexed:0,metered:0,kva:0,consumers:0});
    [S,f].forEach(function(x){x.n=x===S?x.n:x.n+1;if(d.indexed)x.indexed++;if(/LT|HT/i.test(d.metering))x.metered++;x.kva+=d.kva;x.consumers+=d.consumers;});});
  return round(S);}
function parseGhost(sheet,h){var g=getter(h);return body(sheet.rows,h).map(function(r){return cno(g(r,"Consumer No"));}).filter(function(x){return okNo(x);});}

/* ---------------- IRCA MRR (HT and bulk consumers billed by the IRCA) ----------------
   One IRCA (e.g. Kokrajhar) covers several sub-divisions: keep the rows whose ESD Code is ours.
   Units = "Units Billed" (assessment units, if any, are inside it and also shown apart).
   Feeders are matched by name: the IRCA numbers its feeders its own way (Town Upartary is 1 there, 6 in our MRR). */
function feederNoByName(name,settings){var fk=(settings||DEF_SETTINGS).feeders||{},t=s(name);if(!t)return "";
  for(var no in fk){if(fk[no].key&&new RegExp(fk[no].key,"i").test(t))return no;}return "";}
function parseIrca(sheet,h,settings,fileName){settings=settings||DEF_SETTINGS;var g=getter(h),code=String(settings.esdCode||"045"),out=[],months={},all=0;
  body(sheet.rows,h).forEach(function(r){var no=cno(g(r,"Consumer No"));if(!okNo(no))return;all++;
    var esd=s(g(r,"ESD Code")).replace(/\.0+$/,"");if(esd&&/^\d+$/.test(esd))esd=("000"+esd).slice(-3);if(esd!==code)return;
    var bd=day(g(r,"Bill Date"));if(bd&&s(g(r,"Bill Type"))==="Billed")months[ym(bd)]=(months[ym(bd)]||0)+1;
    out.push({no:no,name:s(g(r,"Consumer Name")),cat:s(g(r,"Category Name")),type:s(g(r,"Consumer Type")).toUpperCase(),bill:s(g(r,"Bill Type")),
      feederName:s(g(r,"Feeder Name")),feeder:feederNoByName(g(r,"Feeder Name"),settings),cd:n(g(r,"Contracted Demand")),md:n(g(r,"MD")),
      units:n(g(r,"Units Billed")),assess:n(g(r,"Assess Unit")),consumed:n(g(r,"Units Consumed")),
      totCur:n(g(r,"Total Current Demand")),arrDem:n(g(r,"Total Arrear Demand")),grand:n(g(r,"Grand Total Collection")),out:n(g(r,"Outstanding"))});});
  /* the month: from the file name (…_NOVEMBER_2026_…), else the month most bills are dated in */
  var m="",fm=s(fileName).match(new RegExp("("+MONTHS.join("|")+")[^a-z0-9]?(\\d{4})","i"));if(fm)m=monthOf(fm[1],fm[2]);
  if(!m)m=Object.keys(months).sort(function(a,b){return months[b]-months[a];})[0]||"";
  return {month:m,consumers:out,allRows:all};}
function summariseIrca(ir){var S={month:ir.month,n:ir.consumers.length,billed:0,units:0,assess:0,totCur:0,arrDem:0,grand:0,out:0,byType:{},byCat:{},feeders:{},unmatched:{},top:[]};
  ir.consumers.forEach(function(c){S.units+=c.units;S.assess+=c.assess;S.totCur+=c.totCur;S.arrDem+=c.arrDem;S.grand+=c.grand;S.out+=c.out;if(c.bill==="Billed")S.billed++;
    var t=S.byType[c.type]||(S.byType[c.type]={n:0,units:0,out:0});t.n++;t.units+=c.units;t.out+=c.out;
    var k=S.byCat[c.cat]||(S.byCat[c.cat]={n:0,units:0,totCur:0});k.n++;k.units+=c.units;k.totCur+=c.totCur;
    if(c.feeder){var f=S.feeders[c.feeder]||(S.feeders[c.feeder]={n:0,units:0});f.n++;f.units+=c.units;}else if(c.units){var u=S.unmatched[c.feederName||"—"]||(S.unmatched[c.feederName||"—"]={n:0,units:0});u.n++;u.units+=c.units;}});
  S.top=ir.consumers.slice().sort(function(a,b){return b.units-a.units;}).slice(0,10).map(function(c){return {no:c.no,name:c.name,cat:c.cat,units:c.units,out:c.out};});
  return round(S);}

/* ---------------- BE ---------------- */
/* sum: MRR summary of billed month M; ehd: audit billed in M; irca: MU typed in; com: optional commercial MRR */
function be(sum,ehd,ircaMU,feederNames,ircaFile){var own=sum.units.total,ass=sum.units.assess,fromFile=!!(ircaFile&&ircaFile.month===sum.month),irca=fromFile?ircaFile.units:(+ircaMU||0)*1e6,inj=ehd&&ehd.net;
  if(fromFile)ass+=ircaFile.assess||0;
  var o={month:sum.month,injMonth:ehd?ehd.injMonth:"",injection:inj||null,own:own,assess:ass,irca:irca,ircaKnown:fromFile||(ircaMU!==undefined&&ircaMU!==null&&ircaMU!==""),ircaFromFile:fromFile,ircaTyped:ircaMU===undefined||ircaMU===null||ircaMU===""?null:+ircaMU,total:r2(own+irca)};
  o.own=own;o.assess=ass;
  if(inj){o.be=r2(o.total/inj*100);o.beNoAssess=r2((o.total-ass)/inj*100);o.assessPts=r2(ass/inj*100);o.ircaPts=r2(irca/inj*100);o.ownBe=r2(own/inj*100);o.loss=r2(inj-o.total);}
  o.feeders=[];if(ehd)Object.keys(sum.feeders).forEach(function(no){var f=sum.feeders[no],e=ehd.feeders[no];
    var ir=fromFile&&ircaFile.feeders[no]?ircaFile.feeders[no].units:0,u=f.units+ir;
    o.feeders.push({no:no,name:(feederNames&&feederNames[no]&&feederNames[no].name)||no,units:r2(u),own:f.units,irca:ir,assess:f.assess,consumers:f.n,input:e?e.kwh:null,
      be:e&&e.kwh?r2(u/e.kwh*100):null,beNoAssess:e&&e.kwh?r2((u-f.assess)/e.kwh*100):null,estimated:e?e.estimated:false,defective:e?e.defective:false});});
  o.feeders.sort(function(a,b){return (a.be===null)-(b.be===null)||(a.be||0)-(b.be||0);});
  return o;}

var API={DEF_SETTINGS:DEF_SETTINGS,GROUPS:GROUPS,KINDS:KINDS,detect:detect,header:header,
  parseMrr:parseMrr,summariseMrr:summariseMrr,parseCom:parseCom,checkCom:checkCom,parseEhd:parseEhd,
  parseBps:parseBps,summariseBps:summariseBps,parsePenalty:parsePenalty,penaltyMonths:penaltyMonths,penaltyCash:penaltyCash,rechargeRecovery:rechargeRecovery,rechargeLedger:rechargeLedger,billFigures:billFigures,parseRecharge:parseRecharge,rechargeMonths:rechargeMonths,rowsAsObjects:rowsAsObjects,summariseField:summariseField,matchAssessment:matchAssessment,
  parseColl:parseColl,collMonths:collMonths,parseMis:parseMis,parseNegbal:parseNegbal,summariseNegbal:summariseNegbal,parseConv:parseConv,summariseConv:summariseConv,
  parseDtr:parseDtr,parseIrca:parseIrca,summariseIrca:summariseIrca,feederNoByName:feederNoByName,summariseDtr:summariseDtr,parseGhost:parseGhost,be:be,group:group,
  util:{n:n,s:s,day:day,cno:cno,addMonth:addMonth,monthLabel:monthLabel,monthOf:monthOf,r2:r2}};
if(typeof module!=="undefined"&&module.exports)module.exports=API;else root.ApdclRev=API;
})(typeof window!=="undefined"?window:this);
