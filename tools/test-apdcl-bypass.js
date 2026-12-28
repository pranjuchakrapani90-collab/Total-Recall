/* Checks apdcl-bypass.js on made-up consumers.  Run: node tools/test-apdcl-bypass.js */
const A=require('../apdcl-rev.js'),B=require('../apdcl-bypass.js');let bad=0;
const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++;};
const months=[];for(let m='2024-12';m<='2026-11';m=A.util.addMonth(m,1))months.push(m);
/* f(k): units k months before the latest (0 = latest); pay(k): paid that month? */
const P=(no,o)=>Object.assign({no:'0450000000'+no,type:'SPREPD',cat:'46',u:()=>80,pay:()=>true,neg:()=>0,bill:'Billed',meter:'NORMAL',dtr:'100',sol:0},o);
const people=[
  P('01',{}),                                                         // ordinary
  P('02',{u:k=>k<5?0:120,pay:k=>k>=5,neg:k=>k<5?900:0}),              // balance over, zero, never recharged again
  P('03',{u:k=>k<4?0:90}),                                            // zero units but keeps recharging
  P('04',{u:()=>8}),                                                  // low for 24 months
  P('05',{u:()=>8,cat:'43'}),                                         // Jeevan Dhara: low is normal
  P('06',{u:k=>k<3?20:100}),                                          // fell 80%
  P('07',{u:k=>[0,1,2,12,13,14].includes(k)?25:140}),                 // winter user: same as last year, not a fall
  P('08',{type:'NORMAL',bill:'Not Billed',u:()=>0,pay:()=>false}),    // not billed: unknown, not zero
  P('09',{type:'TDC',u:k=>k===1?35:0,pay:()=>false}),                 // units after TDC
  P('10',{type:'TDC',u:()=>0,bill:'Not Billed',pay:()=>false}),       // TDC, never paid
  P('11',{pay:k=>k>6,neg:()=>2500}),                                  // using on negative, no recharge
  P('12',{dtr:'GHDT',u:()=>0,pay:()=>false}),                         // ghost: out
  P('13',{u:k=>k<5?0:120,pay:k=>k>=5,neg:k=>k<5?900:0}),              // like 02 but recharged in Dec per the recharge report
  P('14',{u:()=>0,cat:'51',pay:()=>true}),                            // agriculture idle
  P('15',{type:'NORMAL',meter:'DEFECTIVE',u:()=>0}),                  // defective meter: unknown
  P('16',{u:k=>k<3?20:100,sol:10}),                                   // solar: no fall
  P('17',{u:k=>k<5?0:120,pay:k=>k>=5,neg:k=>k<5?900:0})];             // like 02, already billed for theft
const rows=(m,k)=>people.map(p=>({no:p.no,name:'C'+p.no.slice(-2),addr:'',ph:'',cat:p.cat,catName:'',load:1,type:p.type,dtr:p.dtr,feeder:'2',meter:p.meter,bill:p.bill,uc:p.u(k),sol:p.sol,neg:p.neg(k),out:0,payDate:p.pay(k)?A.util.addMonth(m,-1)+'-10':''}));
const all=months.map((m,i)=>B.strip(m,rows(m,months.length-1-i))),cons=rows('2026-11',0);
const rech=[{no:'x',date:'2026-11-01'},{no:'x',date:'2026-11-30'},{no:'x',date:'2026-12-01'},{no:'045000000013',date:'2026-12-20'},{no:'x',date:'2026-12-27'}];
const run=(o,s)=>B.analyse(s||all,cons,Object.assign({recharges:rech,bills:[{kind:'theft',no:'045000000017',date:'2026-12-05'}]},o));
const R=run(),g=n=>R.list.find(r=>r.no==='0450000000'+n),has=(n,s)=>!!(g(n)&&g(n).sig[s]);
ok(R.months.length===24&&!R.missing.length&&R.latest==='2026-11'&&R.rechTo==='2026-12-27','24 months, recharges counted to 27 Dec');
ok(!g('01'),'ordinary consumer is not listed');
ok(has('02','gone')&&has('02','zero')&&g('02').level==='high'&&g('02').before===120,'balance over + zero + no recharge = high, used 120 before: '+g('02').score);
ok(has('03','payZero')&&g('03').level==='high','zero units but paying = high: '+g('03').score);
ok(has('04','low')&&!has('04','zero')&&!g('05'),'low units since long; Jeevan Dhara is not flagged for low units');
ok(has('06','drop')&&g('06').level==='medium','sudden fall = medium: '+g('06').score);
ok(!g('07'),'a seasonal low that repeats last year is not a fall');
ok(!has('08','zero')&&!has('15','zero'),'not billed and defective meter are not zero units');
ok(has('09','tdcUnits')&&g('09').level==='high','TDC with units = high');
ok(has('10','tdcNoPay')&&!has('10','zero')&&g('10').level==='low','old TDC without payment is listed low');
ok(has('11','noRc')&&has('11','neg')&&!has('11','gone')&&g('11').level==='low','using on negative is a disconnection failure, low as a bypass');
ok(!g('12')&&R.counts.excluded===1,'ghost DTR left out');
ok(!has('13','gone')&&has('13','payZero'),'a recharge after the MRR counts');
ok(!g('14')&&!has('16','drop'),'idle agriculture and solar are not flagged');
ok(g('17').billed&&!B.pick(R.list,{hideBilled:true}).some(r=>r.no.endsWith('17')),'theft bill in the last 6 months can be hidden');
/* fewer months, gaps */
const R1=run({},all.slice(-1));ok(R1.list.some(r=>r.no.endsWith('02')&&r.sig.gone===undefined)&&!R1.can.zero,'one MRR: too short to claim 90 days without recharge from Oct 1? '+JSON.stringify(R1.list.find(r=>r.no.endsWith('02')).idle));
const R2=run({},all.filter(s=>s.month!=='2026-06'));ok(R2.missing.join()==='2026-06','missing month is reported');
const R3=B.analyse(all,cons,{recharges:[{no:'x',date:'2026-12-01'},{no:'x',date:'2026-12-27'}]});ok(R3.rechTo===''&&R3.payBase==='2026-10-31','recharge report with a gap is not used to stretch the no-recharge days');
/* ARMS Prepaid Consumers list */
const sh={name:'Prepaid Consumers - 1',rows:[['Sl. No','Consumer No','Disconnection State','Converted Date','Last Communicated Date','Last Recharge Date','Last Recharge Amount','Remaining Amount','Non-Communicated Days'],
  [1,'045000000002','TDC','2024-05-06','2026-12-27','2026-05-20',300,-950,1],[2,'045000000003','RUNNING','2024-05-06','2026-09-01','#VALUE!',0,40,118]]};
const d=B.detectSmart([sh]),S=B.parseSmart(sh,d.h);ok(S.n===2&&S.states.TDC===1&&S.asOf==='2026-12-27'&&S.by['045000000003'].rc==='','prepaid list read');
const R4=run({smart:S}),h=n=>R4.list.find(r=>r.no==='0450000000'+n);ok(h('02').sig.tdcNoPay&&h('02').sig.gone&&h('02').state==='TDC'&&h('02').bal===-950,'TDC but no recharge, from the real connection state');
ok(h('03').nonComm&&h('03').score===g('03').score-20,'non-communicating meter lowers the score');
ok(B.hotDtrs(R.list,cons)[0].dtr==='100','DTR ranking');
/* size and speed: 63,000 consumers × 24 */
const N=63000,big=months.map(m=>B.strip(m,Array.from({length:N},(_,i)=>({no:String(45000000000+i).padStart(12,'0'),type:'SPREPD',uc:i%9?60:0,neg:i%3?0:200,payDate:i%4?A.util.addMonth(m,-1)+'-10':'',bill:'Billed',meter:'NORMAL',sol:0}))));
const bc=big[23].no.map((no,i)=>({no,name:'',addr:'',ph:'',cat:'46',type:'SPREPD',dtr:'1',feeder:'2',uc:0,out:0}));const t=Date.now();const RB=B.analyse(big,bc,{});ok(Date.now()-t<15000,'63,000 × 24 analysed in '+(Date.now()-t)+' ms, '+RB.list.length+' listed');
console.log(bad?bad+' FAILED':'all passed');process.exit(bad?1:0);
