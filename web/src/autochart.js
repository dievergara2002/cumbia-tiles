// =====================================================================
// Fichas automáticas en el celular (respaldo cuando un tema todavía no
// tiene fichas hechas en el PC). Detecta el pulso con un análisis de
// ataques (flujo espectral) + seguimiento de pulsos por programación
// dinámica, y arma fichas en una grilla de semicorcheas.
// Devuelve fichas en el formato de chart.js.
// =====================================================================
function makeFFT(N){
  var lv = Math.round(Math.log2(N)), rev = new Uint32Array(N);
  for (var i=0;i<N;i++){ var r=0,x=i; for (var j=0;j<lv;j++){ r=(r<<1)|(x&1); x>>=1; } rev[i]=r; }
  var co=new Float32Array(N/2), si=new Float32Array(N/2);
  for (var k=0;k<N/2;k++){ co[k]=Math.cos(2*Math.PI*k/N); si[k]=Math.sin(2*Math.PI*k/N); }
  return function(re,im){
    for (var i=0;i<N;i++){ var j=rev[i]; if (j>i){ var t=re[i]; re[i]=re[j]; re[j]=t; t=im[i]; im[i]=im[j]; im[j]=t; } }
    for (var size=2; size<=N; size<<=1){
      var half=size>>1, step=N/size;
      for (var s=0;s<N;s+=size){
        for (var a=0,k=0;a<half;a++,k+=step){
          var l=s+a+half, tr=re[l]*co[k]+im[l]*si[k], ti=-re[l]*si[k]+im[l]*co[k];
          re[l]=re[s+a]-tr; im[l]=im[s+a]-ti; re[s+a]+=tr; im[s+a]+=ti;
        }
      }
    }
  };
}
function median(a){ if(!a.length) return 0; var b=Array.from(a).sort(function(x,y){return x-y;}); return b[b.length>>1]; }
function pct(sorted,p){ if(!sorted.length) return Infinity; if(p>=1) return Infinity; return sorted[Math.min(sorted.length-1,Math.floor(p*sorted.length))]; }
function rng(seed){ var s=seed>>>0; return function(){ s=(s+0x6D2B79F5)>>>0; var t=s; t=Math.imul(t^(t>>>15),t|1); t^=t+Math.imul(t^(t>>>7),t|61); return ((t^(t>>>14))>>>0)/4294967296; }; }

export async function analyze(chans, sr, onProg){
  var tick=function(){ return new Promise(function(r){ setTimeout(r,0); }); };
  var ds = sr>32000 ? 2 : 1, fs = sr/ds;
  var c0=chans[0], c1=chans[1]||chans[0], n=Math.floor(c0.length/ds);
  var mono=new Float32Array(n);
  for (var i=0;i<n;i++){ var s=0,b=i*ds; for (var k=0;k<ds;k++) s+=c0[b+k]+c1[b+k]; mono[i]=s/(2*ds); }
  var N=1024, hop=256, fps=fs/hop, nb=N/2;
  var F=Math.max(16, Math.floor((n-N)/hop)+1);
  var fft=makeFFT(N), win=new Float32Array(N);
  for (i=0;i<N;i++) win[i]=0.5-0.5*Math.cos(2*Math.PI*i/N);
  var binHz=fs/N, kLo=Math.max(2,Math.round(180/binHz)), kHi=Math.round(2500/binHz);
  var re=new Float32Array(N), im=new Float32Array(N), prev=new Float32Array(nb);
  var flux=new Float32Array(F), fLo=new Float32Array(F);
  for (var f=0; f<F; f++){
    var o=f*hop;
    for (i=0;i<N;i++){ var v=o+i<n?mono[o+i]:0; re[i]=v*win[i]; im[i]=0; }
    fft(re,im);
    var tot=0, lo=0;
    for (k=1;k<nb;k++){
      var m=Math.log1p(10*Math.sqrt(re[k]*re[k]+im[k]*im[k])), d=m-prev[k]; prev[k]=m;
      if (d>0){ tot+=d; if (k<=kLo) lo+=d; }
    }
    if (f===0){ tot=0; lo=0; }
    flux[f]=tot; fLo[f]=lo;
    if ((f&2047)===0){ if(onProg) onProg(0.03+0.8*f/F); await tick(); }
  }
  // envolvente de ataques: suavizado + quitar media local
  var env=new Float32Array(F);
  for (f=0;f<F;f++) env[f]=0.25*(flux[f-1]||0)+0.5*flux[f]+0.25*(flux[f+1]||0);
  var W=Math.max(2,Math.round(fps*0.4)), cum=new Float64Array(F+1);
  for (f=0;f<F;f++) cum[f+1]=cum[f]+env[f];
  var od=new Float32Array(F), sq=0;
  for (f=0;f<F;f++){ var a0=Math.max(0,f-W), a1=Math.min(F,f+W+1); var mu=(cum[a1]-cum[a0])/(a1-a0); od[f]=Math.max(0,env[f]-mu); sq+=od[f]*od[f]; }
  var sd=Math.sqrt(sq/F)||1;
  for (f=0;f<F;f++) od[f]/=sd;
  if(onProg) onProg(0.86); await tick();

  // tempo por autocorrelación (sesgado hacia ~105 BPM)
  var mean=0; for (f=0;f<F;f++) mean+=od[f]; mean/=F;
  var minL=Math.floor(fps*60/185), maxL=Math.min(F-2,Math.ceil(fps*60/68)), ac=new Float32Array(maxL+2), best=-Infinity, bl=minL;
  for (var L=minL; L<=maxL+1 && L<F; L++){
    var sum=0; for (var t=0;t+L<F;t++) sum+=(od[t]-mean)*(od[t+L]-mean);
    ac[L]=sum/(F-L);
    if (L<=maxL){ var bpmL=60*fps/L, w=Math.exp(-0.5*Math.pow(Math.log2(bpmL/105)/0.75,2)); if (ac[L]*w>best){ best=ac[L]*w; bl=L; } }
  }
  var period=bl;
  if (bl>minL && bl<maxL){ var A=ac[bl-1],B=ac[bl],C=ac[bl+1],den=A-2*B+C; if(den<0) period=bl+Math.max(-0.5,Math.min(0.5,0.5*(A-C)/den)); }
  var bpm=60*fps/period;
  while (bpm>165){ period*=2; bpm/=2; }
  while (bpm<72){ period/=2; bpm*=2; }

  // seguimiento de pulsos (programación dinámica, tipo Ellis)
  var sg=Math.max(1,period/32), gr=Math.ceil(3*sg), ker=[], ks=0;
  for (i=-gr;i<=gr;i++){ var g=Math.exp(-0.5*(i/sg)*(i/sg)); ker.push(g); ks+=g; }
  var ls=new Float32Array(F);
  for (f=0;f<F;f++){ var acc=0; for (i=-gr;i<=gr;i++){ var q=f+i; if(q>=0&&q<F) acc+=od[q]*ker[i+gr]; } ls[f]=acc/ks; }
  var cs=new Float32Array(F), bk=new Int32Array(F).fill(-1), pLo=Math.round(period/2), pHi=Math.round(period*2);
  for (t=0;t<F;t++){
    var bb=-Infinity, arg=-1;
    for (var p=Math.max(0,t-pHi); p<=t-pLo; p++){ var rr=Math.log((t-p)/period), sc=cs[p]-100*rr*rr; if (sc>bb){ bb=sc; arg=p; } }
    if (arg>=0){ cs[t]=ls[t]+bb; bk[t]=arg; } else cs[t]=ls[t];
  }
  var maxima=[]; for (t=1;t<F-1;t++) if (cs[t]>cs[t-1]&&cs[t]>=cs[t+1]) maxima.push(t);
  var medMax=median(maxima.map(function(x){return cs[x];})), end=F-1;
  for (i=maxima.length-1;i>=0;i--) if (cs[maxima[i]]>0.5*medMax){ end=maxima[i]; break; }
  var beats=[]; t=end; while (t>=0){ beats.push(t); t=bk[t]; } beats.reverse();
  // recortar pulsos flojos de los extremos (silencios)
  var half=Math.max(1,Math.round(period/2));
  var around=function(fr){ var s2=0,c2=0; for (var j=fr-half;j<=fr+half;j++) if(j>=0&&j<F){ s2+=od[j]; c2++; } return c2?s2/c2:0; };
  var bv=beats.map(around), thr=0.3*median(bv), a=0, z=beats.length-1;
  while (a<z && bv[a]<thr) a++;
  while (z>a && bv[z]<thr) z--;
  beats=beats.slice(a,z+1);
  if (beats.length<4){ beats=[]; for (var fr=0; fr<F; fr+=period) beats.push(Math.round(fr)); }

  var tOf=function(fr){ return (fr*hop+N/2)/fs; };
  // relación graves/total para mandar golpes graves a la izquierda
  var fl=[]; for (f=0;f<F;f++) if (flux[f]>0) fl.push(fLo[f]/flux[f]);
  var medLR=median(fl)||1e-3;
  var grid=[];
  for (i=0;i<beats.length;i++){
    var b0=beats[i], b1=i+1<beats.length?beats[i+1]:b0+period;
    for (k=0;k<4;k++){
      if (i===beats.length-1 && k>0) break;
      var pos=b0+(b1-b0)*k/4, c=Math.round(pos), mx=0, at=c;
      for (var j2=-2;j2<=2;j2++){ var q2=c+j2; if(q2>=0&&q2<F&&od[q2]>mx){ mx=od[q2]; at=q2; } }
      var lr=flux[at]>0 ? Math.log2((fLo[at]/flux[at]+1e-6)/medLR) : 0;
      grid.push({t:tOf(pos), b:i+k/4, kind:k===0?0:(k===2?1:2), s:mx, lr:lr});
    }
  }
  var h=2166136261>>>0, mix=function(x){ h^=x&0xffff; h=Math.imul(h,16777619)>>>0; };
  mix(Math.round(n/fs*100)); mix(F); for (i=0;i<64;i++) mix(Math.round(od[Math.floor(i*F/64)]*100));
  if(onProg) onProg(1);
  return {bpm:bpm, beatPeriod:period/fps, beatTimes:beats.map(tOf), grid:grid, dur:n/fs, seed:h};
}

const DIFF = [
  { beat: 0.30, e8: 0.90, e16: 2,    minGap: 0.30,  dbl: 2 },
  { beat: 0.15, e8: 0.50, e16: 0.94, minGap: 0.19,  dbl: 0.97 },
  { beat: 0.05, e8: 0.25, e16: 0.68, minGap: 0.125, dbl: 0.92 },
];

export function buildChart(an, diff, kind = 'solo') {
  const D = DIFF[diff], byK = [[], [], []];
  an.grid.forEach((g) => byK[g.kind].push(g.s));
  byK.forEach((a) => a.sort((x, y) => x - y));
  const thr = [pct(byK[0], D.beat), pct(byK[1], D.e8), pct(byK[2], D.e16)];
  const floor = 0.25 * (byK[0][byK[0].length >> 1] || 0), dblThr = pct(byK[0], D.dbl);
  const out = [];
  for (const g of an.grid) {
    if (g.s < thr[g.kind] || g.s < floor) continue;
    const last = out[out.length - 1];
    if (!last || g.t - last.t >= D.minGap) out.push(g);
    else if (g.kind < last.kind || (g.kind === last.kind && g.s > last.s * 1.2)) {
      const b4 = out[out.length - 2];
      if (!b4 || g.t - b4.t >= D.minGap) out[out.length - 1] = g;
    }
  }
  const R = rng(an.seed + diff * 7919);
  const notes = [];
  let prev = -1, prev2 = -1, prevT = -9;
  for (let i = 0; i < out.length; i++) {
    const g = out[i];
    let opts = [0, 1, 2, 3].filter((l) => l !== prev);
    if (g.t - prevT < 0.3) { const o2 = opts.filter((l) => l !== prev2); if (o2.length) opts = o2; }
    const wts = opts.map((l) => ((g.lr > 0.4 && l < 2) || (g.lr < -0.4 && l >= 2) ? 2.4 : 1));
    let r = R() * wts.reduce((x, y) => x + y, 0), lane = opts[0];
    for (let j = 0; j < opts.length; j++) { r -= wts[j]; if (r <= 0) { lane = opts[j]; break; } }
    const note = { b: g.b, l: lane, d: 0, s: g.s };
    notes.push(note);
    const nx = out[i + 1];
    if (g.kind === 0 && g.s >= dblThr && g.t - prevT >= 0.25 && (!nx || nx.t - g.t >= 0.25)) {
      const o3 = [0, 1, 2, 3].filter((l) => l !== lane && l !== prev);
      notes.push({ b: g.b, l: o3[Math.floor(R() * o3.length)], d: 0, s: g.s, dbl: true });
      note.dbl = true;
    }
    prev2 = prev; prev = lane; prevT = g.t;
  }
  // fichas largas en los huecos: se sostienen hasta un pulso antes de la siguiente
  const sMed = median(notes.map((x) => x.s));
  for (let i = 0; i < notes.length - 1; i++) {
    const n = notes[i];
    if (n.dbl) continue;
    const gap = notes[i + 1].b - n.b;
    if (gap >= 2 && n.s >= sMed * 0.8 && R() < 0.75) n.d = Math.min(4, gap - 1);
  }
  return {
    format: 1, kind, difficulty: diff, auto: true,
    tempo: { bpm: Math.round(an.bpm * 100) / 100, beats: an.beatTimes.map((t) => Math.round(t * 1e4) / 1e4) },
    notes: notes.map(({ b, l, d }) => ({ b, l, d })),
  };
}

// Analiza un AudioBuffer completo
export function analyzeBuffer(buf, onProg) {
  const ch = [buf.getChannelData(0)];
  if (buf.numberOfChannels > 1) ch.push(buf.getChannelData(1));
  return analyze(ch, buf.sampleRate, onProg);
}
