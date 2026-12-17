/* Guitar Studio · Song Lab analysis engine (13 Dec 2026).
   Plain JavaScript, no libraries, so it works offline on the phone. It runs inside a Web Worker
   (songlab.html starts it with new Worker("songlab-dsp.js")) and in Node for the tests (tools/test-songlab-dsp.js).

   analyze(mono, sr, progress, opt)   mono = Float32Array of the whole song, mono, at 22050 Hz
     opt (all optional, for the page's "fix the grid" buttons): {beats: corrected beat times, bar0: which beat is beat 1, meter: 3|4}
     -> {dur, bpm, beats:[s…], bar0, meter, key:{pc,mode,conf,alt}, tune, chords:[name per beat], conf:[0..1 per beat], energy:[per beat]}
        Tempo: onset strength (spectral flux) → autocorrelation with a preference around 115 bpm.
        Beats: dynamic programming that follows the tempo but lets it drift (Ellis 2007).
        Key: the song's pitch-class profile against Krumhansl–Kessler major/minor profiles.
        Chords: beat-by-beat pitch classes (treble + bass) matched to major, minor, 7 and m7 shapes,
        smoothed with a Viterbi pass so chords change mostly at bar starts and half-bars.
   drumkit(mono, sr, beats, opt)     the song's drum grooves (kick, snare, hi-hats, crash) for Song Lab's drum metronome
   melody(L, R, sr, opts)       a short passage (the bars you looped), stereo at 22050 Hz
     opts = {mode:"vocal"|"lead", t0 (song time of the slice start), beats (song beat times), tune}
     -> {notes:[{t,d,m,s}]}  t,d in song seconds, m = MIDI note, s = strength
        Harmonic summation over spectral peaks picks the strongest pitch each 12 ms, a Viterbi pass keeps the
        line continuous (fewer octave jumps), then stable stretches become notes. "vocal" leans on the centre
        of the stereo picture, where the singer usually is. It is a draft: you correct it by ear. */
(function(root){
"use strict";

/* ---------- FFT (radix-2, in place) ---------- */
const FFTS={};
function fftFor(n){if(FFTS[n])return FFTS[n];
  const cos=new Float64Array(n/2),sin=new Float64Array(n/2),rev=new Uint32Array(n),lev=Math.round(Math.log2(n));
  for(let i=0;i<n/2;i++){cos[i]=Math.cos(2*Math.PI*i/n);sin[i]=Math.sin(2*Math.PI*i/n);}
  for(let i=0;i<n;i++){let r=0,x=i;for(let b=0;b<lev;b++){r=(r<<1)|(x&1);x>>=1;}rev[i]=r;}
  const f=(re,im)=>{
    for(let i=0;i<n;i++){const j=rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
    for(let size=2;size<=n;size<<=1){const half=size>>1,step=n/size;
      for(let i=0;i<n;i+=size)for(let j=i,k=0;j<i+half;j++,k+=step){const l=j+half,c=cos[k],s=sin[k];
        const tr=re[l]*c+im[l]*s,ti=im[l]*c-re[l]*s;re[l]=re[j]-tr;im[l]=im[j]-ti;re[j]+=tr;im[j]+=ti;}}};
  return FFTS[n]=f;}
function hann(n){const w=new Float32Array(n);for(let i=0;i<n;i++)w[i]=0.5-0.5*Math.cos(2*Math.PI*i/n);return w;}
/* magnitude spectrum of x[start … start+N) into out (N/2+1 bins) */
function stft(x,N,H,win,each){const fft=fftFor(N),re=new Float64Array(N),im=new Float64Array(N),mag=new Float32Array(N/2+1);
  const frames=Math.max(1,Math.floor((x.length-1)/H)+1);
  for(let f=0;f<frames;f++){const s=f*H-N/2;
    for(let i=0;i<N;i++){const j=s+i;re[i]=j>=0&&j<x.length?x[j]*win[i]:0;im[i]=0;}
    fft(re,im);for(let k=0;k<=N/2;k++)mag[k]=Math.sqrt(re[k]*re[k]+im[k]*im[k]);
    each(f,mag);}
  return frames;}
/* halve the sample rate (low-pass first) */
function decimate2(x){const T=63,h=new Float32Array(T),fc=0.22;let sum=0;
  for(let i=0;i<T;i++){const n=i-(T-1)/2,s=n===0?2*fc:Math.sin(2*Math.PI*fc*n)/(Math.PI*n),w=0.42-0.5*Math.cos(2*Math.PI*i/(T-1))+0.08*Math.cos(4*Math.PI*i/(T-1));h[i]=s*w;sum+=h[i];}
  for(let i=0;i<T;i++)h[i]/=sum;
  const out=new Float32Array(Math.floor(x.length/2)),o=(T-1)/2;
  for(let i=0;i<out.length;i++){let a=0;const c=2*i;for(let t=0;t<T;t++){const j=c+t-o;if(j>=0&&j<x.length)a+=x[j]*h[t];}out[i]=a;}
  return out;}
const log2=Math.log2,midiOf=f=>69+12*log2(f/440);

/* ---------- music helpers (shared with the page) ---------- */
const SHARP=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"],FLAT=["C","Db","D","Eb","E","F","Gb","G","Ab","A","Bb","B"];
/* keys written with flats: F Bb Eb Ab Db Gb major and their relative minors */
function useFlats(key){if(!key)return false;const maj=key.mode==="min"?(key.pc+3)%12:key.pc;return [5,10,3,8,1,6].indexOf(maj)>=0;}
function pcName(pc,key){return (useFlats(key)?FLAT:SHARP)[((pc%12)+12)%12];}
const QUAL={"":[0,4,7],"m":[0,3,7],"7":[0,4,7,10],"m7":[0,3,7,10],"maj7":[0,4,7,11],"sus2":[0,2,7],"sus4":[0,5,7],"dim":[0,3,6],"aug":[0,4,8],"5":[0,7],"6":[0,4,7,9],"m6":[0,3,7,9],"add9":[0,4,7,2],"9":[0,4,7,10,2],"m7b5":[0,3,6,10],"dim7":[0,3,6,9]};
const PCS={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
/* "F#m7/C#" -> {root:6, q:"m7", bass:1} or null; "N" -> null */
function parseChord(s){const m=/^([A-G])([#b]?)([a-z0-9]*)(?:\/([A-G])([#b]?))?$/.exec(String(s||"").trim());if(!m)return null;
  const acc=x=>x==="#"?1:x==="b"?-1:0,root=(PCS[m[1]]+acc(m[2])+12)%12;if(!(m[3] in QUAL))return null;
  const bass=m[4]?(PCS[m[4]]+acc(m[5])+12)%12:root;return {root,q:m[3],bass,pcs:QUAL[m[3]].map(i=>(root+i)%12)};}
function chordName(root,q,key){return pcName(root,key)+q;}
function respell(name,key){const c=parseChord(name);if(!c)return name;return pcName(c.root,key)+c.q+(c.bass!==c.root?"/"+pcName(c.bass,key):"");}

/* ---------- key profiles ---------- */
const KK_MAJ=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],KK_MIN=[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
function corr(a,b){const n=a.length;let ma=0,mb=0;for(let i=0;i<n;i++){ma+=a[i];mb+=b[i];}ma/=n;mb/=n;
  let s=0,sa=0,sb=0;for(let i=0;i<n;i++){const x=a[i]-ma,y=b[i]-mb;s+=x*y;sa+=x*x;sb+=y*y;}return s/Math.sqrt(sa*sb||1);}
function findKey(prof){const all=[];
  for(let pc=0;pc<12;pc++){const rot=i=>prof[(i+pc)%12];const p=[...Array(12)].map((_,i)=>rot(i));
    all.push({pc,mode:"maj",r:corr(p,KK_MAJ)},{pc,mode:"min",r:corr(p,KK_MIN)});}
  all.sort((a,b)=>b.r-a.r);const b=all[0];return {pc:b.pc,mode:b.mode,conf:Math.max(0,Math.min(1,(b.r-all[1].r)*5+b.r*0.5)),alt:{pc:all[1].pc,mode:all[1].mode}};}
/* chords that belong to the key (root, quality) */
function diatonic(key){const maj=key.mode==="maj",t=key.pc,set=new Set();
  const add=(i,q)=>set.add(((t+i)%12)+":"+q);
  if(maj){[[0,""],[2,"m"],[4,"m"],[5,""],[7,""],[9,"m"],[7,"7"],[2,"m7"],[9,"m7"],[4,"m7"]].forEach(([i,q])=>add(i,q));}
  else{[[0,"m"],[3,""],[5,"m"],[7,"m"],[7,""],[7,"7"],[8,""],[10,""],[0,"m7"],[5,"m7"]].forEach(([i,q])=>add(i,q));}
  return set;}

/* ---------- the whole-song analysis ---------- */
function analyze(x,sr,progress,opt){
  progress=progress||function(){};opt=opt||{};
  /* normalise */
  let pk=0;for(let i=0;i<x.length;i++){const a=Math.abs(x[i]);if(a>pk)pk=a;}
  if(pk>0&&pk!==1){const y=new Float32Array(x.length);for(let i=0;i<x.length;i++)y[i]=x[i]/pk;x=y;}
  const dur=x.length/sr;

  /* 1. onset strength: spectral flux on a log spectrum, 2048-point frames every 512 samples (23 ms) */
  const N1=2048,H1=512,fps=sr/H1,w1=hann(N1),kMax=Math.min(N1/2,Math.round(6000/sr*N1)),kLow=Math.max(2,Math.round(160/sr*N1));
  const nF=Math.floor((x.length-1)/H1)+1,flux=new Float32Array(nF),lflux=new Float32Array(nF),rms=new Float32Array(nF);
  let prev=new Float32Array(N1/2+1),cur=new Float32Array(N1/2+1);
  stft(x,N1,H1,w1,(f,m)=>{let s=0,sl=0,e=0;
    for(let k=1;k<=kMax;k++){const v=Math.log(1+1000*m[k]);cur[k]=v;const d=v-prev[k];if(d>0){s+=d;if(k<=kLow)sl+=d;}e+=m[k]*m[k];}
    flux[f]=f?s:0;lflux[f]=f?sl:0;rms[f]=Math.sqrt(e);const t=prev;prev=cur;cur=t;
    if(!(f%400))progress(0.05+0.35*f/nF,"Listening for the beat");});

  /* onset envelope: remove the slow trend, keep rises, unit spread */
  const env=new Float32Array(nF),W=Math.round(fps*0.5);{
    const pre=new Float64Array(nF+1);for(let i=0;i<nF;i++)pre[i+1]=pre[i]+flux[i];
    for(let i=0;i<nF;i++){const a=Math.max(0,i-W),b=Math.min(nF,i+W+1),mean=(pre[b]-pre[a])/(b-a);env[i]=Math.max(0,flux[i]-mean);}
    let m=0,s=0;for(let i=0;i<nF;i++)m+=env[i];m/=nF;for(let i=0;i<nF;i++)s+=(env[i]-m)*(env[i]-m);s=Math.sqrt(s/nF)||1;for(let i=0;i<nF;i++)env[i]/=s;}

  /* 2. tempo: autocorrelation, weighted towards ~115 bpm (one octave either side) */
  const lagOf=b=>fps*60/b,lo=Math.floor(lagOf(220)),hi=Math.ceil(lagOf(50)),ac=new Float64Array(hi+2);
  for(let L=lo;L<=hi+1;L++){let s=0;for(let i=L;i<nF;i++)s+=env[i]*env[i-L];ac[L]=s/(nF-L);}
  const t0=lagOf(115),wgt=L=>Math.exp(-0.5*Math.pow(log2(L/t0)/0.9,2));
    const sc=L=>(ac[Math.round(L)]||0)*wgt(L);
  let bestL=lo,bestS=-1;for(let L=lo;L<=hi;L++){const s=sc(L);if(s>bestS){bestS=s;bestL=L;}}
  let per=bestL;{const a=sc(bestL-1),b=sc(bestL),c=sc(bestL+1),d=a-2*b+c;if(d<0)per=bestL+0.5*(a-c)/d;}
  let bpm=fps*60/per;

  /* 3. beats: dynamic programming (Ellis), tightness 100 */
  const loc=new Float32Array(nF);for(let i=0;i<nF;i++)loc[i]=(env[i-1]||0)*0.25+env[i]*0.5+(env[i+1]||0)*0.25;
  const C=new Float64Array(nF),P=new Int32Array(nF).fill(-1),tight=100,pmin=Math.round(per/2),pmax=Math.round(2*per);
  for(let t=0;t<nF;t++){let best=-1e9,bi=-1;
    for(let tau=t-pmax;tau<=t-pmin;tau++){if(tau<0)continue;const r=Math.log((t-tau)/per),v=C[tau]-tight*r*r;if(v>best){best=v;bi=tau;}}
    C[t]=loc[t]+(bi>=0?Math.max(0,best):0);P[t]=bi>=0&&best>0?bi:-1;}
  let end=nF-1,bv=-1e9;for(let t=Math.max(0,nF-Math.round(per));t<nF;t++)if(C[t]>bv){bv=C[t];end=t;}
  const bf=[];for(let t=end;t>=0;t=P[t])bf.push(t);bf.reverse();
  /* drop beats before the music starts and after it ends */
  const eMed=median(Array.from(rms).filter(v=>v>0))||1e-9;
  while(bf.length>2&&rms[bf[0]]<eMed*0.05)bf.shift();while(bf.length>2&&rms[bf[bf.length-1]]<eMed*0.05)bf.pop();
  /* opt.beats: beats you corrected (double / half tempo) replace the tracked ones */
  const beats=opt.beats&&opt.beats.length>2?opt.beats.slice():bf.map(f=>Math.round(f*H1/sr*1000)/1000);
  if(beats.length>8){const d=[];for(let i=1;i<beats.length;i++)d.push(beats[i]-beats[i-1]);bpm=60/median(d);}
  progress(0.45,"Reading the harmony");

  /* 4. pitch classes: 11025 Hz, 4096-point frames every 512 samples (46 ms), spectral peaks folded to 36 bins */
  const y=decimate2(x),sr2=sr/2,N2=4096,H2=512,w2=hann(N2),nH=Math.floor((y.length-1)/H2)+1;
  const T36=new Float32Array(nH*36),B36=new Float32Array(nH*36),G36=new Float64Array(36);
  const kA=Math.round(40/sr2*N2),kB=Math.round(2100/sr2*N2);
  stft(y,N2,H2,w2,(f,m)=>{let mx=0;for(let k=kA;k<=kB;k++)if(m[k]>mx)mx=m[k];const thr=mx*0.02;if(mx<=0)return;
    for(let k=kA;k<=kB;k++){const v=m[k];if(v<=thr||v<=m[k-1]||v<m[k+1])continue;
      const a=Math.log(m[k-1]+1e-9),b=Math.log(v),c=Math.log(m[k+1]+1e-9),dd=a-2*b+c,p=dd<0?0.5*(a-c)/dd:0;
      const fr=(k+p)*sr2/N2,amp=Math.exp(b-0.25*(a-c)*p),mi=midiOf(fr),bin=((Math.round(mi*3)%36)+36)%36;
      if(fr>=100){T36[f*36+bin]+=amp;G36[bin]+=amp;}
      if(fr<=220)B36[f*36+bin]+=amp;}
    if(!(f%300))progress(0.45+0.3*f/nH,"Reading the harmony");});
  /* tuning: which third of a semitone carries the most energy */
  let tune=0,tb=-1;for(let s=0;s<3;s++){let e=0;for(let pc=0;pc<12;pc++)e+=G36[pc*3+s];if(e>tb){tb=e;tune=s;}}
  const fold=(A,f,out)=>{for(let pc=0;pc<12;pc++){const i=pc*3+tune;out[pc]=A[f*36+i%36]+0.5*(A[f*36+(i+35)%36]+A[f*36+(i+1)%36]);}return out;};
  const tuneCents=tune===0?0:tune===1?33:-33;

  /* 5. beat-synchronous chroma */
  const nb=beats.length,bt=beats.concat([nb?beats[nb-1]+60/bpm:dur]),cT=[],cB=[],bE=[];
  const tmp=new Float32Array(12);
  for(let i=0;i<nb;i++){const a=bt[i],b=bt[i+1],T=new Float64Array(12),Bs=new Float64Array(12);let e=0,n=0;
    const fa=Math.max(0,Math.floor(a*sr2/H2)),fb=Math.min(nH-1,Math.ceil(b*sr2/H2));
    for(let f=fa;f<fb;f++){fold(T36,f,tmp);for(let k=0;k<12;k++)T[k]+=tmp[k];fold(B36,f,tmp);for(let k=0;k<12;k++)Bs[k]+=tmp[k];n++;}
    const ra=Math.floor(a*fps),rb=Math.min(nF,Math.ceil(b*fps));for(let f=ra;f<rb;f++){e+=rms[f];}
    cT.push(T);cB.push(Bs);bE.push(e/Math.max(1,rb-ra));}

  /* 6. key */
  const prof=new Float64Array(12);for(let i=0;i<nb;i++){const s=cT[i].reduce((a,v)=>a+v,0)+cB[i].reduce((a,v)=>a+v,0)*0.5||1;for(let k=0;k<12;k++)prof[k]+=(cT[i][k]+0.5*cB[i][k])/s*bE[i];}
  const key=findKey(prof);
  progress(0.8,"Naming the chords");

  /* 7. chords */
  const Q=[["",[0,4,7],0],["m",[0,3,7],0],["7",[0,4,7,10],0.035],["m7",[0,3,7,10],0.035]];
  const W_=[1,0,0,0.9,0.9,0,0,1,0,0,0.75,0.75]; // weight by interval: root, thirds, fifth, sevenths
  const T=[];for(let r=0;r<12;r++)Q.forEach(([q,iv,pen])=>{const v=new Float64Array(12);iv.forEach(i=>{v[(r+i)%12]=W_[i];});let n=0;for(let k=0;k<12;k++)n+=v[k]*v[k];n=Math.sqrt(n);for(let k=0;k<12;k++)v[k]/=n;T.push({r,q,v,pen});});
  const dia=diatonic(key),S=T.length+1,NC=T.length;
  const eSorted=bE.slice().sort((a,b)=>a-b),eMid=eSorted[Math.floor(eSorted.length/2)]||1e-9;
  const emit=[],score=[];
  for(let i=0;i<nb;i++){const c=new Float64Array(12);let n=0;for(let k=0;k<12;k++){c[k]=Math.sqrt(cT[i][k]+0.6*cB[i][k]);n+=c[k]*c[k];}n=Math.sqrt(n)||1;for(let k=0;k<12;k++)c[k]/=n;
    let bm=0;for(let k=0;k<12;k++)if(cB[i][k]>bm)bm=cB[i][k];
    const quiet=bE[i]<eMid*0.08,row=new Float64Array(S),sr_=new Float64Array(S);
    T.forEach((t,j)=>{let s=0;for(let k=0;k<12;k++)s+=c[k]*t.v[k];s-=t.pen;if(bm>0)s+=0.08*cB[i][t.r]/bm;if(dia.has(t.r+":"+t.q))s+=0.03;sr_[j]=s;row[j]=quiet?-40:25*s;});
    sr_[NC]=quiet?1:0.35;row[NC]=quiet?0:25*0.35;emit.push(row);score.push(sr_);}
  const viterbi=pen=>{if(!nb)return [];const D=new Float64Array(S),Bk=[];let D0=emit[0].slice();
    for(let i=1;i<nb;i++){let bestJ=0;for(let j=1;j<S;j++)if(D0[j]>D0[bestJ])bestJ=j;const p=pen(i),back=new Int32Array(S);
      for(let j=0;j<S;j++){const stay=D0[j],sw=D0[bestJ]-p;if(stay>=sw){D[j]=stay+emit[i][j];back[j]=j;}else{D[j]=sw+emit[i][j];back[j]=bestJ;}}
      Bk.push(back);D0=D.slice();}
    let j=0;for(let k=1;k<S;k++)if(D0[k]>D0[j])j=k;const path=new Int32Array(nb);path[nb-1]=j;
    for(let i=nb-1;i>0;i--){j=Bk[i-1][j];path[i-1]=j;}return path;};
  /* first pass without bars, to find where bars start (changes and kick drums land on beat 1) */
  let path=viterbi(()=>2.6),bar0=0;
  const MT=opt.meter===3?3:4;
  if(opt.bar0!=null)bar0=((opt.bar0%MT)+MT)%MT;
  else{let best=-1,lfm=0;const lfAt=i=>{const f=Math.round(beats[i]*fps);let m=0;for(let d=-2;d<=2;d++)m=Math.max(m,lflux[f+d]||0);return m;};
    const lfs=beats.map((_,i)=>lfAt(i));lfm=lfs.reduce((a,v)=>a+v,0)/(lfs.length||1)||1;
    for(let o=0;o<MT;o++){let s=0;for(let i=1;i<nb;i++){if(((i-o)%MT+MT)%MT)continue;if(path[i]!==path[i-1])s+=1;s+=0.25*lfs[i]/lfm;}
      if(s>best){best=s;bar0=o;}}}
  const PEN=MT===3?[1.0,4.0,4.0]:[1.0,4.0,2.0,4.0];
  path=viterbi(i=>PEN[((i-bar0)%MT+MT)%MT]);
  /* key, second look: the chord the song keeps coming home to. Among the profile's best key, its runner-up and
     their relative/parallel keys, the one whose tonic chord fills most beats (and ends the song) wins. */
  {const cnt={};let last=null,first=null;for(let i=0;i<nb;i++){const j=path[i];if(j===NC)continue;const t=T[j],k=t.r+":"+(t.q.indexOf("m")===0?"min":"maj");cnt[k]=(cnt[k]||0)+1;last=k;if(!first)first=k;}
   const rel=k=>k.mode==="maj"?{pc:(k.pc+9)%12,mode:"min"}:{pc:(k.pc+3)%12,mode:"maj"},par=k=>({pc:k.pc,mode:k.mode==="maj"?"min":"maj"});
   const cands=[key,key.alt,rel(key),par(key),rel(key.alt)],seen={};let best=null,bs=-9;
   cands.forEach(c=>{const id=c.pc+":"+c.mode;if(seen[id])return;seen[id]=1;
     const p=[...Array(12)].map((_,i)=>prof[(i+c.pc)%12]),base=corr(p,c.mode==="maj"?KK_MAJ:KK_MIN);
     const s=base+0.6*((cnt[id]||0)/(nb||1))+(last===id?0.15:0)+(first===id?0.05:0);if(s>bs){bs=s;best=c;}});
   if(best&&(best.pc!==key.pc||best.mode!==key.mode)){key.alt={pc:key.pc,mode:key.mode};key.pc=best.pc;key.mode=best.mode;}}
  const chords=[],conf=[];
  for(let i=0;i<nb;i++){const j=path[i];if(j===NC){chords.push("N");conf.push(1);continue;}
    const t=T[j];chords.push(chordName(t.r,t.q,key));
    /* confidence: how far ahead of the next-best different chord this one is */
    let alt=-9;score[i].forEach((v,k)=>{if(k!==j&&k!==NC&&v>alt)alt=v;});conf.push(Math.max(0,Math.min(1,(score[i][j]-alt)*20+0.35)));}
  progress(1,"Done");
  const r3=v=>Math.round(v*1000)/1000;
  return {v:1,dur:r3(dur),bpm:Math.round(bpm*10)/10,beats,bar0,meter:MT,key,tune:tuneCents,chords,conf:conf.map(v=>Math.round(v*100)/100),
    energy:bE.map(v=>Math.round(v/(eSorted[eSorted.length-1]||1)*100)/100)};}
function median(a){if(!a.length)return 0;const s=a.slice().sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;}

/* ---------- melody draft for a passage ---------- */
function melody(L,R,sr,o){o=o||{};const mode=o.mode==="vocal"?"vocal":"lead",t0=o.t0||0,tuneOff=(o.tune||0)/100;
  const N=2048,H=256,w=hann(N),n=Math.min(L.length,R.length),mid=new Float32Array(n),side=new Float32Array(n);
  let pk=0;for(let i=0;i<n;i++){mid[i]=(L[i]+R[i])/2;side[i]=(L[i]-R[i])/2;pk=Math.max(pk,Math.abs(mid[i]));}
  if(pk>0)for(let i=0;i<n;i++){mid[i]/=pk;side[i]/=pk;}
  const LO=mode==="vocal"?45:50,HI=mode==="vocal"?84:91,STEP=5,NC=(HI-LO)*STEP+1; // MIDI range, 20-cent grid
  const fLo=150,/* peaks below 150 Hz are mostly the bass: leaving them out keeps the bass line from posing as the melody */fHi=5000,kA=Math.max(2,Math.floor(fLo/sr*N)),kB=Math.min(N/2-1,Math.ceil(fHi/sr*N));
  const frames=[],sideMag=[];
  if(mode==="vocal")stft(side,N,H,w,(f,m)=>{sideMag[f]=Float32Array.from(m);});
  const TOP=5;
  stft(mid,N,H,w,(f,m0)=>{let m=m0;
    if(mode==="vocal"&&sideMag[f]){m=new Float32Array(m0.length);const s=sideMag[f];for(let k=0;k<m.length;k++)m[k]=Math.max(0,m0[k]-1.2*s[k]);}
    /* spectral peaks */
    let mx=0;for(let k=kA;k<=kB;k++)if(m[k]>mx)mx=m[k];const pks=[];
    if(mx>0)for(let k=kA;k<=kB;k++){const v=m[k];if(v<mx*0.03||v<=m[k-1]||v<m[k+1])continue;
      const a=Math.log(m[k-1]+1e-9),b=Math.log(v),c=Math.log(m[k+1]+1e-9),dd=a-2*b+c,p=dd<0?0.5*(a-c)/dd:0;
      pks.push([(k+p)*sr/N,Math.exp(b-0.25*(a-c)*p)]);}
    pks.sort((p,q)=>q[1]-p[1]);pks.length=Math.min(pks.length,24);
    /* harmonic summation */
    const sal=new Float32Array(NC);
    for(const [fr,a] of pks){const amp=Math.sqrt(a);for(let h=1;h<=8;h++){const f0=fr/h,mi=midiOf(f0)-tuneOff;if(mi<LO-0.5)break;if(mi>HI+0.5)continue;
      const x=(mi-LO)*STEP,i0=Math.round(x);for(let d=-1;d<=1;d++){const i=i0+d;if(i<0||i>=NC)continue;const g=Math.exp(-0.5*Math.pow((i-x)/0.8,2));sal[i]+=amp*Math.pow(0.8,h-1)*g;}}}
    /* top candidates */
    const c=[];for(let i=1;i<NC-1;i++)if(sal[i]>0&&sal[i]>=sal[i-1]&&sal[i]>=sal[i+1])c.push([i,sal[i]]);c.sort((p,q)=>q[1]-p[1]);c.length=Math.min(c.length,TOP);
    frames.push(c);});
  /* voicing threshold from the passage itself */
  const tops=frames.map(c=>c.length?c[0][1]:0),srt=tops.slice().sort((a,b)=>a-b),mT=srt[Math.floor(srt.length*0.5)]||0,hiT=srt[Math.floor(srt.length*0.95)]||1;
  const vth=Math.max(mT*0.6,hiT*0.18);
  /* Viterbi over candidates (+ an unvoiced state) for a continuous line */
  const F=frames.length,UV=-1;let prevS=[{i:UV,s:0}],back=[];
  for(let f=0;f<F;f++){const cand=frames[f].map(([i,s])=>({i,e:Math.log(s/(vth||1e-9)+1e-6)})).concat([{i:UV,e:0}]);
    const next=[],bk=[];
    cand.forEach(cn=>{let best=-1e9,bi=0;prevS.forEach((p,pi)=>{let tr;
        if(cn.i===UV||p.i===UV)tr=(cn.i===p.i)?0:-1.2;else{const ds=Math.abs(cn.i-p.i)/STEP;tr=-0.18*ds-(ds>7?1.5:0);}
        const v=p.s+tr;if(v>best){best=v;bi=pi;}});
      next.push({i:cn.i,s:best+cn.e});bk.push(bi);});
    back.push(bk);prevS=next;}
  let j=0;prevS.forEach((p,k)=>{if(p.s>prevS[j].s)j=k;});
  const pitch=new Float32Array(F).fill(-1);let st=[];
  /* walk back: need the candidate lists to recover pitches */
  const pick=new Int32Array(F);for(let f=F-1;f>=0;f--){pick[f]=j;j=back[f][j];}
  for(let f=0;f<F;f++){const list=frames[f];const k=pick[f];pitch[f]=k<list.length?LO+list[k][0]/STEP:-1;st.push(k<list.length?list[k][1]:0);}
  /* median filter 5 */
  const pm=new Float32Array(F);for(let f=0;f<F;f++){const w5=[];for(let d=-2;d<=2;d++){const v=pitch[f+d];if(v!==undefined)w5.push(v);}w5.sort((a,b)=>a-b);pm[f]=w5[w5.length>>1];}
  /* segment into notes */
  const fs=sr/H,notes=[];let cur=null;
  const close=()=>{if(cur&&cur.n>=Math.round(0.06*fs)){notes.push({t:t0+cur.f/fs,d:cur.n/fs,m:cur.m,s:cur.s/cur.n});}cur=null;};
  /* the same pitch played twice: a dip in strength followed by a fresh attack starts a new note */
  for(let f=0;f<F;f++){const p=pm[f];if(p<0){close();continue;}const m=Math.round(p),v=st[f];
    if(cur&&cur.m===m&&cur.lo<0.6*cur.pk&&v>0.85*cur.pk&&cur.n>=Math.round(0.08*fs)){ // split at the weakest point
      const at=cur.loF;cur.n=at-cur.f;const nf={f:at,n:f-at+1,m,s:v*(f-at+1),pk:v,lo:v,loF:f};close();cur=nf;}
    else if(cur&&cur.m===m){cur.n++;cur.s+=v;if(v>cur.pk){cur.pk=v;cur.lo=v;cur.loF=f;}else if(v<cur.lo){cur.lo=v;cur.loF=f;}}
    else{close();cur={f,n:1,m,s:v,pk:v,lo:v,loF:f};}}
  close();
  /* glue the same note split by a short gap */
  const out=[];notes.forEach(nt=>{const p=out[out.length-1];if(p&&p.m===nt.m&&nt.t-(p.t+p.d)<0.04&&nt.d<0.08){p.d=nt.t+nt.d-p.t;}else out.push(nt);});
  const r3=v=>Math.round(v*1000)/1000;let smax=0;out.forEach(n=>smax=Math.max(smax,n.s));
  return {notes:out.map(n=>({t:r3(n.t),d:r3(n.d),m:n.m,s:Math.round(n.s/(smax||1)*100)/100}))};}

/* tempo fixes from the page: twice as many beats (midpoints added), or every other beat (keep = 0 or 1) */
/* drumkit(x, sr, beats, opt)   x = whole song, mono at 22050 Hz; beats = the song's beat times; opt = {bar0, meter}
   -> {sub, n, b0, grooves:[{bars:1|2, count, at:[first bar of each repeat], cells:{BD:"…",SD:"…",CH:"…",OH:"…",CY:"…"}}]}
      For Song Lab's drum metronome. Each cell string has one digit per step (meter × sub steps per bar, × bars):
      0 = no hit, 1 = ghost, 2 = normal, 3 = accent.
      sub: 4 (straight sixteenths) or 3 (triplet / shuffle feel), whichever the off-beat hits sit on.
      BD: low energy (40–150 Hz) that jumps up and dies within ~150 ms (a bass note keeps ringing).
      SD: onset flux at 1.5–5 kHz well above the song's strums and voices.
      Cymbals: onset flux at 7–11 kHz, then by how long they ring before the next one: closed hi-hat (short),
      open hi-hat (rings), crash (loud and rings half a second or more).
      Loudness of each hit against that drum's usual hit gives ghost / normal / accent.
      Bars are grouped by likeness; each group's common hits make a groove, most-played first. A groove that
      alternates two different bars is kept as a 2-bar groove. Bars with no drums are left out. */
const DK=["BD","SD","CH","OH","CY"];
function drumkit(x,sr,beats,opt,progress){progress=progress||function(){};opt=opt||{};const M=opt.meter||4,b0=opt.bar0||0;
  let pk=0;for(let i=0;i<x.length;i++){const a=Math.abs(x[i]);if(a>pk)pk=a;}const xs=pk>0&&pk!==1?Float32Array.from(x,v=>v/pk):x;
  const N=1024,H=128,fps=sr/H,w=hann(N),bin=f=>Math.max(1,Math.round(f/sr*N)),KB=[bin(40),bin(150)],MB=[bin(1500),bin(5000)],HB=[bin(7000),Math.min(N/2,bin(11000))];
  const nF=Math.floor((xs.length-1)/H)+1,EL=new Float32Array(nF),EH=new Float32Array(nF),FM=new Float32Array(nF),FH=new Float32Array(nF);let pm=0,ph=0;
  stft(xs,N,H,w,(f,m)=>{let a=0,b=0,c=0;for(let k=KB[0];k<=KB[1];k++)a+=m[k]*m[k];for(let k=MB[0];k<=MB[1];k++)b+=m[k]*m[k];for(let k=HB[0];k<=HB[1];k++)c+=m[k]*m[k];
    EL[f]=a;EH[f]=c;const vm=Math.log(1+100*b/(MB[1]-MB[0]+1)),vh=Math.log(1+100*c/(HB[1]-HB[0]+1));FM[f]=Math.max(0,vm-pm);FH[f]=Math.max(0,vh-ph);pm=vm;ph=vh;
    if(f%4000===0)progress(f/nF*.7,"Listening to the drums");});
  const avg=(A,a,b)=>{const fa=Math.max(0,Math.floor(a*fps)),fb=Math.min(nF-1,Math.ceil(b*fps));let s=0,n=0;for(let f=fa;f<=fb;f++){s+=A[f];n++;}return n?s/n:0;};
  const peak=(A,t,hw)=>{const fa=Math.max(0,Math.floor((t-hw)*fps)),fb=Math.min(nF-1,Math.ceil((t+hw)*fps));let mx=0;for(let f=fa;f<=fb;f++)if(A[f]>mx)mx=A[f];return mx;};
  const nB=beats.length,bt=i=>beats[i],be=i=>i+1<nB?beats[i+1]:beats[i]+(nB>1?beats[i]-beats[i-1]:0.5);
  /* straight or shuffle: where do the off-beat cymbal and snare hits land, half-way or two-thirds through the beat? */
  let half=0,two3=0;for(let i=0;i<nB;i++){const t=bt(i),d=be(i)-t,hw=Math.min(0.03,d*0.12);half+=peak(FH,t+d/2,hw)+peak(FM,t+d/2,hw);two3+=peak(FH,t+2*d/3,hw)+peak(FM,t+2*d/3,hw);}
  const sub=two3>half*1.25?3:4,nS=nB*sub;
  const pct=(a,p)=>{const s=Array.from(a).sort((u,v)=>u-v);return s[Math.min(s.length-1,Math.floor(p*s.length))]||0;};
  const T=new Float64Array(nS),ER=new Float32Array(nS),EK=new Float32Array(nS),EP=new Float32Array(nS),VM=new Float32Array(nS),VH=new Float32Array(nS);
  for(let i=0;i<nB;i++){const t0=bt(i),d=(be(i)-t0)/sub,hw=Math.min(0.035,d*0.45);
    for(let q=0;q<sub;q++){const t=t0+q*d,j=i*sub+q;T[j]=t;ER[j]=avg(EL,t-0.005,t+0.045);EK[j]=avg(EL,t+0.13,t+0.19);EP[j]=avg(EL,t-0.07,t-0.015);VM[j]=peak(FM,t,hw);VH[j]=peak(FH,t,hw);}}
  const hit={BD:new Float32Array(nS),SD:new Float32Array(nS),HH:new Float32Array(nS)},R=16*sub;
  const kFloor=pct(ER,.97)*.08;
  for(let j=0;j<nS;j++){const e=ER[j];if(e>kFloor&&e>=3*EK[j]&&e>=4*EP[j]&&!(j>0&&hit.BD[j-1]&&ER[j-1]>=e))hit.BD[j]=e;}
  [["SD",VM,.9,.6,.5],["HH",VH,.75,.55,.3]].forEach(([k,V,pp,share,fl])=>{const floor=pct(V,pp)*fl;
    for(let s=0;s<nS;s+=4*sub){const a=Math.max(0,s-R),e=Math.min(nS,s+4*sub+R),loc=pct(V.subarray(a,e),pp)*share;
      for(let j=s;j<Math.min(nS,s+4*sub);j++)if(V[j]>floor&&V[j]>=loc)hit[k][j]=V[j];}});
  progress(.8,"Sorting the cymbals");
  /* cymbal kind: how much of the hit is still ringing just before the next cymbal hit (or ~0.6 s later) */
  const kind=new Uint8Array(nS),hv=[];for(let j=0;j<nS;j++)if(hit.HH[j])hv.push(hit.HH[j]);const hLoud=pct(hv,.9);
  for(let j=0;j<nS;j++){if(!hit.HH[j])continue;let n=j+1;while(n<nS&&!hit.HH[n])n++;const t=T[j],gap=n<nS?T[n]-t:0.8;
    const e0=avg(EH,t,t+0.03)+1e-12,ring=avg(EH,t+Math.min(0.75*gap,0.25),t+Math.min(0.95*gap,0.3))/e0,long=avg(EH,t+0.45,t+0.6)/e0;
    kind[j]=hit.HH[j]>=hLoud&&long>=0.12&&gap>=0.4?2:ring>=0.04&&gap>=0.12?1:0;} /* 0 closed hi-hat, 1 open hi-hat, 2 crash */
  /* velocity: against the median hit of that drum */
  const lvl=(arr)=>{const v=[];for(const x of arr)if(x)v.push(x);const md=pct(v,.5)||1;return x=>!x?0:x<md*0.55?1:x>md*1.45?3:2;};
  const lb=lvl(hit.BD),ls=lvl(hit.SD),lh=lvl(hit.HH);
  const cell={BD:new Uint8Array(nS),SD:new Uint8Array(nS),CH:new Uint8Array(nS),OH:new Uint8Array(nS),CY:new Uint8Array(nS)};
  for(let j=0;j<nS;j++){cell.BD[j]=lb(hit.BD[j]);cell.SD[j]=ls(hit.SD[j]);if(hit.HH[j])cell[["CH","OH","CY"][kind[j]]][j]=lh(hit.HH[j]);}
  /* bars → grooves */
  const W=M*sub,bs=b0>0?b0-M:0,starts=[];for(let s=bs;s<nB;s+=M)starts.push(s);
  const barCells=(s,nb)=>{const o={};DK.forEach(k=>{let t="";for(let j=0;j<W*nb;j++){const q=s*sub+j;t+=q>=0&&q<nS?cell[k][q]:0;}o[k]=t;});return o;};
  const hits=c=>DK.reduce((a,k)=>a+c[k].replace(/0/g,"").length,0);
  const dist=(a,b)=>DK.reduce((d,k)=>{let x=0;for(let j=0;j<a[k].length;j++)if((a[k][j]!=="0")!==(b[k][j]!=="0"))x++;return d+x;},0);
  function group(nb,parity){const U=[];for(let u=parity;u+nb<=starts.length;u+=nb){const c=barCells(starts[u],nb);if(hits(c)>=2*nb)U.push({u,c});}
    const G=[];U.forEach(x=>{const h=hits(x.c);let best=null,bd=1e9;G.forEach(g=>{const d=dist(x.c,g.m[0].c);if(d<bd){bd=d;best=g;}});
      if(best&&bd<=Math.max(2*nb,Math.round(h*0.25)))best.m.push(x);else G.push({m:[x]});});
    G.forEach(g=>{/* consensus: a hit present in at least half of the bars, at its median loudness */
      g.cells={};DK.forEach(k=>{let t="";for(let j=0;j<W*nb;j++){const v=g.m.map(x=>+x.c[k][j]).filter(v=>v>0).sort();t+=v.length*2>=g.m.length?v[v.length>>1]:0;}g.cells[k]=t;});
      g.spread=g.m.reduce((a,x)=>a+dist(x.c,g.cells),0)/g.m.length/nb;g.count=g.m.length;g.bars=nb;g.at=g.m.map(x=>x.u);});
    G.sort((a,b)=>b.count*b.bars-a.count*a.bars);return G;}
  let G=group(1,0);
  if(G.length&&G[0].count>=4){/* 2-bar groove: does pairing bars explain the main groove much better? */
    const two=[group(2,0),group(2,1)].filter(g=>g.length).sort((a,b)=>a[0].spread-b[0].spread)[0];
    const half=(c,h)=>Object.fromEntries(DK.map(k=>[k,c[k].slice(h*W,(h+1)*W)]));
    if(two&&two[0].count>=2&&dist(half(two[0].cells,0),half(two[0].cells,1))>=3&&two[0].spread<G[0].spread*0.6&&two[0].count*2>=G[0].count*0.8)G=two.concat(G.filter(g=>g!==G[0]));}
  progress(1,"Drums read");
  return {sub,n:nB,b0:beats[0]||0,grooves:G.filter(g=>g.count>=2).slice(0,4).map(g=>({bars:g.bars,count:g.count,at:g.at,cells:g.cells}))};}
function doubleBeats(b){const o=[];for(let i=0;i<b.length;i++){o.push(b[i]);if(i+1<b.length)o.push(Math.round((b[i]+b[i+1])/2*1000)/1000);}
  if(b.length>1)o.push(Math.round((b[b.length-1]+(b[b.length-1]-b[b.length-2])/2)*1000)/1000);return o;}
function halveBeats(b,keep){return b.filter((_,i)=>i%2===(keep?1:0));}

/* ---------- worker glue ---------- */
const API={analyze,melody,drumkit,doubleBeats,halveBeats,parseChord,chordName,respell,pcName,useFlats,findKey,QUAL,SHARP,FLAT,fftFor,stft,hann,decimate2};
if(typeof module!=="undefined"&&module.exports)module.exports=API;
else if(typeof WorkerGlobalScope!=="undefined"&&root instanceof WorkerGlobalScope){
  root.onmessage=e=>{const d=e.data||{};try{
    if(d.cmd==="analyze"){const r=analyze(d.mono,d.sr,(p,msg)=>root.postMessage({id:d.id,progress:p,msg}),d.opt);root.postMessage({id:d.id,ok:true,result:r});}
    else if(d.cmd==="drumkit"){root.postMessage({id:d.id,ok:true,result:drumkit(d.mono,d.sr,d.beats,d.opt,(p,msg)=>root.postMessage({id:d.id,progress:p,msg}))});}
    else if(d.cmd==="melody"){root.postMessage({id:d.id,ok:true,result:melody(d.L,d.R,d.sr,d.opts)});}
  }catch(err){root.postMessage({id:d.id,ok:false,error:String(err&&err.message||err)});}};}
else root.SongDSP=API;
})(typeof self!=="undefined"?self:this);
