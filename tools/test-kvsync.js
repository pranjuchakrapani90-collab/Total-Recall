/* Checks kvsync.js: two devices through a pretend server, and the change from full copies to fingerprints.
   Run: node tools/test-kvsync.js [path to the kvsync.js before 28 Dec 2026, to test the change-over] */
const fs=require('fs'),vm=require('vm'),wc=require('crypto').webcrypto;let bad=0;const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++;};
const NEW=fs.readFileSync(__dirname+'/../kvsync.js','utf8'),OLD=process.argv[2]?fs.readFileSync(process.argv[2],'utf8'):null;
const server={blob:null,puts:0};let clock=1e12;
function device(){const map=new Map();function Storage(){}Storage.prototype={setItem(k,v){const n=String(v);let tot=n.length;map.forEach((x,q)=>{if(q!==k)tot+=x.length;});if(tot>(this.quota||5242880)){throw new Error('exceeded the quota');}map.set(k,n);},getItem:k=>map.has(k)?map.get(k):null,removeItem:k=>{map.delete(k);},key:i=>[...map.keys()][i]??null,get length(){return map.size;}};
  const ls=new Storage();ls.quota=5242880;return {map,ls,warn:[],open(src){const d=this,D=class extends Date{static now(){return ++clock;}};
    const w={localStorage:ls,addEventListener(){},dispatchEvent(){},TOTAL_RECALL_TICKTICK_URL:'http://s'};
    const ctx={window:w,Storage,document:{currentScript:null,readyState:'loading',addEventListener(){},visibilityState:'visible',getElementById:()=>null,createElement:()=>({style:{}}),body:{appendChild(){}}},location:{reload(){}},CustomEvent:function(){},
      crypto:wc,TextEncoder,TextDecoder,Blob,Response,CompressionStream,DecompressionStream,btoa,atob,setTimeout:()=>0,clearTimeout(){},console:{warn:(...a)=>d.warn.push(a.join(' '))},Date:D,Math,JSON,Object,Array,String,Uint8Array,Promise,Error,
      fetch:async(u,o)=>{if(o.method==='PUT'){server.blob=o.body;server.puts++;return {ok:true,json:async()=>({})};}return {ok:true,json:async()=>({blob:server.blob})};}};
    vm.runInNewContext(src,ctx);return w.PosKV;}};}
(async()=>{const a=device(),b=device(),J=JSON.stringify,get=(d,k)=>JSON.parse(d.ls.getItem(k));for(const d of [a,b])d.ls.setItem('totalRecallSyncCode_v1','c');
  let A=a.open(OLD||NEW),B=b.open(OLD||NEW);const tasks={};for(let i=0;i<900;i++)tasks['t'+i]={title:'task '+i,note:'x'.repeat(700)};
  a.ls.setItem('pos-tasks',J(tasks));a.ls.setItem('deleg',J({x:1,gone:2}));await A.sync();await B.sync();ok(J(get(b,'pos-tasks'))===J(tasks)||Object.keys(get(b,'pos-tasks')).length===900,'second device receives everything');
  const before=[...a.map].filter(([k])=>/meta/.test(k)).reduce((s,[,v])=>s+v.length,0);
  /* edits made on both devices before either opens the new code */
  let o=get(a,'deleg');o.x='A';delete o.gone;a.ls.setItem('deleg',J(o));o=get(b,'deleg');o.y='B';b.ls.setItem('deleg',J(o));
  const oldTab=OLD&&a.open(OLD);
  A=a.open(NEW);B=b.open(NEW);await A.sync();await B.sync();await A.sync();
  ok(J(get(a,'deleg'))===J(get(b,'deleg'))&&get(a,'deleg').x==='A'&&get(a,'deleg').y==='B'&&!('gone' in get(a,'deleg')),'edits and a deletion from both devices merge: '+J(get(a,'deleg')));
  const after=[...a.map].filter(([k])=>/meta/.test(k)).reduce((s,[,v])=>s+v.length,0);if(OLD)ok(after<before/5,'sync notes shrink from '+before+' to '+after);else console.log('     sync notes '+after);
  if(OLD){const was=server.blob,n=server.puts;o=get(b,'deleg');o.y='B2';b.ls.setItem('deleg',J(o));await B.sync();const now=server.blob;await oldTab.sync();ok(server.blob===now&&a.warn.length>0&&get(a,'deleg').y==='B','a tab still on the old code stops syncing, overwrites nothing');await A.sync();ok(get(a,'deleg').y==='B2','and the reloaded page catches up');}
  const n=server.puts;await A.sync();await B.sync();ok(server.puts===n,'nothing changed, nothing uploaded');
  o=get(b,'pos-tasks');o.t5.title='newer';b.ls.setItem('pos-tasks',J(o));await B.sync();await A.sync();ok(get(a,'pos-tasks').t5.title==='newer','an ordinary edit still travels');
  if(OLD){const c=device();c.ls.setItem('totalRecallSyncCode_v1','c');const C=c.open(OLD);await C.sync();let used=0;c.map.forEach(v=>used+=v.length);c.ls.setItem('filler','y'.repeat(c.ls.quota-used-5));const C2=c.open(NEW);await C2.sync();let u2=0;c.map.forEach(v=>u2+=v.length);ok(c.map.get('kvsync-meta-v2')&&u2<used+c.map.get('filler').length-500000,'a completely full device frees space and keeps its data ('+Object.keys(get(c,'pos-tasks')).length+' tasks)');}
  /* 30 Dec 2026: a phone whose storage is full must never undo the other phone's newer tasks */
  for(const room of [1000,9000,10180]){server.blob=null;const p=device(),q=device();for(const d of [p,q])d.ls.setItem('totalRecallSyncCode_v1','c');const P=p.open(NEW),Q=q.open(NEW),t={};
    for(let i=0;i<300;i++)t['t'+i]=J({ti:'task '+i,c:'x'.repeat(500)});p.ls.setItem('pos-tasks',J({t}));await P.sync();await Q.sync();
    let used=0;q.map.forEach(v=>used+=v.length);q.ls.setItem('filler','y'.repeat(q.ls.quota-used-room));
    const n=get(p,'pos-tasks');for(let i=0;i<3;i++)n.t['new'+i]=J({ti:'NEW '+i,c:'z'.repeat(2500)});n.t.t5=J({ti:'edited '+'q'.repeat(3000)});p.ls.setItem('pos-tasks',J(n));await P.sync();
    const m=get(q,'pos-tasks');m.t.t9=J({ti:'q9'});q.ls.setItem('pos-tasks',J(m));
    await Q.sync();await Q.sync();await P.sync();await Q.sync();await P.sync();const r=get(p,'pos-tasks').t;
    ok('new0' in r&&'new2' in r&&/edited/.test(r.t5)&&/q9/.test(r.t9),'full phone ('+room+' characters free): new tasks and edits survive, and its own edit still travels');
    q.ls.removeItem('filler');await Q.sync();ok(J(get(q,'pos-tasks'))===J(get(p,'pos-tasks')),'  and it catches up once it has room');}
  console.log(bad?bad+' FAILED':'all passed');process.exit(bad?1:0);})();
