/* Checks the Vault's keywords (2 Dec 2026): rule keywords for every record + Gemini's columns AA/AB.
   Run:  node tools/test-vault-keywords.js */
let bad=0;const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++};
global.window={};global.localStorage={getItem:()=>null};
require('../vault.js');const V=window.PosVault,E=V._.entry;
const row=(id,name,type,summary,extra,mod)=>{const r=new Array(28).fill('');Object.assign(r,{0:id,1:name,2:'https://drive.google.com/file/d/'+id+'/view',4:'pdf',5:mod||'2025-07-18T10:00+05:30',8:type,15:summary,23:'reviewed'},extra||{});return r};
const ID=n=>('1'+String(n).padStart(3,'0')+'abcdefghijklmnopqrstuvwxyz').slice(0,33);
const rows=[
 row(ID(1),'Transfer application of Bipul Basumatary.pdf','petition','1-page handwritten Assamese transfer petition dated 15/05/25 from SBO(2) at Amoni 33/11 kV Control Room under Samaguri ESD to CEO Nagaon Electrical Circle requesting transfer.',{10:'SDE/SESD/APDCL/E-2/2025/2437 dtd 17/05/25',13:'Amoni | Samaguri ESD'}),
 row(ID(2),'CamScanner 05-03-2025 21.35.pdf','estimate','5-page scanned DTR chain-link fencing estimates under Samaguri ESD: 250 KVA 15 nos. @ Rs 25,924.'),
 row(ID(3),'Disconnection of Electricity Bordowa Pump No1.pdf','complaint','Letter dated 23/05/2025 from CEO Nagaon Zilla Parishad protesting the disconnection of Bordowa Pump No1 PWSS under JJM. Requests immediate reconnection.'),
 row(ID(4),'RTI-2.pdf','petition','Assamese RTI application dated 25/04/2025 to PIO Kaliabor ESD seeking power-theft fines.'),
 row(ID(5),'AnyScanner_07_02_2025.pdf','report','CTPT testing report from AGM T&C Division to SDE Samaguri ESD for 50/5 CTPT of DRDO Missa Army Camp.'),
 row(ID(6),'Bishal sarma extension.pdf','office order','APDCL Office Order dated 15.11.2019 extends the joining time of Sri Bishal Sarma posted at Dhubri Electrical Sub-Division.'),
 row(ID(7),'Lt. Bihuram letter.pdf','letter','Letter from Sri Golap Saikia S/o Lt. Bihuram Saikia about a pole.'),
 row(ID(8),'scan_0042.pdf','letter','Short note.',{26:'tea garden | low voltage | Matiapahar',27:'Consumers & connections'}),
 row(ID(9),'scan_0043.pdf','letter','Short note on staff.',{27:'Not a real topic'}),
];
const I=V._.imgEntry;
const img=[
 ['1lK1Tw4KmB9m1jlSfx00AJVnLZ5ViCGNm','IMG-20261028-WA0014.jpg','2026-10-27','drive','looked','document','Handwritten APDCL dispatch register: O/C Khatowal PS (obstruction complaint), Mokrong FPC (19 kW load sanction)','document, register, Samaguri, Khatowal PS'],
 ['18WaLQJkQ4tTlK8PUGh8Ltz_IyjUDTTbD','IMG-20261028-WA0018.jpg','2026-10-27','drive','looked','field','Night inspection team with police outside house; GPS Mazgaon 27/10/2026','field, night raid, Mazgaon'],
 ['12A8arBYRVl3EMy6hUDBsITgzP1v_YNAn','x.thumb.tmp','2026-10-27','drive','skipped-small','','','']];
const st={sheetId:'s',ai:rows.map(r=>E(r,'ai')).filter(Boolean),auto:[],arch:{},img:{v:{name:'Gemini Vault – Images',rows:img.map(I).filter(Boolean)}}};
V._.use(st);
const hit=(q,id)=>{const r=V.find(q);return r.exact.some(e=>e.id===ID(id))};
ok(hit('posting',1),'"posting" finds the transfer petition');
ok(hit('may 2025',1),'"may 2025" finds a file dated 15/05/25');
ok(hit('electrical sub-division samaguri',1),'"electrical sub-division" = ESD');
ok(hit('distribution transformer fencing',2),'"distribution transformer" finds the DTR fencing estimate');
ok(hit('jal jeevan mission',3),'"jal jeevan mission" finds the JJM letter');
ok(hit('right to information',4),'"right to information" finds the RTI');
ok(hit('assamese',4),'"assamese" finds an Assamese file');
ok(hit('testing and commissioning',5),'"testing and commissioning" finds the T&C report');
ok(hit('nov 2019',6)&&hit('2019',6),'"nov 2019" and "2019" find the 15.11.2019 order');
ok(!V._.ruleWords(V._.entry(rows[6],'ai')).includes('low tension'),'"Lt." (late) does not add "low tension"');
ok(hit('tea garden',8),'Gemini keywords (column AA) are searched');
const k=n=>V.find('',{topic:n}).exact.map(e=>e.id);
ok(k('Consumers & connections').includes(ID(8)),'Gemini topic (column AB) is used when it is one of ours');
ok(st.ai[8].k!=='Not a real topic','an unknown topic from Gemini falls back to the rules');
ok(st.img.v.rows.length===2,'image rows: looked kept, skipped-small left out ('+st.img.v.rows.length+')');
ok(V.find('khatowal').exact.some(e=>e.id==='1lK1Tw4KmB9m1jlSfx00AJVnLZ5ViCGNm'),'a photographed register is found by its text');
ok(V.find('night raid mazgaon').exact.length===1,'image keywords (column H) are searched');
ok(V.find('oct 2026 photo').exact.length===2,'photos found by month and "photo"');
const old=E(rows[0].slice(0,26),'ai');ok(old&&old.kw==='','a 26-column archive row still reads');
console.log(bad?bad+' failed':'all ok');process.exit(bad?1:0);
