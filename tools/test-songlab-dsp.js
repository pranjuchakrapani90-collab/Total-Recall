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
    if(!(song.quiet&&b<song.quiet*4)){const K=song.kick||[0,4]; /* kick on these eighths of the bar (0–7); default beats 1 and 3 */
    [0,0.5].forEach(o=>{if(K.indexOf(beat*2+(o?1:0))>=0)add(t+o*spb,0.25,x=>0.9*Math.sin(2*Math.PI*(55+90*Math.exp(-x*30))*x)*Math.exp(-x*14),0);});
    if(beat===1||beat===3)add(t,0.18,()=>0.35*(rnd()*2-1),0);
    [0,0.5].forEach(o=>add(t+o*spb,0.05,x=>0.05*(rnd()*2-1)*Math.exp(-x*60),0.2));}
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
/* drums read from the audio: the made-up band plays kick on 1 and 3, snare on 2 and 4, hi-hat on every eighth */
{const {S,r}=A,dr=D.drums(S.mono,SR,r.beats,{bar0:r.bar0,meter:4});let n=0,kk=0,sn=0,hh=0,xk=0,xs=0;
  r.beats.forEach((x,i)=>{const b=Math.round((x-S.pre)/S.spb);if(b<0||b>=S.nb||Math.abs(x-(S.pre+b*S.spb))>0.07)return;n++;const bt=b%4,c=+dr.p[i*4],h2=+dr.p[i*4+2];
    if(bt%2===0){if(c&1)kk++;if(c&2)xs++;}else{if(c&2)sn++;if(c&1)xk++;}if((c&4)&&(h2&4))hh++;});
  ok(kk/(n/2)>0.85&&sn/(n/2)>0.85,`drums: kick on ${kk}/${n/2} beats 1 and 3, snare on ${sn}/${n/2} beats 2 and 4`);
  ok(xk+xs<n*0.1,`drums: few wrong hits (${xk} kicks on 2/4, ${xs} snares on 1/3)`);
  ok(hh/n>0.8,`drums: hi-hat on both eighths of ${hh}/${n} beats`);}
/* another beat: no drums for the first 2 bars, then kick on 1, the "and" of 2, and 3 */
{const S=build({bpm:96,quiet:2,kick:[0,3,4],bars:Array(3).fill(["G","D","Em","C"]).flat()}),r=D.analyze(S.mono,SR),dr=D.drums(S.mono,SR,r.beats,{bar0:r.bar0,meter:4});
  let quiet=0,qn=0,and2=0,n2=0;r.beats.forEach((x,i)=>{const b=Math.round((x-S.pre)/S.spb);if(b<0||b>=S.nb||Math.abs(x-(S.pre+b*S.spb))>0.07)return;
    const cell=dr.p.slice(i*4,i*4+4);if(b<8){qn++;if(/^0+$/.test(cell))quiet++;}else if(b%4===1){n2++;if(+cell[2]&1)and2++;}});
  ok(quiet>=qn-1,`drums: the 2 bars without drums stay empty (${quiet}/${qn} beats)`);
  ok(and2/n2>0.8,`drums: kick on the "and" of beat 2 in ${and2}/${n2} bars`);}
/* vocal removal: the melody is in the centre, the chords are panned. Same noise both times, so with-melody minus without = the melody */
{const song={bpm:100,bars:Array(2).fill(["C","G","Am","F"]).flat(),mel:mel1.filter(([b])=>b<32)};seed=5;const A2=build(song);seed=5;const B2=build({...song,mel:[]});
  const mel=new Float32Array(A2.L.length);for(let i=0;i<mel.length;i++)mel[i]=(A2.L[i]-B2.L[i]);
  const u=D.unvocal(A2.L,A2.R,SR),ua=D.unvocal(B2.L,B2.R,SR);let e0=0,e1=0,c0=0,c1=0;
  for(let i=0;i<mel.length;i++){e0+=mel[i]*mel[i];const d=u.L[i]-ua.L[i];e1+=d*d;c0+=B2.L[i]*B2.L[i];}
  /* chords stay: energy of the panned chord part in the no-melody mix, before and after */
  const db=v=>(10*Math.log10(v)).toFixed(1);ok(e1<e0*0.1,`vocal removal: the centre melody drops ${db(e0/e1)} dB`);
  let kept=0;for(let i=0;i<ua.L.length;i++)kept+=ua.L[i]*ua.L[i];ok(kept>c0*0.4,`vocal removal: the rest of the band keeps ${Math.round(kept/c0*100)}% of its energy`);
  const m=D.unvocal(B2.mono,B2.mono,SR);ok(m.mono&&!u.mono,"vocal removal: a mono recording is spotted");}
/* helpers */
ok(D.respell("A#m",{pc:5,mode:"maj"})==="Bbm","Bb minor is written with a flat in F major");
ok(JSON.stringify(D.parseChord("F#m7/C#"))===JSON.stringify({root:6,q:"m7",bass:1,pcs:[6,9,1,4]}),"chord names parse (F#m7/C#)");
process.exit(bad?1:0);
