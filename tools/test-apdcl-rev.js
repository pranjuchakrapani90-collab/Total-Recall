/* Checks apdcl-rev.js (APDCL Studio engine) on small made-up ARMS reports.
   Run:  node tools/test-apdcl-rev.js      prints "ok" lines; exits 1 if a rule broke.
   The figures are invented; the rules are the SDE's (see the top of apdcl-rev.js). */
const A=require('../apdcl-rev.js');let bad=0;
const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++};
const near=(a,b,t)=>Math.abs(a-b)<=(t||0.01);

/* ---- MRR consumer-wise ---- */
const H=['Sl. No','Consumer No','Consumer Name','Consumer Address','Phone No','Category Code','Category Name','Connected Load','Consumer Type','DTR No','Feder No','Meter Status','Payment Mode','Bill Type',
  'Unit Consumed','Solar Unit Adjusted','Unit Billed','Assessment Unit','Current Demand','Asses Current Demand','Total Current Demand','Total Arrear Demand','Total Demand','Assessment Pay','Total Payment','Grand Total Collection','Negative Balance','Outstanding','Payment Date','Month','Year'];
const row=o=>H.map(h=>o[h]!==undefined?o[h]:(/Unit|Demand|Pay|Collection|Balance|Outstanding|Load/.test(h)?0:''));
const C=(no,type,f,o)=>row(Object.assign({'Consumer No':no,'Consumer Type':type,'Feder No':f,'Category Code':'46','Category Name':'LT II DOMESTIC A','DTR No':'2253','Bill Type':'Billed','Meter Status':'NORMAL','Month':'November','Year':'2026'},o));
const rows=[H,
  C('045000000001','SPREPD','2',{'Unit Consumed':100,'Unit Billed':90,'Solar Unit Adjusted':15}),            // max(100, 105) = 105
  C('045000000002','SPREPD','2',{'Unit Consumed':50,'Unit Billed':40,'Assessment Unit':600,'Asses Current Demand':7547,'Assessment Pay':7547}), // 50 + 600
  C('045000000003','NORMAL','3',{'Unit Consumed':80,'Unit Billed':120,'Outstanding':25000}),                // industry minimum billing: 120
  C('045000000004','TDC','3',{'Unit Consumed':0,'Unit Billed':0,'Bill Type':'Not Billed','Outstanding':60000}),
  C('045000000005','TDC','9999999',{'DTR No':'GHDT','Outstanding':30000}),                                  // ghost DTR wins over TDC
  C('045000000006','NORMAL','3',{'Outstanding':5000}),                                                      // on probable ghost list
  C('045000000007','PDC','3',{'Bill Type':'PDC','Outstanding':12000}),
  C('45000000008','NORMAL','3',{'Outstanding':11000}),                                                      // number lost its leading 0 in Excel
  C('045L00030972','PREPAID','2',{'Unit Consumed':10,'Unit Billed':10}),                                    // alphanumeric consumer number
  C('045000000010','NON EXISTING','2',{'Assessment Unit':0,'Asses Current Demand':500,'Assessment Pay':500})]; // paid with no units
const sheet={name:'MRR Consumerwise Data',rows};
let d=A.detect([sheet],'NOVEMBER_2026.xls');ok(d&&d.kind==='mrr','consumer-wise MRR recognised');
const mrr=A.parseMrr(sheet,d.h);ok(mrr.month==='2026-11'&&mrr.consumers.length===10,'month 2026-11, 10 consumers incl. 045L… and a number without its 0');
ok(mrr.consumers[7].no==='045000000008','leading zero restored: '+mrr.consumers[7].no);
const set=Object.assign({},A.DEF_SETTINGS,{prob:['045000000006']}),mt={'045000000003':'SMART'};
const S=A.summariseMrr(mrr,set,mt);
ok(near(S.units.total,105+650+120+10),'billed units = max(consumed, billed+solar) + assessment: '+S.units.total);
ok(S.units.assess===600&&S.assess.n===1&&S.assess.amount===8047,'assessment: 1 consumer with units, 600 units, ₹8,047 paid incl. the zero-unit one');
ok(S.assess.zeroUnit.length===1&&S.assess.zeroUnit[0].no==='045000000010','paid assessment with no units is flagged');
ok(S.groups.ghdt.n===1&&S.groups.tdcN.n===1,'TDC on the ghost DTR goes to GHDT, not TDC');
ok(S.groups.prob.n===1&&S.groups.prob.out===5000,'NORMAL on the probable-ghost list is a probable ghost');
ok(S.groups.normalS.n===1&&S.groups.normalN.n===1,'smart postpaid split by billing-status meter type');
ok(S.groups.pdc.n===1&&S.groups.prepaid.n===3,'MRR PDC = final PDC; SPREPD and PREPAID are prepaid');
ok(S.monitored.n===3&&S.monitored.out===96000&&S.monitored.over50k===1,'monitored = Normal + TDC only: '+S.monitored.n+' consumers, ₹'+S.monitored.out);
ok(S.statement.n===5,'statement = monitored + GHDT + probable ghost');
ok(S.byType.TDC.notBilled===1,'not billed counted');

/* ---- commercial MRR check ---- */
const CH=['Sl. No','Category Code','Category Name','Unit Billed','Connected Load','PDC','TDC','Regular Cons','Total Cons','Month','Year'];
const com={name:'Smart Prepaid Converted Data',rows:[CH,[1,'02','LT II DOMESTIC A',885,0,1,2,6,8,'November','2026'],[2,'03','LT III DOMESTIC B',0,0,0,0,0,0,'November','2026']]};
d=A.detect([com],'NOVEMBER_2026_1.xls');ok(d&&d.kind==='mrrCom','commercial MRR recognised');
const K=A.checkCom(A.parseCom(com,d.h),S);ok(K.ok&&K.sameMonth,'commercial units match the consumer-wise sum ('+K.units.com+' vs '+K.units.mrr+')');

/* ---- energy audit ---- */
const ehd=[{name:'GOPIGAON',rows:[['GOPIGAON','For the Month of October 2026'],[1,'ASEB4446',2,'NA','NA',5029.28,1,'33 KV Gopigaon Mahamaya',20090459,'24',1149.31,1149.31,0,'ESTIMATED'],
    [2,'ASE17794',4,1,'11KV LAKHIGANJ','SC10237655',8,3667.85,3720.8,423.6],[4,3,'11 KV CHAR FEEDER','SC10237650',8,'NA','NA',351.66,'Defective'],
    [2,'33/11 KV TR-2.5MVA','X2238000',40,35492,45755,410.52,1,'11KV BANGALIPARA','SC10237597',4000,2712.94,2756.32,1431.2,','],['Station Loss',-4.24]]},
  {name:'BREAKUP FORMULA',rows:[[3,'To Bilasipara ESD through 11 KV BLP Fdr of Kokrajhar ESD ',166000,166000,'Net export to Bilasipara ESD']]},
  {name:'SUB-DIVISION WISE BREAKUP',rows:[['Sl No','Name of Sub-Division','Injection'],[1,'Dhubri Electrical Sub-Division',4506000],[2,'Bilasipara Electrical Sub-Division',6755640]]}];
ok(A.detect(ehd,'revised_ehd_oct26.xlsb').kind==='ehd','energy audit recognised');
const E=A.parseEhd(ehd);
ok(E.injMonth==='2026-10'&&E.billedMonth==='2026-11','October audit is billed in November');
ok(E.net===6755640,'net injection read for Bilasipara, not the row above it');
ok(E.feeders['3'].kwh===423600&&E.feeders['2'].kwh===1431200,'11 kV feeder MWh → kWh, also after a 33/11 kV transformer cell');
ok(E.feeders['1'].defective&&E.feeders['204'].kwh===166000&&E.feeders['204'].estimated,'defective meter and estimated BLP noted');
ok(E.flags.some(f=>/negative station loss/.test(f)),'negative station loss flagged');

/* ---- BE ---- */
const B=A.be(S,E,0.000885,set.feeders);
ok(near(B.total,885+885)&&near(B.be,(1770/6755640)*100),'BE = (own + IRCA) ÷ injection');
ok(near(B.beNoAssess,(1770-600)/6755640*100),'BE without assessment takes the paid assessment units out');
const B0=A.be(S,null,undefined,set.feeders);ok(B0.be===undefined&&!B0.ircaKnown,'no audit → no BE, no guess');

/* ---- IRCA MRR: only our ESD's rows, feeders matched by name, month from the file name ---- */
const IH=['Sl. No','Consumer No','Consumer Name','Category Name','Contracted Demand','Consumer Type','Bill Date','ESD Code','Feeder Number','Feeder Name','Bill Type','Units Consumed','Assess Unit','Units Billed','Total Current Demand','Grand Total Collection','Outstanding'];
const irS={name:'Sheet1',rows:[IH,[1,'057000000008','DON BOSCO','HT II COMMERCIAL',90,'NORMAL','2026-11-03','055',481,'055-KARIGAON 11 KV','Billed',3437,0,3434.51,50000,40000,0],
  [2,'045000000101','X','HT II COMMERCIAL',120,'NORMAL','2026-11-04','045',1,'045-TOWN UPARTARY 11KV','Billed',700,0,700,9000,9000,0],[3,'045000000102','Y','LT IV COMMERCIAL',20,'NORMAL','2026-11-04',45,459,'045-Gaurang Nagar','Billed',185,0,185,2000,0,2000]]};
d=A.detect([irS],'MRR_REPORT_CONSUMER_WISE_IRCAKOKRAJHAR_NOVEMBER_2026_093425.xls');ok(d&&d.kind==='irca','IRCA MRR recognised (not taken for our own MRR)');
const IR=A.parseIrca(irS,d.h,A.DEF_SETTINGS,'MRR_REPORT_CONSUMER_WISE_IRCAKOKRAJHAR_NOVEMBER_2026_093425.xls'),IS=A.summariseIrca(IR);
ok(IR.month==='2026-11'&&IS.n===2&&IS.units===885,'IRCA: only ESD 045 kept (ESD code written as 45 too): 2 consumers, 885 units');
ok(IS.feeders['6'].units===700&&IS.feeders['4'].units===185,'IRCA feeders matched by name to our feeder numbers (Town Upartary 1 → 6, Gaurang Nagar 459 → 4)');
const BI=A.be(S,E,0.5,set.feeders,IS);ok(BI.ircaFromFile&&BI.irca===885&&near(BI.total,1770),'the IRCA MRR wins over a typed figure');

/* ---- penalty bills ---- */
const PH=['Consumer Number','Consumer Name','Consumer Address','Connected Load','Detected Load','Category','Detected Category','Detected Consumption','Recorded Consumption','Mal-Practice Type','No Of Days','Bill No','Provisional Bill Date','Provisional Bill Gross','Compound Amount','Provisional Paid Amount','Final Bill Date','Final Bill Gross','Final Paid Amount','Adjusted To Balance','Prepared By'];
const pen={name:'p',rows:[PH,['045000000002','X','Y',1,1,46,'',1200,600,'Theft of electricity / Meter tampering / Unauthorised use of electricity',365,3005647,'2026-11-17 00:00:00',7547,4000,0,'2026-11-17',7547,0,7547,40011913],
  ['045000000011','Z','Y',1,1,46,'',1200,0,'Non Existing Consumer theft of electricity',365,3005648,'2026-11-18',16859,4000,0,'n/a',0,0,0,40011913],
  ['045000000012','Q','Y',1,1,46,'',600,100,'Theft of electricity / Meter tampering / Unauthorised use of electricity',365,3005649,'8/3/2026',8000,2000,0,'10/31/2026',8000,3000,0,40011504]]};
d=A.detect([pen],'penaltyBillReport.xls');ok(d&&d.kind==='penalty','penalty report recognised');
const P=A.parsePenalty(pen,d.h);ok(P[2].date==='2026-03-08'||P[2].date==='2026-08-03','m/d/yyyy date read ('+P[2].date+')');
ok(P[2].fDate==='2026-10-31','"10/31/2026" read as 31 Oct');
const PM=A.penaltyMonths(P),nov=PM.find(x=>x.month==='2026-11');
ok(nov.bills===2&&nov.theft===1&&nov.nonExisting===1,'Nov: 2 bills, 1 theft, 1 non-existing');
ok(nov.adj===7547&&nov.realised===0&&nov.awaiting===7547&&nov.left===16859&&nov.adjBills===1&&nov.unpaidBills===1,'adjusted to balance is not realised until recharged; unpaid bill left in full');
/* the prepaid consumer recharges ₹5,000 after the bill and ₹200 before it: only the later one recovers the assessment */
const RH=['Payment Date','Consumer No','Receipt No','Payment Mode','Paid Amount','Reference','Collector ID'];
const rcS={name:'r',rows:[RH,['2026-11-10','045000000002','100100901','cash',200,'BBPS_X','ONLINE'],['2026-11-20','045000000002','100100919','cash',5000,'BBPS_Y','ONLINE'],['2026-11-21','045000000099','100100920','cash',300,'','40011251']]};
d=A.detect([rcS],'smartPrepaidRechargeReport.xls');ok(d&&d.kind==='recharge','smart prepaid recharge report recognised');
const RC=A.parseRecharge(rcS,d.h),RM=A.rechargeMonths(RC);ok(RM[0].n===3&&RM[0].online===5200&&RM[0].counter===300&&RM[0].consumers===2,'recharges by month: online vs counter');
const nov2=A.penaltyMonths(P,RC).find(x=>x.month==='2026-11');ok(nov2.rech===5000&&nov2.realised===5000&&nov2.awaiting===2547,'recharge after the bill recovers ₹5,000 of the adjusted ₹7,547; the earlier ₹200 does not');
const PC=A.penaltyCash(P,[{no:'045000000012',bill:'3005649',date:'2026-11-05',amt:3000,type:'ASSESSMENT BILL'}],RC),pcN=PC.find(x=>x.month==='2026-11');
ok(pcN.older===3000&&pcN.rech===5000&&pcN.total===8000,'cash basis: Nov receipt for an older bill + recharge recovery');
/* bill in November, recharged in December: realised in December, against an older bill */
const Lb=(bill,date,adj)=>({bill,no:'045000000021',name:'N',date,pGross:adj,pPaid:0,fPaid:0,fDate:'',fGross:0,adj,compound:0,det:1,rec:0,kind:'theft',by:'x'}),Lr=(receipt,date,amt)=>({receipt,no:'045000000021',date,amt});
const LB=[Lb('B2','2026-12-10',2000),Lb('B1','2026-11-10',5000)],LR=[Lr('1','2026-11-05',900),Lr('2','2026-11-20',1000),Lr('3','2026-12-05',3000),Lr('4','2026-12-15',2500),Lr('5','2027-01-03',9000)];
const LC=A.penaltyCash(LB,[],LR),lm=m=>LC.find(x=>x.month===m);
ok(lm('2026-11').rechOwn===1000&&lm('2026-11').total===1000,'November counts only what was recharged in November after the bill');
ok(lm('2026-12').rechOlder===4000&&lm('2026-12').rechOwn===1500&&lm('2026-12').total===5500&&lm('2026-12').rechN===2&&lm('2026-12').consumers===1,'December recharge on the November bill is realised in December (older bill first)');
ok(lm('2027-01').total===500,'recovery stops at the adjusted amount');
ok(LC.reduce((s,o)=>s+o.total,0)===A.penaltyMonths(LB,LR).reduce((s,o)=>s+o.realised,0),'realised by recharge month and by bill month add up to the same money');
const LL=A.rechargeLedger(LB,LR);ok(LL.length===5&&LL[2].receipt==='4'&&LL[2].bill==='B1'&&LL[2].left===0&&LL[3].bill==='B2'&&LL[3].left===500,'one recharge can close an old bill and start the next');
const MA=A.matchAssessment(mrr,P);ok(MA.matched===1&&MA.units===600,'MRR assessment units = detected − recorded on the bill');

/* ---- billing status dues ---- */
const BH=['Sl. No','Consumer No','Consumer Name','Mobile No','Category','Meter Type','Meter Status','Dtr No','Feeder No','Feeder Name','Govt Flag','Last Payment Date','Last Payment Amount','Connection Status','Billing Status','Outstanding','Latitude','Longitude','Indexed'];
const bps={name:'b',rows:[BH,[1,'045000000003','A','9999999999','DOM A','SMART','RUNNING','2253','3','045-LAKHIGANJ FEEDER 11 KV',0,'2026-12-08',500,'RUNNING','Billed in ARMS',25000,26.2,90.2,'Yes'],
  [2,'045000000004','B','','DOM A','NON_SMART','DEFECTIVE','2253','3','045-LAKHIGANJ FEEDER 11 KV','G','2026-11-02',100,'PDC','Billed in ARMS',60000,0,0,'No']]};
d=A.detect([bps],'billingPaymentStatus.xls');ok(d&&d.kind==='bps','billing payment status recognised');
const BP=A.parseBps(bps,d.h);ok(BP.asOf==='2026-12-08','report counts payments up to its latest payment date');
const receipts=[{no:'045000000003',date:'2026-12-09',amt:4000,type:'ENERGY BILL'},{no:'045000000003',date:'2026-12-07',amt:999,type:'ENERGY BILL'},{no:'045000000004',date:'2026-12-10',amt:50,type:'METER SEAL COST'}];
const types={};mrr.consumers.forEach(c=>types[c.no]=c.type);
const BS=A.summariseBps(BP,set,types,receipts);
ok(BS.monitored.out===21000+60000,'dues now = report outstanding − energy payments after it (seal cost and older payments ignored)');
ok(BS.mismatch.tdcBpsPdc===1&&BS.groups.tdcN.n===1,'TDC in MRR but PDC in billing status stays TDC');
ok(BS.govt.n===1&&BS.unindexed===1&&BS.noMobile===1,'government, not indexed and no mobile counted');

/* ---- collections ---- */
const CoH=['All Collection - 1 Payment Date','Payment Time','Consumer No','Bill No','Bill Amount','Receipt No','Amt. No. 1','Amt. No. 2','Payment Mode','Ref. No. 1','Cashier Id','Bill Type'];
const co={name:'c',rows:[CoH,['2026-12-01',0.3,'045010091662','902823929',385,'400258894',385,0,'cash','BBPS_X','ONLINE','ENERGY BILL'],['2026-12-01',0.4,'045000028924','902823774',827,'800351336',830,0,'cash','n/a','40004140','ENERGY BILL']]};
d=A.detect([co],'allCollectionReport.xls');ok(d&&d.kind==='coll','All Collection recognised under a merged title cell');
const CM=A.collMonths(A.parseColl(co,d.h));ok(CM[0].online===385&&CM[0].counter===830,'online vs counter split');

/* ---- negative balance ---- */
const NH=['SL No','Consumer No','Consumer Name','Consumer Address','Category Code','Mobile No','Department Name','Current Balance','Last Recharge Date','Last Recharge Amount','Last Reading Date'];
const nb={name:'n',rows:[NH,['1','129000100906','K','B','46','','','-98896.22','N/A','0','24/07/2026'],['2','129000059456','M','P','46','','','-15000','02/07/2026','300','02/07/2026']]};
d=A.detect([nb],'Smart_Negative_Balance_consumer_list.csv');ok(d&&d.kind==='negbal','negative balance list recognised');
const NS=A.summariseNegbal(A.parseNegbal(nb,d.h));ok(NS.n===2&&near(NS.amt,113896.22)&&NS.age['never recharged'].n===1&&NS.age['0–30 days'].n===1,'negative balance ageing (dd/mm/yyyy)');

/* ---- field register archive ---- */
const FR=A.summariseField(A.rowsAsObjects([['ID','Timestamp','Activity','ConsumerNo','Outcome','Amount','ByName','Unauth'],['R1','2026-11-20 11:24:38','Theft / raid inspection','UA045-26-0002','Direct hooking','','Nishant Gupta','Y'],['R2','2026-11-21 10:00:00','Bill / arrear collection','045000000003','Paid full',2500,'Nur Injamam','']]),
  A.rowsAsObjects([['CaseID','Type','Status','BillNo','BillAmount'],['C1','Direct hooking','','',''],['C2','Bypass','Bill made','3005647',10707]]),
  A.rowsAsObjects([['ID','Timestamp','ConsumerNo','SystemDTR','ActualDTR','ConnFound','Irregularity','ByName','Unauth'],['S1','2026-11-20 12:00:10','045000000003','548','548','Connected here','','A',''],['S2','2026-11-21 12:00:10','045000000003','548','2033','Connected here','','A',''],['S3','2026-11-21 12:00:10','UA045-26-0001','548','548','Consumer not found','Direct hooking','B','Y']]));
ok(FR.revenue.n===2&&FR.revenue.amount===2500&&FR.revenue.unauth===1,'field register: revenue activities and amount collected');
ok(FR.cases.n===2&&FR.cases.byStatus.Detected===1&&FR.cases.billed===1,'field register: cases by status');
ok(FR.survey.consumers===2&&FR.survey.otherDtr===1&&FR.survey.notFound===1&&FR.survey.irregular===1,'field register: survey keeps the latest visit per consumer');

console.log(bad?bad+' FAILED':'all passed');process.exit(bad?1:0);
