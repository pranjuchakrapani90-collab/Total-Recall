/* Checks that vault.js sends records of binned copies to the kept copy and folds them into one (invented ids).
   Run:  node tools/test-vault-relink.js */
let bad=0;const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++};
global.window={};global.localStorage={getItem:()=>null,setItem:()=>{}};
let bin=[];
global.fetch=async(url)=>{
  if(url.indexOf('op=token')>=0)return {ok:true,status:200,json:async()=>({token:'t',expiresIn:3600})};
  if(url.indexOf('/files?')>=0)return {ok:true,status:200,clone(){return this},json:async()=>({files:bin})};
  if(url.indexOf(':append')>=0){global.appended=(global.appended||0)+1;return {ok:true,status:200}}
  if(url.indexOf('sheets.googleapis.com')>=0)return {ok:true,status:200,clone(){return this},json:async()=>({sheets:[{properties:{title:'Auto index'}}]})};
  return {ok:false,status:404,clone(){return this},json:async()=>({})}};
global.Headers=class{constructor(){this.h={}}set(k,v){this.h[k]=v}};
require('../vault.js');const V=window.PosVault,E=V._.entry;
const row=(id,name,sum,st)=>{const r=new Array(26).fill('');r[0]=id;r[2]='https://drive.google.com/file/d/'+id+'/view';r[1]=name;r[8]='bill';r[15]=sum;r[23]=st||'reviewed';return r};
const st={ai:[E(row('k','bill.pdf','short'),'ai'),E(row('c1','bill (1).pdf','a much longer summary of the bill'),'ai'),E(row('g','gone.pdf','binned by hand'),'ai'),E(row('z','other.pdf','fine'),'ai')],
  auto:[E(row('c2','bill.pdf','','duplicate'),'rules')],arch:{},moved:{c1:'k',c2:'k'},gone:{g:1}};
let m=V._.build(st);
const ids=m.entries.map(e=>e.id).sort();
ok(JSON.stringify(ids)==='["k","z"]','copies fold into the kept file, binned file left out: '+ids);
const k=m.entries.find(e=>e.id==='k');
ok(k.u.indexOf('/d/k/')>0,'link points at the kept copy');
ok(/much longer/.test(k.s),'the fullest summary wins');
ok(m.meta.relinked===2&&m.meta.binned===1,'counts '+m.meta.relinked+' / '+m.meta.binned);
ok(m.log.ids.length===0,'a copy\'s "duplicate" row does not hide the kept record');
(async()=>{
  const s2={ai:[],auto:[],arch:{},autoId:'A',moved:{},gone:{}};
  bin=[{id:'x1',appProperties:{posDup:'x0'}},{id:'h1'}];
  const ch=await V._.scanBin(s2,true);
  ok(ch&&s2.moved.x1==='x0'&&s2.gone.h1,'bin read: clean-up copy mapped, hand-binned file noted');
  ok(global.appended>=1,'pairs written to the Moved copies tab');
  bin=[];const ch2=await V._.scanBin(s2,true);
  ok(ch2&&!s2.gone.h1&&s2.moved.x1==='x0','file taken out of the bin comes back; pairs are kept after the bin empties');
  process.exit(bad?1:0)})();
