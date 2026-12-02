/* Checks the Vault's smarter search and figure cards (1 Dec 2026).
   Run:  node tools/test-vault-search.js */
let bad=0;const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++};
global.window={};global.localStorage={getItem:()=>null};
require('../vault.js');const V=window.PosVault,E=V._.entry;
const row=(id,name,type,summary,memos,mod)=>{const r=new Array(26).fill('');Object.assign(r,{0:id,1:name,2:'https://drive.google.com/file/d/'+id+'/view',4:'pdf',5:mod,8:type,10:memos||'',15:summary,23:'reviewed'});return r};
const ID=n=>('1'+String(n).padStart(3,'0')+'abcdefghijklmnopqrstuvwxyz').slice(0,33);
const rows=[
 row(ID(1),'DTR repairing rates FY26-27.pdf','office order','Corporate order on DTR repairing rates FY 2026-27 dt 03.10.2026: 16 kVA ₹17,110; 25 kVA ₹20,650; 63 kVA ₹33,040; 100 kVA ₹41,300. Nagaon Circle allotted 50 units.','APDCL/CGM(PP&D)/DTR Repairing/2021/246/Pt-I/49','2026-10-05T10:00:00Z'),
 row(ID(2),'Storm restoration flat rates.pdf','circular','Storm damage flat repair rates dated 12.06.2024: 25 kVA Rs. 17,000/-, 63 kVA Rs. 25,000/-, 100 kVA Rs 30,000. Tree cutting labour ₹600 per manday.','','2024-06-15T10:00:00Z'),
 row(ID(3),'Bilasipara ESD letter to AGM.pdf','letter','Letter from SDE, Bilasipara Electrical Sub-Division to AGM Gauripur regarding 11 kV Kazaikata feeder shutdown.','SDE/BESD/T-1/2026/101','2026-11-20T10:00:00Z'),
 row(ID(4),'Lightning arrester replacement estimate.pdf','estimate','Estimate for replacing 10 kA LA set at Barhampur DSS. Pole grouting ₹1,894.28 each.','','2026-09-01T10:00:00Z'),
 row(ID(5),'Hazarika petition.pdf','petition','Petition from Ramen Hajarika about low voltage.','','2026-08-01T10:00:00Z'),
];
const st={sheetId:'s',ai:rows.map(r=>E(r,'ai')).filter(Boolean),auto:[],arch:{}};
V._.use(st);

ok(V._.nq('25 kVA ₹20,650')==='25kva rs 20650','"25 kVA ₹20,650" normalised to "'+V._.nq('25 kVA ₹20,650')+'"');
ok(V._.nq('Rs. 1,894.28')==='rs 1894.28','decimals kept: "'+V._.nq('Rs. 1,894.28')+'"');
let r=V.find('25kva');ok(r.exact.length===2,'"25kva" finds both rate files ('+r.exact.length+')');
r=V.find('25 KVA repair');ok(r.exact.length===2,'"25 KVA repair" finds both ('+r.exact.length+')');
r=V.find('101');ok(r.exact.some(e=>e.id===ID(3)),'memo number piece "101" finds the Bilasipara letter');
r=V.find('bilashipara');ok(r.exact.length===1&&r.fixed.length&&r.fixed[0][1]==='bilasipara','"bilashipara" corrected to bilasipara '+JSON.stringify(r.fixed));
r=V.find('kazaikta');ok(r.exact.length===1,'typo "kazaikta" still finds Kazaikata '+JSON.stringify(r.fixed));
r=V.find('hazarika');ok(r.exact.length===1,'"hazarika" finds "Hajarika" '+JSON.stringify(r.fixed));
r=V.find('la');ok(r.exact.length===1&&r.exact[0].id===ID(4),'"la" is a whole word only ('+r.exact.length+' — not "labour", "flat")');
r=V.find('lightning arrester barhampur');ok(r.exact.length===1,'phrase "lightning arrester" kept together');
r=V.find('transformer');ok(r.exact.length+r.related.length>=1,'"transformer" finds DTR records (keywords make them exact since 2 Dec) ('+r.exact.length+'+'+r.related.length+')');
r=V.find('zzqqxx');ok(!r.exact.length&&!r.fixed.length,'nonsense finds nothing and claims no correction');

let f=V.figures('25 kva repair rate');
ok(f&&f.items.length>=2,'figure card for "25 kva repair rate": '+(f?f.items.map(i=>i.amt+' '+i.date).join(' | '):'none'));
ok(f&&f.items[0].amt==='₹20,650'&&f.items[0].date==='2026-10-03','newest is ₹20,650 dated 3 Oct 2026');
ok(f&&f.items.some(i=>i.amt==='₹17,000'),'storm rate ₹17,000 found, not 16 kVA\'s ₹17,110');
ok(f&&!f.items.some(i=>i.amt==='₹17,110'),'16 kVA figure not picked for 25 kVA');
ok(f&&f.conflict,'card flags the two figures as different');
ok(f&&/CGM/.test(f.items[0].memo),'memo no shown: '+(f&&f.items[0].memo));
f=V.figures('pole grouting cost');ok(f&&f.items[0].amt==='₹1,894.28','"pole grouting cost" → '+(f&&f.items[0].amt));
f=V.figures('tree cutting labour rate');ok(f&&f.items[0].amt==='₹600/manday','"tree cutting labour rate" → '+(f&&f.items[0].amt));
ok(V.figures('kazaikata feeder')===null,'no figure card when no figure was asked for');
ok(V.search('25 kva').length===2,'search.js path uses the new matching too');
process.exit(bad?1:0);
