// =====================================================================
// Fichas automáticas en el celular (respaldo cuando un tema todavía no
// tiene fichas hechas en el PC). Detecta el pulso con un análisis de
// ataques (flujo espectral) + seguimiento de pulsos por programación
// dinámica, y arma fichas en una grilla de semicorcheas:
//  - van en los golpes que más fuerte suenan y en el patrón que se repite (con
//    preferencia por el de la cumbia: "chun, taca" = pulso, corchea, semicorchea);
//  - los sonidos largos (teclado) salen como fichas largas;
//  - el carril sigue la melodía: si la nota sube, la ficha va más a la derecha;
//  - las partes de la canción que se repiten usan las mismas fichas, y las
//    partes con más fuerza llevan más fichas que las tranquilas.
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
// Sorteo de carriles que se usaba antes (hasta v1.4.0)
// function rng(seed){ var s=seed>>>0; return function(){ s=(s+0x6D2B79F5)>>>0; var t=s; t=Math.imul(t^(t>>>15),t|1); t^=t+Math.imul(t^(t>>>7),t|61); return ((t^(t>>>14))>>>0)/4294967296; }; }

// Devuelve una función cuadro → período del pulso (en cuadros) en esa parte del tema
function localPeriods(od, mean, F, fps, period){
  var win=Math.round(12*fps), hop=Math.round(3*fps);
  if (F<win*1.5) return function(){ return period; };
  var lo=Math.round(fps*60/165), hi=Math.round(fps*60/72), n=hi-lo+1, W=Math.floor((F-win)/hop)+1;
  var score=new Float32Array(W*n), from=new Int16Array(W*n), acc=new Float32Array(W*n);
  for (var w=0;w<W;w++){
    var a=w*hop, e=1e-9, mx=1e-9;
    for (var t=a;t<a+win;t++) e+=(od[t]-mean)*(od[t]-mean);
    for (var L=lo;L<=hi;L++){
      // el pulso y también el doble (2 pulsos): así no gana un período que calza por casualidad
      var s1=0,s2=0; for (t=a;t<a+win-L;t++) s1+=(od[t]-mean)*(od[t+L]-mean);
      for (t=a;t<a+win-2*L;t++) s2+=(od[t]-mean)*(od[t+2*L]-mean);
      var pr=Math.log2(L/period); // se prefiere la velocidad general del tema, para no pasar al doble o a la mitad
      var v=Math.max(0,(s1/(win-L)+0.6*s2/(win-2*L))/(e/win))*Math.exp(-0.5*pr*pr/0.09);
      score[w*n+L-lo]=v; if (v>mx) mx=v;
    }
    for (L=0;L<n;L++) score[w*n+L]/=mx;
  }
  for (w=0;w<W;w++) for (L=0;L<n;L++){
    var best=w?-Infinity:0, arg=L;
    if (w) for (var q=0;q<n;q++){ var d=Math.abs(Math.log2((L+lo)/(q+lo))), c=acc[(w-1)*n+q]-Math.min(0.9,d*12); if (c>best){ best=c; arg=q; } }
    acc[w*n+L]=best+score[w*n+L]; from[w*n+L]=arg;
  }
  var path=new Float32Array(W), k=0;
  for (L=1;L<n;L++) if (acc[(W-1)*n+L]>acc[(W-1)*n+k]) k=L;
  for (w=W-1;w>=0;w--){
    var A=k>0?score[w*n+k-1]:0, B=score[w*n+k], C=k<n-1?score[w*n+k+1]:0, den=A-2*B+C;
    path[w]=k+lo+(den<0?Math.max(-0.5,Math.min(0.5,0.5*(A-C)/den)):0);
    k=from[w*n+k];
  }
  return function(f){ return path[Math.max(0,Math.min(W-1,Math.round((f-win/2)/hop)))]; };
}

// Segundos que dura el sonido con tono que parte en el cuadro `at` (0 = no parte ninguno, como en un golpe).
// Toma los tonos que más crecieron con el ataque y mira hasta cuándo siguen sonando sin volver a atacar.
function sustain(ton, tN, F, at, fps, kMel){
  var f0=at+Math.round(0.05*fps), fb=Math.max(0,at-4), best=0, tops=[];
  if (f0>=F) return 0;
  var A=f0*tN, B=fb*tN, mx=0;
  for (var k=1;k<tN-1;k++) if (ton[A+k]>mx) mx=ton[A+k];
  for (k=1;k<tN-1;k++){
    var m=ton[A+k];
    if (m>=ton[A+k-1] && m>ton[A+k+1] && m>0.35*mx && m>2*Math.max(ton[B+k-1],ton[B+k],ton[B+k+1])) tops.push([m,k]);
  }
  tops.sort(function(x,y){ return y[0]-x[0]; });
  // si entró una nota de la melodía, se sigue solo esa (antes, la que más durara de las 3 más fuertes)
  if (kMel>=0) tops=[[ton[A+kMel],kMel]];
  for (var q=0;q<Math.min(3,tops.length);q++){
    var k0=tops[q][1], ref=tops[q][0], f=f0, bad=0, last=[], gone=Math.round(0.18*fps);
    for (;f<F;f++){
      var o=f*tN+k0, v=Math.max(ton[o-1],ton[o],ton[o+1]);
      // se compara con el promedio de los últimos ~100 ms, para que los golpes que suenan encima no molesten
      last.push(v); if (last.length>18) last.shift();
      var hf=last.length>>1, m1=0, m2=0;
      for (var z=0;z<hf;z++){ m1+=last[z]; m2+=last[last.length-1-z]; }
      // dejó de sonar, o ya no sobresale de lo que tiene al lado (es ruido)
      var side=0.5*((k0>4?ton[o-4]:0)+(k0<tN-5?ton[o+4]:0));
      if (v<0.3*ref || v<1.5*side) { if (++bad>gone) break; } else bad=0;
      if (last.length===18 && m2>2*m1 && m2>0.6*ref*hf) break; // volvieron a tocar la misma nota
    }
    best=Math.max(best,(f-bad-at)/fps);
  }
  return best;
}

// Nota de la melodía que parte en el cuadro `at`: s = qué tan fuerte entra, p = altura en semitonos
// (null = no entra ninguna nota, solo golpes). Suma los armónicos para no confundirse de octava.
function melody(ton, tN, tLo, F, at, fps){
  var f0=Math.min(F-1,at+Math.round(0.045*fps)), A=f0*tN;
  // lo que ya venía sonando en esa zona un momento antes (promedio de 4 cuadros, para que el vibrato no engañe)
  var was=function(k){ var sum=0; for (var q=0;q<4;q++){ var o=Math.max(0,at-3-2*q)*tN+k; sum+=Math.max(ton[o-1],ton[o],ton[o+1]); } return sum/4; };
  var rise=new Float32Array(tN), mean=0;
  for (var k=1;k<tN-1;k++){
    var m=ton[A+k];
    if (m>=ton[A+k-1] && m>ton[A+k+1]) rise[k]=Math.max(0,m-1.5*was(k));
    mean+=m;
  }
  mean/=tN;
  var best=0, bk=-1, top=Math.min(tN-1,Math.round(1400/250*tLo)-tLo);
  for (k=1;k<top;k++){
    if (rise[k]<3*mean) continue; // tiene que sobresalir como nota, no como ruido
    var sum=rise[k];
    for (var h=2;h<=4;h++){ var kh=h*(k+tLo)-tLo, r=0; for (var j=-1;j<=1;j++) if (kh+j<tN) r=Math.max(r,rise[kh+j]||0); sum+=r/h; }
    if (sum>best){ best=sum; bk=k; }
  }
  if (bk<0) return {s:0,p:null,k:-1};
  var a=ton[A+bk-1], b=ton[A+bk], c=ton[A+bk+1], den=a-2*b+c, off=den<0?Math.max(-0.5,Math.min(0.5,0.5*(a-c)/den)):0;
  return {s:best, p:12*Math.log2(bk+tLo+off), k:bk};
}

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
  // volumen de cada cuadro y zona del teclado (250 a 2600 Hz) para buscar sonidos largos
  var vol=new Float32Array(F), tLo=Math.round(250/binHz), tN=Math.round(2600/binHz)-tLo, ton=new Float32Array(F*tN);
  for (var f=0; f<F; f++){
    var o=f*hop;
    for (i=0;i<N;i++){ var v=o+i<n?mono[o+i]:0; re[i]=v*win[i]; im[i]=0; }
    fft(re,im);
    var tot=0, lo=0, en=0;
    for (k=1;k<nb;k++){
      var mag=Math.sqrt(re[k]*re[k]+im[k]*im[k]); en+=mag*mag;
      if (k>=tLo && k<tLo+tN) ton[f*tN+k-tLo]=mag;
      var m=Math.log1p(10*mag), d=m-prev[k]; prev[k]=m;
      if (d>0){ tot+=d; if (k<=kLo) lo+=d; }
    }
    if (f===0){ tot=0; lo=0; }
    flux[f]=tot; fLo[f]=lo; vol[f]=Math.sqrt(en);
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

  // Tempo de cada momento, para los enganchados (varias canciones con distinta velocidad). Se mide en ventanas
  // de 12 s cada 3 s y se elige el camino que mejor calza sin saltar de velocidad a cada rato.
  var perAt=localPeriods(od,mean,F,fps,period);

  // seguimiento de pulsos (programación dinámica, tipo Ellis)
  var sg=Math.max(1,period/32), gr=Math.ceil(3*sg), ker=[], ks=0;
  for (i=-gr;i<=gr;i++){ var g=Math.exp(-0.5*(i/sg)*(i/sg)); ker.push(g); ks+=g; }
  var ls=new Float32Array(F);
  // El bombo y el bajo marcan el pulso: sin esto, un güiro fuerte a contratiempo corría los pulsos medio lugar
  var lowOn=new Float32Array(F), lq=0, cumL=new Float64Array(F+1);
  for (f=0;f<F;f++) cumL[f+1]=cumL[f]+fLo[f];
  for (f=0;f<F;f++){ a0=Math.max(0,f-W); a1=Math.min(F,f+W+1); lowOn[f]=Math.max(0,fLo[f]-(cumL[a1]-cumL[a0])/(a1-a0)); lq+=lowOn[f]*lowOn[f]; }
  var lsd=Math.sqrt(lq/F)||1;
  // antes: acc+=od[q]*ker[i+gr]
  for (f=0;f<F;f++){ var acc=0; for (i=-gr;i<=gr;i++){ var q=f+i; if(q>=0&&q<F) acc+=(od[q]+2*lowOn[q]/lsd)*ker[i+gr]; } ls[f]=acc/ks; }
  var cs=new Float32Array(F), bk=new Int32Array(F).fill(-1); // antes un solo período para todo el tema
  for (t=0;t<F;t++){
    var bb=-Infinity, arg=-1, per=perAt(t), pLo=Math.round(per/2), pHi=Math.round(per*2);
    for (var p=Math.max(0,t-pHi); p<=t-pLo; p++){ var rr=Math.log((t-p)/per), sc=cs[p]-100*rr*rr; if (sc>bb){ bb=sc; arg=p; } }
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
  // Dónde caen de verdad las 3 semicorcheas de cada pulso. En la cumbia no van parejas: el güiro y el teclado se
  // adelantan (en un tema real caían en 0,42 y 0,71 del pulso, no en 0,5 y 0,75) y las fichas quedaban corridas.
  // Se mira qué momento del pulso se repite más en los 12 pulsos de cada lado. Va en 1/48 de pulso.
  var PH=48, phase=new Float32Array(beats.length*PH);
  for (i=0;i+1<beats.length;i++) for (k=0;k<PH;k++){
    var x0=beats[i]+(beats[i+1]-beats[i])*k/PH, xi=Math.floor(x0);
    phase[i*PH+k]=Math.min(4,(od[xi]||0)*(1-x0+xi)+(od[xi+1]||0)*(x0-xi)); // con tope, para que un golpazo no mande solo
  }
  var swing=function(i,k,a,b){ // busca entre a y b (en 1/48 de pulso)
    var mid=k*PH/4, tot=0, best=-1, arg=mid, sum=new Float32Array(PH);
    for (var q=Math.max(0,i-12);q<=Math.min(beats.length-2,i+12);q++) for (var z=a-1;z<=b+1;z++) sum[z]+=phase[q*PH+z];
    for (z=a;z<=b;z++){ var v=sum[z-1]+2*sum[z]+sum[z+1]; tot+=v; if (v>best){ best=v; arg=z; } }
    // en el borde no vale: es la cola del golpe de al lado
    return best>1.4*tot/(b-a+1) && arg>a && arg<b ? arg : Math.max(a,Math.min(b,mid)); // si no hay un momento claro, queda pareja
  };
  var grid=[];
  for (i=0;i<beats.length;i++){
    var b0=beats[i], b1=i+1<beats.length?beats[i+1]:b0+period;
    var s2=swing(i,2,18,30), sws=[0, swing(i,1,6,s2-6), s2, swing(i,3,Math.max(30,s2+7),43)];
    for (k=0;k<4;k++){
      if (i===beats.length-1 && k>0) break;
      var sw=sws[k]/PH, pos=b0+(b1-b0)*sw, /* antes *k/4 */ c=Math.round(pos), mx=0, at=c;
      for (var j2=-2;j2<=2;j2++){ var q2=c+j2; if(q2>=0&&q2<F&&od[q2]>mx){ mx=od[q2]; at=q2; } }
      var lr=flux[at]>0 ? Math.log2((fLo[at]/flux[at]+1e-6)/medLR) : 0;
      // cuánto sube el volumen con este golpe
      var v0=Infinity, v1=0;
      for (j2=1;j2<=4;j2++) if (at-j2>=0) v0=Math.min(v0,vol[at-j2]);
      for (j2=0;j2<=3;j2++) if (at+j2<F) v1=Math.max(v1,vol[at+j2]);
      var ml=melody(ton,tN,tLo,F,at,fps);
      grid.push({t:tOf(pos), mel:ml.s, pit:ml.p, b:i+Math.round(sw*1e4)/1e4, kind:k===0?0:(k===2?1:2), s:mx, lr:lr, up:v0<Infinity?Math.max(0,v1-v0):0, sus:sustain(ton,tN,F,at,fps,ml.k), bp:(b1-b0)/fps});
    }
  }
  var h=2166136261>>>0, mix=function(x){ h^=x&0xffff; h=Math.imul(h,16777619)>>>0; };
  mix(Math.round(n/fs*100)); mix(F); for (i=0;i<64;i++) mix(Math.round(od[Math.floor(i*F/64)]*100));
  if(onProg) onProg(1);
  return {bpm:bpm, beatPeriod:period/fps, beatTimes:beats.map(tOf), grid:grid, dur:n/fs, seed:h};
}

// perBeat = fichas por pulso que se buscan; sing = cuánto puede crecer si el teclado o la voz tienen más notas;
// off16 = cuánto se evitan las semicorcheas sueltas, para que las dificultades bajas vayan en pulsos y corcheas;
// run = cuántas fichas rápidas (a menos de 0,2 s) pueden venir seguidas; minGap = segundos mínimos entre fichas;
// dbl = qué tan fuerte tiene que ser un golpe para salir doble (y dblGap = segundos libres a cada lado); hold = pulsos mínimos de una larga;
// inHold = segundos entre fichas mientras se mantiene una larga (Infinity = ninguna)
const DIFF = [
  { perBeat: 1, sing: 1.1, run: 1, off16: 0.6, minGap: 0.30, dbl: 2, dblGap: 0.25, hold: 1, inHold: Infinity },
  { perBeat: 2.1, sing: 1.25, run: 3, off16: 0.1, minGap: 0.14, dbl: 0.92, dblGap: 0.25, hold: 1, inHold: 0.4 },
  { perBeat: 3.9, sing: 1.1, run: 16, off16: 0, minGap: 0.11, dbl: 0.4, dblGap: 0.15, hold: 1, inHold: 0.25 },
];
// Hasta v1.9.1 (Diego pidió más fichas en Villera, algunas más en Movida y Tranqui igual):
//   { perBeat: 1.65, sing: 1.25, run: 2, off16: 0.1, minGap: 0.14, dbl: 0.97, hold: 1, inHold: 0.45 },
//   { perBeat: 3.1, sing: 1.35, run: 8, off16: 0, minGap: 0.125, dbl: 0.92, hold: 1, inHold: 0.35 },
// Hasta v1.5.0 perBeat era 0.95 / 1.8 / 2.7.
// Antes se elegía por percentil de cada posición (negra, corchea, semicorchea), sin mirar el patrón:
//   { beat: 0.30, e8: 0.90, e16: 2,    minGap: 0.30,  dbl: 2 },
//   { beat: 0.15, e8: 0.50, e16: 0.94, minGap: 0.19,  dbl: 0.97 },
//   { beat: 0.05, e8: 0.25, e16: 0.68, minGap: 0.125, dbl: 0.92 },

const CUMBIA = [1, 0, 0.6, 0.6]; // güiro: pulso, corchea y la semicorchea que lleva al pulso siguiente

const BAR = 16; // semicorcheas por bloque (4 pulsos)

// Nota de cada posición de la grilla: lo fuerte que suena ahí (golpe + melodía) + lo fuerte que suena siempre
// esa posición del patrón (2 pulsos) en los compases de alrededor. Así el ritmo se mantiene parejo.
function scoreGrid(grid) {
  const norm = (k) => { const a = grid.map((g) => g[k]).filter((v) => v > 0).sort((x, y) => x - y); return a[Math.floor(a.length * 0.85)] || 1; };
  const nS = norm('s'), nU = norm('up'), nM = norm('mel');
  // La melodía se mide contra lo que suena cerca (16 pulsos para cada lado): así un teclado suave, o una
  // canción sin cantante, también manda. Antes se medía contra todo el tema (nM).
  const near = [];
  for (let i = 0; i < grid.length; i += BAR) {
    const a = grid.slice(Math.max(0, i - 64), i + BAR + 64).map((g) => g.mel).filter((v) => v > 0).sort((x, y) => x - y);
    near.push(Math.max(0.15 * nM, a[Math.floor(a.length * 0.7)] || nM));
  }
  const mel = grid.map((g, i) => Math.min(1.5, g.mel / near[Math.floor(i / BAR)]));
  const s = grid.map((g, i) => 0.4 * Math.min(1.5, g.s / nS) + 0.35 * Math.min(1.5, g.up / nU) + 0.25 * mel[i]);
  // el pulso detectado puede venir corrido: se prueba el patrón de cumbia en sus 4 posiciones
  const fold = [0, 0, 0, 0];
  s.forEach((v, i) => { fold[i % 4] += v; });
  const fit = [0, 1, 2, 3].map((r) => CUMBIA.reduce((m, c, k) => m + c * fold[(k + r) % 4], 0));
  const rot = fit.indexOf(Math.max(...fit));
  const P = 8, REACH = 4; // 8 semicorcheas = 2 pulsos; 4 repeticiones para cada lado
  return grid.map((g, i) => {
    let sum = 0, n = 0;
    for (let r = -REACH; r <= REACH; r++) { const v = s[i + r * P]; if (v !== undefined) { sum += v; n++; } }
    return { ...g, i, s: s[i], raw: s[i], mel: mel[i], // raw = lo que suena justo ahí (s después se promedia)
      score: 0.5 * s[i] + 0.5 * (sum / n) + 0.12 * CUMBIA[(i - rot + 4) % 4] + 0.45 * Math.min(1, mel[i]) };
  });
}

// Junta los bloques que suenan igual. A cada grupo se le promedia lo que suena, así la misma parte de la
// canción da siempre las mismas fichas (y un bloque con ruido no se sale del molde).
function groupBars(grid) {
  const bars = [];
  for (let i = 0; i < grid.length; i += BAR) bars.push(grid.slice(i, i + BAR));
  const feat = (bar) => {
    const v = new Float32Array(BAR * 13);
    bar.forEach((g, k) => { v[k * 13] = g.s; if (g.pit !== null) v[k * 13 + 1 + ((Math.round(g.pit) % 12) + 12) % 12] = g.mel; });
    let q = 0; for (const x of v) q += x * x;
    q = Math.sqrt(q) || 1; return v.map((x) => x / q);
  };
  const groups = [];
  for (const bar of bars) {
    const f = feat(bar);
    let best = null, sim = 0.9;
    if (bar.length === BAR) for (const gr of groups) { let d = 0; for (let k = 0; k < f.length; k++) d += f[k] * gr.f[k]; if (d > sim) { sim = d; best = gr; } }
    if (best) best.bars.push(bar); else groups.push({ f, bars: [bar] });
  }
  const out = [];
  for (const gr of groups) {
    for (let k = 0; k < gr.bars[0].length; k++) {
      const all = gr.bars.map((b) => b[k]), avg = (key) => all.reduce((m, g) => m + g[key], 0) / all.length;
      const pits = all.filter((g) => g.pit !== null).map((g) => g.pit);
      const same = { s: avg('s'), mel: avg('mel'), score: avg('score'), lr: avg('lr'), sus: median(all.map((g) => g.sus)),
        pit: pits.length * 2 > all.length ? median(pits) : null };
      for (const g of all) out[g.i] = { ...g, ...same };
    }
  }
  return out;
}

// Figuras que salen como ficha larga, en pulsos: negra, negra con punto, blanca, blanca con punto y redonda.
// Las corcheas y semicorcheas son un toque.
const FIGURES = [4, 3, 2, 1.5, 1];
// La figura más larga que cabe en lo que dura el sonido (se perdona que lo suelten un poco antes)
const figure = (beats) => FIGURES.find((d) => beats >= d - 0.18) || 0;

// Sonidos largos → fichas largas, una a la vez
function findHolds(grid, an, D) {
  // Si entra una nota vecina (menos de 5 semitonos) o la misma de nuevo, la anterior ya terminó: tan cerca se
  // confunden. Un acorde de acompañamiento más lejos no corta la larga.
  const sus = grid.map((g, i) => {
    for (let j = i + 1; j < grid.length && grid[j].t - g.t < g.sus; j++) {
      const q = grid[j];
      if (q.pit !== null && q.mel > 0.25 && q.mel > 0.45 * g.mel && g.pit !== null && Math.abs(q.pit - g.pit) < 5) return q.t - g.t;
    }
    return g.sus;
  });
  const byLen = grid.map((g, i) => ({ g, d: figure(sus[i] / g.bp) }))
    .filter((x) => x.d >= D.hold && x.g.pit !== null && x.g.mel > 0.3 && x.g.s > 0.15)
    .sort((x, y) => y.d * (0.5 + y.g.s) - x.d * (0.5 + x.g.s) || x.g.i - y.g.i);
  const out = [];
  for (const x of byLen) if (out.every((o) => x.g.b >= o.g.b + o.d || x.g.b + x.d <= o.g.b)) out.push(x);
  return new Map(out.map((x) => [x.g.b, x.d]));
}

// Carril que le toca a cada ficha de un bloque según la melodía: la nota más grave a la izquierda y la más
// aguda a la derecha. Los golpes sin nota van fijos: graves a la izquierda, agudos (güiro) a la derecha.
function wishLanes(bar) {
  const ps = bar.filter((g) => g.pit !== null).map((g) => g.pit);
  const lo = Math.min(...ps), span = Math.max(...ps) - lo;
  for (const g of bar) {
    if (g.pit !== null) g.wish = span < 1.5 ? 1 + (Math.floor(g.i / 2) % 2) : Math.min(3, Math.floor((g.pit - lo) / span * 3.999));
    else g.wish = (g.lr > 0.2 ? 0 : 2) + (Math.floor(g.i / 2) % 2);
  }
}

// Carriles cómodos, con un dedo por lado. Regla de Diego: nunca cruzar los dedos. Si una larga está en el
// carril 3, no viene nada en el 4 mientras se mantiene ni justo al soltarla (y lo mismo con el 2 y el 1).
// Se prueban muchos caminos a la vez, anotando con qué dedo se toca cada ficha, y gana el más cómodo:
//  - lo que pide la melodía (igual que antes: carril cercano a la nota, y para el lado al que va);
//  - el dedo izquierdo siempre a la izquierda del derecho;
//  - un mismo dedo no salta de carril en menos de SAME segundos.
const SAME = 0.2, NEAR = 0.3, AFTER = 0.4; // AFTER = segundos después de soltar una larga en que sigue la regla
function placeLanes(out, dblThr, D) {
  const free = () => ({ l: -1, end: -9 });
  let paths = [{ L: free(), R: free(), held: null, held0: null, prev: -1, prev2: -1, c: 0, up: null, at: null }];
  let prevT = -9, prevPit = null;
  out.forEach((g, i) => {
    const nx = out[i + 1], end = g.d ? g.t + g.d * g.bp : g.t;
    const dbl = g.kind === 0 && !g.d && g.free && g.s >= dblThr && g.t - prevT >= D.dblGap && (!nx || nx.t - g.t >= D.dblGap);
    const dir = g.pit !== null && prevPit !== null ? Math.sign(Math.round(g.pit - prevPit)) : 0;
    const next = new Map();
    for (const p of paths) {
      // ¿obliga a cruzarse con una larga que sigue apretada o que se acaba de soltar? (las dos últimas)
      const crosses = (l) => [p.held, p.held0].some((h) => h && g.t < h.end + AFTER && ((h.l === 1 && l === 0) || (h.l === 2 && l === 3)));
      // dedo = 0 izquierdo, 1 derecho; devuelve lo que cuesta tocar el carril l con ese dedo
      const reach = (l, hand) => {
        const me = hand ? p.R : p.L, other = hand ? p.L : p.R;
        if (me.end > g.t + 0.001) return Infinity; // está apretando una larga
        let c = 0;
        if (me.l !== l && g.t - me.end < SAME) c += 6;
        if (g.t - other.end < NEAR && (hand ? l <= other.l : l >= other.l)) c += 12;
        if (crosses(l)) c += 50;
        if (l === p.prev) c += g.t - prevT < NEAR ? 8 : 3;
        return c;
      };
      const tune = (l) => Math.abs(l - g.wish) + (dir && p.prev >= 0 && Math.sign(l - p.prev) !== dir ? 0.6 : 0) + (l === p.prev2 && g.t - prevT < 0.3 ? 0.3 : 0) + l * 0.01;
      const add = (c, l, L, R, pair) => {
        if (c === Infinity) return;
        const q = { L, R, held: g.d ? { l, end } : p.held, held0: g.d ? p.held : p.held0, prev: l, prev2: p.prev, c: p.c + c, up: p, at: { l, pair } };
        const key = [L.l, L.end, R.l, R.end, q.held && q.held.end, q.held && q.held.l, q.held0 && q.held0.l, l, p.prev].join();
        const o = next.get(key); if (!o || q.c < o.c) next.set(key, q);
      };
      for (let l = 0; l < 4; l++) {
        const f = { l, end };
        if (dbl) { // el compañero del acorde, en la otra mano y lo más lejos posible
          for (let m = 0; m < 4; m++) {
            if (m === l) continue;
            const a = Math.min(l, m), b = Math.max(l, m);
            // las dos caen juntas: cada dedo solo cuida no saltar rápido ni repetir la ficha anterior
            const jump = (h, x) => (h.l !== x && g.t - h.end < SAME ? 6 : 0) + (x === p.prev ? 3 : 0);
            const ban = crosses(a) || crosses(b) ? 50 : 0;
            add(tune(l) + jump(p.L, a) + jump(p.R, b) + ban + 0.4 * (3 - (b - a)), l, { l: a, end }, { l: b, end }, m);
          }
          continue;
        }
        // una larga la aprieta el dedo de su lado, y mientras dura lo demás va en la otra mitad
        if (g.during && (p.held.l < 2) === (l < 2)) continue;
        for (const hand of g.d ? [l < 2 ? 0 : 1] : [0, 1]) add(tune(l) + reach(l, hand), l, hand ? p.L : f, hand ? f : p.R);
      }
    }
    paths = [...next.values()].sort((a, b) => a.c - b.c).slice(0, 48);
    prevT = g.t; if (g.pit !== null) prevPit = g.pit;
  });
  const notes = [];
  let p = paths[0];
  for (let i = out.length - 1; i >= 0; i--, p = p.up) {
    notes.push({ b: out[i].b, l: p.at.l, d: out[i].d, s: out[i].s });
    if (p.at.pair !== undefined) notes.push({ b: out[i].b, l: p.at.pair, d: 0, s: out[i].s });
  }
  return notes.reverse();
}

export function buildChart(an, diff, kind = 'solo') {
  const D = DIFF[diff], grid = groupBars(scoreGrid(an.grid)), holds = findHolds(grid, an, D);
  const beatS = grid.filter((g) => g.kind === 0).map((g) => g.s).sort((x, y) => x - y);
  const floor = 0.25 * (beatS[beatS.length >> 1] || 0), dblThr = pct(beatS, D.dbl);
  const picked = new Array(grid.length).fill(false);
  const room = (i) => {
    for (let j = i - 1; j >= 0 && grid[i].t - grid[j].t < D.minGap; j--) if (picked[j]) return false;
    for (let j = i + 1; j < grid.length && grid[j].t - grid[i].t < D.minGap; j++) if (picked[j]) return false;
    // no más de D.run fichas rápidas seguidas
    let run = 1;
    for (const dir of [-1, 1]) for (let j = i, at = i; (j += dir) >= 0 && j < grid.length && Math.abs(grid[j].t - grid[at].t) < 0.2;) if (picked[j]) { run++; at = j; }
    return run <= D.run;
  };
  grid.forEach((g, i) => { if (holds.has(g.b) && room(i)) picked[i] = true; });
  // Bloque por bloque, de mayor a menor puntaje. Las partes con más fuerza llevan hasta 25 % más fichas y las
  // tranquilas hasta 40 % menos. Antes la cantidad se repartía en todo el tema de una vez.
  const power = [];
  for (let i = 0; i < grid.length; i += BAR) { const b = grid.slice(i, i + BAR); power.push(b.reduce((m, g) => m + g.s, 0) / b.length); }
  const mid = median(power) || 1;
  const rank = (i) => grid[i].score - (grid[i].kind === 2 ? D.off16 : 0);
  power.forEach((pw, k) => {
    const idx = grid.slice(k * BAR, (k + 1) * BAR).map((g) => g.i);
    // si el teclado (o la voz) tiene más notas que las que tocan, caben D.sing veces más
    const want = idx.length / 4 * D.perBeat, sing = idx.filter((i) => grid[i].mel > 0.25).length;
    let left = Math.round(Math.max(want, Math.min(want * D.sing, sing)) * Math.max(0.6, Math.min(1.25, pw / mid))) - idx.filter((i) => picked[i]).length;
    for (const i of idx.sort((x, y) => rank(y) - rank(x) || x - y)) {
      if (left <= 0) break;
      const min = floor * Math.max(0.35, Math.min(1, pw / mid));
      // Todas al ritmo: además del promedio de las partes repetidas, tiene que sonar algo justo en esta ficha
      if (picked[i] || grid[i].s < min || grid[i].raw < min || !room(i)) continue;
      picked[i] = true; left--;
    }
    wishLanes(grid.slice(k * BAR, (k + 1) * BAR).filter((g) => picked[g.i]));
  });
  // Mientras se mantiene una larga, el ritmo sigue con la otra mano pero más espaciado
  const out = [];
  let hold = null, lastT = -9, freeB = -9; // freeB = desde qué pulso están las dos manos libres
  grid.forEach((g, i) => {
    if (!picked[i]) return;
    if (hold && g.b >= hold.b + hold.d) hold = null;
    if (hold && (g.t - lastT < D.inHold || g.b > hold.b + hold.d - 0.25)) return;
    const d = holds.get(g.b) || 0;
    out.push({ ...g, d, during: hold, free: g.b >= freeB }); lastT = g.t;
    if (d) freeB = g.b + d + 0.5;
    if (d) hold = { b: g.b, d, g: out[out.length - 1] };
  });
  // Antes el carril salía de un sorteo (rng con an.seed), cuidando solo no repetir carril
  const notes = placeLanes(out, dblThr, D);
  /* Hasta v1.9.1 cada ficha elegía su carril mirando solo la anterior, y a veces obligaba a cruzar los dedos:
  const notes = [];
  let prev = -1, prev2 = -1, prevT = -9, prevPit = null;
  for (let i = 0; i < out.length; i++) {
    const g = out[i];
    let opts = [0, 1, 2, 3].filter((l) => l !== prev);
    if (g.during) { const h = g.during.g.lane, o4 = [0, 1, 2, 3].filter((l) => l < 2 !== h < 2); opts = o4.filter((l) => l !== prev); if (!opts.length) opts = o4; }
    // el carril libre más cercano al que pide la melodía; si hay empate, para el lado al que va la melodía
    const dir = g.pit !== null && prevPit !== null ? Math.sign(Math.round(g.pit - prevPit)) : 0;
    const cost = (l) => Math.abs(l - g.wish) + (dir && prev >= 0 && Math.sign(l - prev) !== dir ? 0.6 : 0) + (l === prev2 && g.t - prevT < 0.3 ? 0.3 : 0) + l * 0.01;
    const lane = opts.reduce((m, l) => (cost(l) < cost(m) ? l : m));
    g.lane = lane;
    const note = { b: g.b, l: lane, d: g.d, s: g.s };
    notes.push(note);
    const nx = out[i + 1];
    if (g.kind === 0 && !g.d && g.free && g.s >= dblThr && g.t - prevT >= 0.25 && (!nx || nx.t - g.t >= 0.25)) {
      // el compañero del acorde, en la otra mano
      const o3 = [0, 1, 2, 3].filter((l) => l !== lane && l !== prev);
      notes.push({ b: g.b, l: o3.reduce((m, l) => (Math.abs(l - lane) > Math.abs(m - lane) ? l : m)), d: 0, s: g.s, dbl: true });
      note.dbl = true;
    }
    prev2 = prev; prev = lane; prevT = g.t; if (g.pit !== null) prevPit = g.pit;
  }
  */
  // Antes las largas se ponían al azar en los huecos (gap >= 2 pulsos). Ahora salen de los sonidos largos (findHolds).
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
