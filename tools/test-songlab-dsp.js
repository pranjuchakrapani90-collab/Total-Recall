/* Checks songlab-dsp.js against made-up songs built here (band synthesised note by note, nothing copied).
   Run:  node tools/test-songlab-dsp.js      prints "ok" lines; exits 1 if the analysis broke.
   Each song has drums, a bass on the chord root, a strummed chord part panned to the sides and a sung-like
   melody in the centre, so tempo, bars, key, chords and the melody draft can all be checked against the truth. */
const D=require('../songlab-dsp.js');let bad=0,seed=11;
const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++;};
const SR=22050,hz=m=>440*Math.pow(2,(m-69)/12);
/* song: {bpm, bars:[chord per bar] or [[chord,chord] two per bar], mel:[[beat, beats, midi]], lead silence} */
function build(song){
  const spb=60/song.bpm,nb=song.bars.length*4,pre=song.pre||0.5,len=Math.ceil((pre+nb*spb+1.5)*SR);
  const L=new Float32Array(len),R=new Float32Array(len);
  /* every sound gets a 20 ms fade-out so cut-offs don't click; a faint noise floor like a real recording */
  const add=(t,dur,fn,pan)=>{const a=Math.floor(t*SR),n=Math.floor(dur*SR),f=Math.floor(0.02*SR),gl=Math.cos((pan+1)*Math.PI/4),gr=Math.sin((pan+1)*Math.PI/4);
    for(let i=0;i<n&&a+i<len;i++){const v=fn(i/SR)*Math.min(1,(n-i)/f);L[a+i]+=v*gl;R[a+i]+=v*gr;}};
  for(let i=0;i<len;i++){L[i]+=0.002*(rnd()*2-1);R[i]+=0.002*(rnd()*2-1);}
  const tone=(f,amp,dec,harm)=>t=>{let s=0;for(let h=1;h<=harm;h++)s+=Math.sin(2*Math.PI*f*h*t)/h;return amp*s*Math.exp(-t*dec);};
  const chordAt=b=>{const bar=song.bars[Math.floor(b/4)];return Array.isArray(bar)?bar[Math.floor((b%4)/2)]:bar;};
  for(let b=0;b<nb;b++){const t=pre+b*spb,ch=D.parseChord(chordAt(b)),beat=b%4;
    /* drums */
    if(!(song.quiet&&b<song.quiet*4)){const bar=Math.floor(b/4),K=Array.isArray((song.kick||[])[0])?song.kick[bar%song.kick.length]:(song.kick||[0,4]); /* kick on these eighths of the bar (0–7); default beats 1 and 3; a list of lists alternates by bar */
    const off=song.swing?2/3:0.5; /* the off-beat eighth: half-way, or two-thirds for a shuffle */
    [0,off].forEach(o=>{if(K.indexOf(beat*2+(o?1:0))>=0)add(t+o*spb,0.25,x=>0.9*Math.sin(2*Math.PI*(55+90*Math.exp(-x*30))*x)*Math.exp(-x*14),0);});
    if(beat===1||beat===3)add(t,0.18,()=>0.35*(rnd()*2-1),0);
    [0,off].forEach(o=>{const e=beat*2+(o?1:0);if((song.oh||[]).indexOf(e)>=0)add(t+o*spb,0.45,x=>0.06*(rnd()*2-1)*Math.exp(-x*5),0.2); /* open hi-hat rings */
      else add(t+o*spb,0.05,x=>0.05*(rnd()*2-1)*Math.exp(-x*60),0.2);});}
    /* bass on the root, octave 2 */
    add(t,spb*0.95,tone(hz(36+ch.root+(ch.root<4?12:0)),0.5,3,4),0);
    /* strummed chord, octave 4, notes 15 ms apart, left and right */
    ch.pcs.forEach((pc,i)=>{const m=55+((pc-55)%12+12)%12;add(t+i*0.015,spb*0.9,tone(hz(m),0.14,2.2,6),i%2?0.7:-0.7);});}
  (song.mel||[]).forEach(([b,d,m])=>{const t=pre+b*spb;add(t,d*spb*0.95,x=>{const env=Math.min(1,x/0.02)*Math.min(1,(d*spb*0.95-x)/0.03);let s=0;
      const ph=x+0.006*(1-Math.cos(2*Math.PI*5.5*x))/(2*Math.PI*5.5); // 5.5 Hz vibrato, about 10 cents
      for(let h=1;h<=6;h++)s+=Math.sin(2*Math.PI*hz(m)*h*ph)*Math.pow(0.6,h-1);return 0.32*s*env;},0);});
  const mono=new Float32Array(len);for(let i=0;i<len;i++)mono[i]=(L[i]+R[i])/2;
  return {L,R,mono,pre,spb,nb,chordAt};}
function check(name,song,keyWant,fix){
  const S=build(song);let t=Date.now(),r=D.analyze(S.mono,SR),ms=Date.now()-t;
  /* a song whose tempo comes out an octave off: the page's "Double time" button, then a re-read with those beats */
  if(fix==="double"){ok(Math.abs(r.bpm*2-song.bpm)/song.bpm<0.03,`${name}: tempo read as ${r.bpm} bpm, half the true ${song.bpm} (fixed with Double time)`);
    t=Date.now();r=D.analyze(S.mono,SR,null,{beats:D.doubleBeats(r.beats)});ms=Date.now()-t;}
  ok(Math.abs(r.bpm-song.bpm)/song.bpm<0.03,`${name}: tempo ${r.bpm} bpm (true ${song.bpm}), ${r.beats.length} beats, ${ms} ms`);
  /* beats line up with the truth */
  let hit=0;for(let b=0;b<S.nb;b++){const tt=S.pre+b*S.spb;if(r.beats.some(x=>Math.abs(x-tt)<0.07))hit++;}
  ok(hit/S.nb>0.9,`${name}: ${hit}/${S.nb} true beats found within 70 ms`);
  /* bar start: the beat marked as beat 1 should be a true downbeat */
  const b1=r.beats[r.bar0],k=Math.round((b1-S.pre)/S.spb);ok(((k%4)+4)%4===0,`${name}: bar starts on a true beat 1 (beat ${k} of the song)`);
  ok(r.key.pc===keyWant.pc&&r.key.mode===keyWant.mode,`${name}: key ${D.pcName(r.key.pc,r.key)} ${r.key.mode} (want ${D.pcName(keyWant.pc,keyWant)} ${keyWant.mode}), conf ${r.key.conf.toFixed(2)}`);
  /* chords, beat by beat, against the truth */
  let n=0,good=0;const miss={};
  r.beats.forEach((x,i)=>{const b=Math.round((x-S.pre)/S.spb);if(b<0||b>=S.nb||Math.abs(x-(S.pre+b*S.spb))>0.07)return;n++;
    const want=D.parseChord(S.chordAt(b)),got=D.parseChord(r.chords[i]);
    if(got&&got.root===want.root&&got.q.replace("7","")===want.q.replace("7",""))good++;else{const k2=S.chordAt(b)+"→"+r.chords[i];miss[k2]=(miss[k2]||0)+1;}});
  ok(good/n>0.85,`${name}: chords right on ${good}/${n} beats${Object.keys(miss).length?" · misses "+JSON.stringify(miss):""}`);
  return {S,r};}

/* 1. C G Am F at 100 bpm with a melody */
const mel1=[];{const line=[64,67,69,67,64,62,60,62,64,64,65,64,62,60,59,60];for(let rep=0;rep<4;rep++)line.forEach((m,i)=>mel1.push([rep*16+i,1,m]));}
const A=check("Pop in C",{bpm:100,bars:Array(4).fill(["C","G","Am","F"]).flat(),mel:mel1},{pc:0,mode:"maj"});
/* melody draft on bars 5–8 (centre voice) */
{const {S,r}=A,t0=S.pre+16*S.spb,t1=S.pre+32*S.spb,a=Math.floor(t0*SR),b=Math.floor(t1*SR);
  for(const mode of ["vocal","lead"]){const out=D.melody(S.L.subarray(a,b),S.R.subarray(a,b),SR,{mode,t0,tune:r.tune});
    let tot=0,right=0;mel1.filter(([bb])=>bb>=16&&bb<32).forEach(([bb,d,m])=>{const ts=S.pre+bb*S.spb,te=ts+d*S.spb*0.9;
      for(let x=ts+0.05;x<te-0.05;x+=0.01){tot++;const nt=out.notes.find(n=>x>=n.t&&x<n.t+n.d);if(nt&&nt.m===m)right++;}});
    ok(right/tot>0.75,`melody draft (${mode}): right pitch ${Math.round(right/tot*100)}% of the sung time, ${out.notes.length} notes for 16 sung`);}}
/* 2. A minor, harmonic: Am Dm E Am at 84 bpm */
check("Ballad in A minor",{bpm:84,bars:Array(4).fill(["Am","Dm","E","Am"]).flat()},{pc:9,mode:"min"});
/* 3. faster rock in E with two chords in some bars: E A | B A at 132 bpm */
/* kick on 1 and 3, snare on 2 and 4: the half-note pulse is the strongest, so it reads as 66; Double time fixes it */
check("Rock in E",{bpm:132,bars:Array(4).fill(["E","A",["B","A"],"E"]).flat()},{pc:4,mode:"maj"},"double");
/* 4. G D Em C at 72 bpm (slow) */
check("Slow in G",{bpm:72,bars:Array(3).fill(["G","D","Em","C"]).flat()},{pc:7,mode:"maj"});
/* drum metronome: the song's main groove read from the audio (steps are sixteenths: 0 = beat 1, 4 = beat 2 …) */
const on=(c,k)=>[...c[k]].map((v,i)=>v!=="0"?i:-1).filter(i=>i>=0).join(",");
{const {S,r}=A,dk=D.drumkit(S.mono,SR,r.beats,{bar0:r.bar0,meter:4}),g=dk.grooves[0];
  ok(dk.sub===4&&g&&g.bars===1,`drum groove: straight sixteenths, 1-bar groove found in ${g&&g.count} bars`);
  ok(g&&on(g.cells,"BD")==="0,8"&&on(g.cells,"SD")==="4,12",`drum groove: kick ${g&&on(g.cells,"BD")} (want 0,8), snare ${g&&on(g.cells,"SD")} (want 4,12)`);
  ok(g&&on(g.cells,"CH")==="0,2,4,6,8,10,12,14"&&!/[1-9]/.test(g.cells.OH+g.cells.CY),`drum groove: closed hi-hat on every eighth (${g&&on(g.cells,"CH")})`);}
{const S=build({bpm:96,quiet:2,kick:[0,3,4],oh:[7],bars:Array(3).fill(["G","D","Em","C"]).flat()}),r=D.analyze(S.mono,SR),g=D.drumkit(S.mono,SR,r.beats,{bar0:r.bar0,meter:4}).grooves[0];
  ok(g&&on(g.cells,"BD")==="0,6,8",`drum groove: kick on 1, the "and" of 2, and 3 (${g&&on(g.cells,"BD")}); the 2 bars without drums left out (${g&&g.count} bars)`);
  ok(g&&on(g.cells,"OH")==="14"&&on(g.cells,"CH")==="0,2,4,6,8,10,12",`drum groove: open hi-hat on the last "and" (${g&&on(g.cells,"OH")}), closed on the rest (${g&&on(g.cells,"CH")})`);}
{const S=build({bpm:90,swing:true,bars:Array(3).fill(["A","D","E","A"]).flat()}),r=D.analyze(S.mono,SR),dk=D.drumkit(S.mono,SR,r.beats,{bar0:r.bar0,meter:4}),g=dk.grooves[0];
  ok(dk.sub===3&&g&&on(g.cells,"CH")==="0,2,3,5,6,8,9,11",`drum groove: a shuffle reads in triplets (sub ${dk.sub}), hi-hat ${g&&on(g.cells,"CH")}`);}
{const S=build({bpm:100,kick:[[0,4],[0,3,5]],bars:Array(4).fill(["C","Am","F","G"]).flat()}),r=D.analyze(S.mono,SR),g=D.drumkit(S.mono,SR,r.beats,{bar0:r.bar0,meter:4}).grooves[0];
  ok(g&&g.bars===2,`drum groove: a beat that alternates two bars is kept as a 2-bar groove (${g&&g.bars} bar${g&&g.bars>1?"s":""}, kick ${g&&on(g.cells,"BD")})`);}
/* helpers */
ok(D.respell("A#m",{pc:5,mode:"maj"})==="Bbm","Bb minor is written with a flat in F major");
ok(JSON.stringify(D.parseChord("F#m7/C#"))===JSON.stringify({root:6,q:"m7",bass:1,pcs:[6,9,1,4]}),"chord names parse (F#m7/C#)");
process.exit(bad?1:0);
