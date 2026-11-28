// Ruchomy portret – ekran wyświetlany na monitorze/TV.
// Parametry URL: ?kalibracja=1  ?autostart=1 (OBS)  ?fps=30  ?h=1080
'use strict';

const params = new URLSearchParams(location.search);
const CALIB = params.has('kalibracja');
const FPS = +params.get('fps') || 30;
const RENDER_H = +params.get('h') || 1080;

const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });

// ------------------------------------------------------------------ shader
const VS = `attribute vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;
const FS = `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes, uImg;
uniform vec4 uEyeL, uEyeR;      // x, y, półszer., półwys.
uniform vec4 uMouth;            // cx, cy, półszer., y nosa
uniform float uChinY;
uniform vec4 uHead;             // cx, cy, rx, ry
uniform vec2 uPivot;
uniform float uJaw, uWidth, uRound, uBrow, uHeadRot, uBreath, uLight, uVig;
uniform vec2 uBlink, uHeadOff;
uniform vec3 uTint;
uniform vec3 uBody;             // całe ciało: przesunięcie x, y, obrót (wiercenie)
uniform float uBrowD;           // różnica brwi: jedna wyżej, druga niżej
uniform vec2 uEyeTilt, uEyeScale; // powieki: obrót [rad] i skala dla oka lewego/prawego (na ekranie)
uniform float uMouthTilt;         // obrót ust [rad]: dodatni = prawy kącik wyżej
uniform vec4 uLidL, uLidR;        // kształt powieki: przesunięcie środka x, y, półszerokość, półwysokość (0 = z oka)

// Powieka jako osobna warstwa: kolor i faktura skóry spod oka, krawędź zsuwa się po łuku oka.
// Obraz twarzy się nie odkształca, więc brwi i okulary zostają na miejscu.
// Zwraca rgb = kolor powieki, a = krycie.
vec4 lid(vec2 Pw, vec4 E, float b, float tilt, float scale, vec4 box){
  if (b < 0.001) return vec4(0.0);
  E.zw *= scale;
  // kształt powieki dopasowany do szpary oka (źrenica nie musi być na środku, gdy postać patrzy w bok)
  if (box.z > 0.0) { E.xy += box.xy; E.zw = box.zw; }
  // układ oka obrócony o tilt (dodatni: zewnętrzny kącik po lewej niżej) – liczymy w nim kształt powieki
  float c = cos(tilt), s = sin(tilt);
  vec2 d = Pw - E.xy;
  vec2 P = E.xy + vec2(c*d.x - s*d.y, s*d.x + c*d.y);
  float dx = (P.x - E.x) / E.z;
  if (abs(dx) > 1.05) return vec4(0.0);
  float prof = sqrt(max(0.0, 1.0 - dx*dx));
  float top = E.y - E.w*prof*1.05 - 1.5;            // górny łuk oka (fałd powieki)
  float bot = E.y + E.w*prof*0.8 + 1.0 + 2.0*scale; // dolny łuk z zapasem – zamknięta powieka zachodzi na dolną
  float e = mix(top, bot, b);                       // aktualna krawędź powieki
  float hm = 1.0 - smoothstep(0.88, 1.05, abs(dx));   // kąciki też przykryte
  float cover = smoothstep(top - 2.0, top, P.y) * (1.0 - smoothstep(e - 0.8, e + 0.8, P.y)) * hm;
  if (cover <= 0.0) return vec4(0.0);
  // kolor skóry uśredniony z 12 próbek: dwa pasy nad okiem i dwa pod okiem, po trzy w poziomie.
  // Równy odcień zamiast pasów; kształt powieki dają wypukłość, fałd i rzęsy poniżej.
  vec2 ax = vec2(c, -s), ay = vec2(s, c);        // z układu oka z powrotem do obrazu
  vec3 skin = vec3(0.0);
  for (int i = -1; i <= 1; i++) {
    for (int j = 0; j < 4; j++) {
      float yy = j == 0 ? top - 3.0 : j == 1 ? top - 6.0 : j == 2 ? bot + 4.0 : bot + 8.0;
      vec2 q = E.xy + (P.x + float(i) * 5.0 - E.x) * ax + (yy - E.y) * ay;
      skin += texture2D(uTex, clamp(q / uImg, 0.0, 1.0)).rgb;
    }
  }
  skin /= 12.0;
  // faktura skóry z policzka pod okiem (trochę niżej, żeby ominąć odblask szkła), wymieszana z uśrednionym odcieniem
  float cy = bot + 6.0 + (P.y - top) * 0.5;
  vec3 tex = vec3(0.0);
  for (int i = -1; i <= 1; i++) {
    vec2 q = E.xy + (P.x + float(i) * 1.5 - E.x) * ax + (cy - E.y) * ay;
    tex += texture2D(uTex, clamp(q / uImg, 0.0, 1.0)).rgb;
  }
  skin = mix(tex / 3.0, skin, 0.4) * 1.06;
  float k = clamp((P.y - top) / max(e - top, 1.0), 0.0, 1.0);
  skin *= 0.86 + 0.14 * sin(k * 3.1416);            // wypukłość powieki: jaśniej pośrodku
  skin *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 0.25, k));   // cień fałdu u góry
  float lashes = 1.0 - smoothstep(0.0, 1.8, e - P.y);      // ciemna linia rzęs na krawędzi
  skin = mix(skin, skin * 0.35, lashes * smoothstep(0.05, 0.3, b));
  return vec4(skin, cover);
}


vec2 brow(vec2 P, vec4 E, float amt, float towardNose){
  vec2 c = vec2(E.x, E.y - E.w*2.7);
  float m = 1.0 - smoothstep(0.5, 1.0, length((P - c) / vec2(E.z*1.6, E.w*2.2)));
  float inner = clamp((P.x - E.x) * towardNose / E.z, -1.0, 1.0) * 0.5 + 0.5;
  P.y -= amt * m * (0.5 + inner);
  return P;
}

void main(){
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  float s = max(uRes.x / uImg.x, uRes.y / uImg.y);
  vec2 P = (frag - 0.5*uRes) / s + 0.5*uImg;

  // oddech: ramiona i tułów unoszą się
  float body = smoothstep(uChinY - 30.0, uChinY + 140.0, P.y);
  float hd = length((P - uHead.xy) / uHead.zw);
  float hm = 1.0 - smoothstep(0.85, 1.6, hd);
  P.y += uBreath * max(body * (1.0 - 0.5*P.y/uImg.y), hm*0.6);

  // całe ciało (wiercenie we śnie): przesunięcie i obrót wokół punktu pod obrazem, jak na krześle
  float sw = uHead.z * 3.0;
  float fig = max(hm, smoothstep(uChinY - 80.0, uChinY + 20.0, P.y) * (1.0 - smoothstep(sw*0.75, sw*1.2, abs(P.x - uHead.x))));
  vec2 bp = vec2(uHead.x, uImg.y * 1.15);
  vec2 br = P - bp;
  float ba = -uBody.z * fig;
  P = bp + vec2(cos(ba)*br.x - sin(ba)*br.y, sin(ba)*br.x + cos(ba)*br.y) - uBody.xy * fig;

  // głowa: obrót wokół szyi + przesunięcie
  vec2 rel = P - uPivot;
  float a = -uHeadRot * hm;
  P = uPivot + vec2(cos(a)*rel.x - sin(a)*rel.y, sin(a)*rel.x + cos(a)*rel.y) - uHeadOff*hm;

  // brwi
  float nx = uMouth.x;
  P = brow(P, uEyeL, uBrow + uBrowD, sign(nx - uEyeL.x));
  P = brow(P, uEyeR, uBrow - uBrowD, sign(nx - uEyeR.x));

  // powieki
  vec4 lidL = lid(P, uEyeL, uBlink.x, uEyeTilt.x, uEyeScale.x, uLidL);
  vec4 lidR = lid(P, uEyeR, uBlink.y, uEyeTilt.y, uEyeScale.y, uLidR);

  // usta i żuchwa – w układzie obróconym prostopadle do osi twarzy (czoło–nos–broda)
  float mc = cos(uMouthTilt), ms = sin(uMouthTilt);
  vec2 mAx = vec2(mc, -ms), mAy = vec2(ms, mc);
  vec2 md = P - uMouth.xy;
  P = uMouth.xy + vec2(dot(md, mAx), dot(md, mAy));
  vec2 Pm = P;
  float w = uMouth.z * uWidth;
  float dx = P.x - uMouth.x;
  float ax = abs(dx) / w;
  // migdałowy kształt: szeroki środek, wąskie kąciki; przy „o/u” bardziej okrągły
  float le = pow(max(0.0, 1.0 - pow(ax, mix(2.2, 1.6, uRound))), mix(0.85, 0.6, uRound));
  float cav = uJaw * le;
  float up = uJaw * (0.18 + 0.12*uRound) * le;
  if (P.y >= uMouth.y) {
    float yy = P.y - uMouth.y;
    float hx = 1.0 - smoothstep(w*0.7, w*2.4, abs(dx));
    float band = smoothstep(0.0, 34.0, yy - cav);
    float disp = mix(cav, uJaw*hx, band);
    disp *= 1.0 - smoothstep(uChinY, uChinY + 80.0, P.y);
    P.y -= disp;
  } else {
    P.y += up * smoothstep(uMouth.w, uMouth.y, P.y);
  }

  P = uMouth.xy + (P.x - uMouth.x) * mAx + (P.y - uMouth.y) * mAy;   // z układu ust z powrotem do obrazu
  vec3 col = texture2D(uTex, clamp(P / uImg, 0.0, 1.0)).rgb;

  // wnętrze ust
  float top = uMouth.y - up, bot = uMouth.y + cav;
  float lipOn = smoothstep(0.0, 0.12, le) * smoothstep(0.4, 1.2, uJaw);
  float cm = smoothstep(top - 0.7, top + 0.9, Pm.y) * (1.0 - smoothstep(bot - 0.9, bot + 0.7, Pm.y)) * lipOn;
  if (cm > 0.0) {
    float depth = (Pm.y - top) / max(bot - top, 1.0);
    // jama ustna: ciepły brąz-czerwień zamiast czerni, najciemniej pod górną wargą i w kącikach
    vec3 deep = vec3(0.11, 0.038, 0.032), warm = vec3(0.27, 0.095, 0.078);
    vec3 inside = mix(deep, warm, smoothstep(0.15, 0.9, depth) * (1.0 - 0.8*ax));
    inside *= 0.6 + 0.4 * (1.0 - ax*ax);
    // język: zaokrąglony od dołu (wyżej pośrodku), z delikatnym połyskiem; widoczny już przy średnim otwarciu
    float tongue = smoothstep(0.0, 0.25, depth - (0.62 + 0.3*ax*ax)) * (1.0 - smoothstep(0.45, 0.85, ax))
                 * smoothstep(3.0, 9.0, uJaw);
    vec3 tongueCol = mix(vec3(0.27, 0.10, 0.09), vec3(0.40, 0.17, 0.15), smoothstep(0.7, 1.0, depth))
                   + 0.05 * (1.0 - ax) * smoothstep(0.7, 0.8, depth) * (1.0 - smoothstep(0.8, 0.9, depth));
    inside = mix(inside, tongueCol, tongue * 0.85);
    // górne zęby: kość słoniowa z przerwami między zębami, ciemniejsze ku kącikom
    float tband = smoothstep(0.0, 0.05, depth) * (1.0 - smoothstep(0.18, 0.32, depth));
    float gaps = 0.8 + 0.2 * smoothstep(0.0, 0.35, abs(sin(dx / max(w, 1.0) * 9.0)));
    vec3 teethCol = vec3(0.64, 0.58, 0.48) * gaps * (1.0 - 0.45*ax) * (0.88 + 0.12 * (1.0 - depth * 3.0));
    inside = mix(inside, teethCol, tband * (1.0 - smoothstep(0.35, 0.7, ax)) * smoothstep(3.0, 9.0, uJaw) * 0.85);
    // cień górnej wargi rzucany do środka
    inside *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.14, depth));
    // malarska faktura: lekka „pędzlowa” zmienność i domieszka koloru obrazu
    float brush = 0.92 + 0.08 * sin(Pm.x * 0.9 + Pm.y * 0.35) * sin(Pm.y * 1.3 - Pm.x * 0.2);
    inside = mix(inside * brush, col * 0.55, 0.18);
    col = mix(col, inside, cm);
  }
  // cień warg wokół otworu – usta nie wyglądają jak wycięta dziura
  float rim = (1.0 - smoothstep(0.0, 2.5, Pm.y - bot)) * step(bot, Pm.y)
            + (1.0 - smoothstep(0.0, 2.0, top - Pm.y)) * step(Pm.y, top);
  col *= 1.0 - 0.25 * rim * lipOn;
  col = mix(col, lidL.rgb, lidL.a);
  col = mix(col, lidR.rgb, lidR.a);

  // światło, nastrój, winieta
  col *= uLight * uTint;
  vec2 v = frag / uRes - 0.5;
  col *= 1.0 - uVig * smoothstep(0.35, 0.85, length(v * vec2(1.0, 0.85)));
  gl_FragColor = vec4(col, 1.0);
}`;

function compile(type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}
const prog = gl.createProgram();
gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(prog);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
gl.useProgram(prog);
const buf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, buf);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
const loc = gl.getAttribLocation(prog, 'p');
gl.enableVertexAttribArray(loc);
gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
const U = {};
for (const n of ['uTex','uRes','uImg','uEyeL','uEyeR','uMouth','uChinY','uHead','uPivot','uJaw','uWidth','uRound','uBrow',
                 'uHeadRot','uBreath','uLight','uVig','uBlink','uHeadOff','uTint','uBody','uBrowD','uEyeTilt','uEyeScale','uMouthTilt','uLidL','uLidR'])
  U[n] = gl.getUniformLocation(prog, n);

const tex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, tex);
for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
                      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
  gl.texParameteri(gl.TEXTURE_2D, k, v);

// ------------------------------------------------------------------ punkty twarzy
let LM = null, imgReady = false;
async function loadLandmarks() {
  LM = await (await fetch('/web/assets/portret.json?' + Date.now())).json();
  const img = new Image();
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    LM.width = img.naturalWidth; LM.height = img.naturalHeight;
    imgReady = true;
    if (CALIB) buildCalib();
  };
  img.src = LM.image;
}
function derived() {
  const [lx, ly] = LM.eyeL, [rx, ry] = LM.eyeR;
  const mcx = (LM.mouthL[0] + LM.mouthR[0]) / 2, mcy = (LM.mouthL[1] + LM.mouthR[1]) / 2;
  const mw = Math.hypot(LM.mouthR[0] - LM.mouthL[0], LM.mouthR[1] - LM.mouthL[1]) / 2;   // usta mogą być pochylone
  const eyeDist = Math.hypot(rx - lx, ry - ly);
  const hcx = (lx + rx) / 2, hcy = (LM.headTop[1] + LM.chin[1]) / 2;
  const hry = (LM.chin[1] - LM.headTop[1]) / 2 * 1.1, hrx = eyeDist * 1.45;
  // oś twarzy: prosta dopasowana (najmniejsze kwadraty, x od y) do środka czoła, czubka nosa i końca brody;
  // usta leżą prostopadle do niej
  const pts = [LM.forehead || [(LM.headTop[0] + hcx) / 2, (LM.headTop[1] + (ly + ry) / 2) / 2], LM.nose, LM.chin];
  const my = pts.reduce((a, p) => a + p[1], 0) / 3, mx = pts.reduce((a, p) => a + p[0], 0) / 3;
  const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((a, p) => a + (p[1] - my) ** 2, 0);
  const faceTilt = Math.atan(slope);              // >0: dół twarzy przesunięty w prawo → prawy kącik ust wyżej
  return { mcx, mcy, mw, hcx, hcy, hrx, hry, faceTilt, pivot: [hcx, LM.chin[1] + (LM.chin[1] - hcy) * 0.25] };
}

// ------------------------------------------------------------------ stan animacji
const MOODS = {
  idle:     { blink: 0,    brow: 0,    rot: 0,     ox: 0, oy: 0,  breath: 2.8, period: 4.6, light: 1.0,  vig: .35, tint: [1, 1, 1],         tremble: 0 },
  thinking: { blink: .3,   brow: 2.2,  rot: .055,  ox: 7, oy: -5, breath: 2.5, period: 5.5, light: .98,  vig: .38, tint: [1, 1, 1],         tremble: 0 },
  sleep:    { blink: 1,    brow: -.8,  rot: -.04,  ox: 0, oy: 11, breath: 3.2, period: 6.5, light: .82,  vig: .55, tint: [.93, .96, 1.05],  tremble: 0 },
  angry:    { blink: .22,  brow: 4.2,  rot: 0,     ox: 0, oy: -3, breath: 3.0, period: 2.7, light: 1.03, vig: .55, tint: [1.12, .93, .88],  tremble: 1.4 },
  happy:    { blink: .12,  brow: -1.5, rot: -.025, ox: 0, oy: -2, breath: 2.8, period: 4.0, light: 1.06, vig: .3,  tint: [1.05, 1.01, .95], tremble: 0 },
};
let mood = 'idle';
const cur = { ...MOODS.idle, tint: [...MOODS.idle.tint] };
let settings = { pitch: .88, reverb: .18, volume: 1, mouth: 1 };
let blinkT = -1, nextBlink = 2, doubleBlink = false, blinkClosedFrames = 0;
let env = 0, width = 1, round = 0, voicePeak = 0.12, speaking = false, testMouth = false, breathPhase = 0;

function lerp(a, b, k) { return a + (b - a) * k; }

// ------------------------------------------------------------------ audio
let actx = null, analyser = null, wet = null, dry = null, master = null, timeBuf, freqBuf;
const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preservesPitch = false; audio.mozPreservesPitch = false; audio.webkitPreservesPitch = false;

function makeImpulse(ctx, secs = 1.6, decay = 3.2) {
  const len = ctx.sampleRate * secs, ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return ir;
}
function initAudio() {
  if (actx) return actx.resume();
  actx = new (window.AudioContext || window.webkitAudioContext)();
  const src = actx.createMediaElementSource(audio);
  analyser = actx.createAnalyser();
  analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.2;
  timeBuf = new Float32Array(analyser.fftSize);
  freqBuf = new Uint8Array(analyser.frequencyBinCount);
  master = actx.createGain(); dry = actx.createGain(); wet = actx.createGain();
  const conv = actx.createConvolver(); conv.buffer = makeImpulse(actx);
  src.connect(analyser);
  src.connect(dry); src.connect(conv); conv.connect(wet);
  dry.connect(master); wet.connect(master); master.connect(actx.destination);
  applySettings();
  initAmbience();
  return actx.resume();
}
function applySettings() {
  audio.playbackRate = +settings.pitch || 1;
  if (!actx) return;
  wet.gain.value = +settings.reverb || 0;
  dry.gain.value = 1 - (+settings.reverb || 0) * 0.4;
  master.gain.value = +settings.volume || 1;
  if (fireGain) fireGain.gain.setTargetAtTime(Math.max(0, +settings.fire || 0), actx.currentTime, 0.4);
  if (sfxGain) sfxGain.gain.value = Math.max(0, +settings.snore || 0);
}
let queue = [], thinking = false, busy = false;
function playUrl(url, raw = false) {
  thinking = false; busy = true;
  audio.src = url;
  // raw = nagrany głos (przerywnik): bez obniżania tonu, pogłos komnaty zostaje
  audio.playbackRate = raw ? 1 : (+settings.pitch || 1);
  audio.play().catch(err => {
    console.warn('Odtwarzanie zablokowane – kliknij ekran.', err);
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'audio_ready', value: false }));
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'portrait_error', message: `audio.play: ${err.message || err}` }));
  });
}
audio.addEventListener('error', () => {
  const detail = audio.error ? `kod ${audio.error.code}` : 'nieznany błąd';
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'portrait_error', message: `Nie można odtworzyć pliku głosu (${detail}).` }));
});
audio.addEventListener('ended', () => {
  if (queue.length) { setTimeout(() => { if (queue.length) { const q = queue.shift(); playUrl(q.url, q.raw); } }, 180); return; }  // krótki oddech między zdaniami
  busy = false; setSpeaking(false);
});
audio.addEventListener('pause', () => setSpeaking(false));
audio.addEventListener('playing', () => setSpeaking(true));

const clamp01 = (x) => Math.min(1, Math.max(0, x));
function readVoice(dt) {
  let target = 0, wTarget = 1, rTarget = 0;
  if (analyser && speaking) {
    analyser.getFloatTimeDomainData(timeBuf);
    let sum = 0;
    for (let i = 0; i < timeBuf.length; i++) sum += timeBuf[i] * timeBuf[i];
    const rms = Math.sqrt(sum / timeBuf.length);
    // automatyczna czułość: głośność względem ostatnich szczytów, więc usta zamykają się między sylabami
    // niezależnie od tego, czy nagranie jest ciche, czy głośne
    voicePeak = Math.max(rms, Math.max(0.05, voicePeak * Math.exp(-dt / 2.5)));
    target = rms < 0.012 ? 0 : Math.pow(clamp01((rms / voicePeak - 0.2) / 0.7), 0.8);
    analyser.getByteFrequencyData(freqBuf);
    const hz = actx.sampleRate / analyser.fftSize;
    let num = 0, den = 0;
    for (let i = Math.floor(200 / hz); i < Math.floor(5000 / hz); i++) { num += freqBuf[i] * i * hz; den += freqBuf[i]; }
    const centroid = den ? num / den : 1000;
    rTarget = clamp01((1150 - centroid) / 450);               // ciemne „o/u” – usta zaokrąglone
    wTarget = 0.9 + 0.22 * clamp01((centroid - 1000) / 1600) - 0.12 * rTarget;   // jasne „e/i” – szerzej
  }
  if (testMouth) { const t = performance.now() / 1000; target = Math.max(0, Math.sin(t * 7) * 0.5 + Math.sin(t * 11.3) * 0.4); rTarget = Math.max(0, Math.sin(t * 1.3)); }
  const k = 1 - Math.exp(-dt / (target > env ? 0.03 : 0.06));
  env = lerp(env, target, k);
  width = lerp(width, wTarget, 1 - Math.exp(-dt / 0.08));
  round = lerp(round, rTarget, 1 - Math.exp(-dt / 0.1));
}

// ------------------------------------------------------------------ kominek i chrapanie
let fireGain = null, sfxGain = null, sfxAnalyser = null, sfxBuf = null, snoreEnv = 0, snoreSrc = null, lastSnore = '';
let sounds = { kominek: [], chrapanie: [] };
const decoded = {};
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function decode(url) {
  if (!decoded[url]) decoded[url] = fetch(url).then(r => r.arrayBuffer()).then(b => actx.decodeAudioData(b));
  return decoded[url];
}
function stereoBuffer(secs) { return actx.createBuffer(2, Math.floor(actx.sampleRate * secs), actx.sampleRate); }
// szum ognia: ciemny, „brązowy” szum z wolnym falowaniem
function synthRoar(secs) {
  const b = stereoBuffer(secs), sr = actx.sampleRate;
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.2 * (0.75 + 0.25 * Math.sin(2 * Math.PI * (i / sr) * 0.27 + c * 1.7));
    }
    const f = Math.floor(sr * 0.05);                         // miękki szew pętli
    for (let i = 0; i < f; i++) { d[i] *= i / f; d[d.length - 1 - i] *= i / f; }
  }
  return b;
}
// trzaski polan: krótkie, losowe impulsy, czasem większy „strzał”
function synthCrackles(secs) {
  const b = stereoBuffer(secs), sr = actx.sampleRate, L = b.getChannelData(0), R = b.getChannelData(1);
  let t = 0;
  while (t < L.length) {
    t += Math.floor(sr * (Math.random() < 0.2 ? rand(0.01, 0.06) : rand(0.08, 0.6)));
    const pop = Math.random() < 0.06;
    const amp = pop ? rand(0.4, 0.8) : Math.pow(Math.random(), 3) * 0.6 + 0.04;
    const len = Math.floor(sr * (pop ? rand(0.02, 0.05) : rand(0.002, 0.01)));
    const pan = Math.random(); let smooth = 0;
    for (let j = 0; j < len && t + j < L.length; j++) {
      const n = Math.random() * 2 - 1;
      smooth = pop ? smooth * 0.8 + n * 0.2 : n;
      const v = amp * smooth * Math.exp(-j / (len / 4));
      L[t + j] += v * (1 - pan); R[t + j] += v * pan;
    }
  }
  return b;
}
function loopSource(buffer, ...chain) {
  const s = actx.createBufferSource(); s.buffer = buffer; s.loop = true;
  let node = s; for (const n of chain) { node.connect(n); node = n; }
  node.connect(fireGain); s.start(actx.currentTime + Math.random() * 0.5);
  return s;
}
async function initAmbience() {
  fireGain = actx.createGain(); fireGain.gain.value = 0; fireGain.connect(actx.destination);
  sfxGain = actx.createGain(); sfxAnalyser = actx.createAnalyser(); sfxAnalyser.fftSize = 512;
  sfxBuf = new Float32Array(sfxAnalyser.fftSize);
  sfxGain.connect(sfxAnalyser); sfxGain.connect(actx.destination);
  try { sounds = await (await fetch('/api/dzwieki')).json(); } catch { /* zostają dźwięki generowane */ }
  let fileFire = null;
  if (sounds.kominek.length) { try { fileFire = await decode(pick(sounds.kominek)); } catch (e) { console.warn('Kominek:', e); } }
  if (fileFire) loopSource(fileFire);
  else {
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
    const hp = actx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    const cg = actx.createGain(); cg.gain.value = 0.7;
    loopSource(synthRoar(11), lp);                            // różne długości pętli = brak słyszalnego powtórzenia
    loopSource(synthCrackles(17), hp, cg);
  }
  applySettings();
}
function stopSnore() { if (snoreSrc) { try { snoreSrc.stop(); } catch { /* już skończone */ } snoreSrc = null; } }
// syntetyczne chrapnięcie: szum przepuszczony przez „gardło” i drgający z częstotliwością ~30 Hz
function synthSnore(dur) {
  const now = actx.currentTime, sr = actx.sampleRate;
  const nb = actx.createBuffer(1, Math.floor(sr * dur), sr), d = nb.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = actx.createBufferSource(); src.buffer = nb;
  const bp = actx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rand(180, 260); bp.Q.value = 0.9;
  const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
  const amp = actx.createGain(); amp.gain.value = 0.55;
  const osc = actx.createOscillator(); osc.frequency.value = rand(26, 38);
  const og = actx.createGain(); og.gain.value = 0.45; osc.connect(og); og.connect(amp.gain);
  const envG = actx.createGain(); envG.gain.value = 0;
  envG.gain.setValueCurveAtTime(new Float32Array([0, 0.5, 1, 0.9, 0.5, 0]), now, dur);
  src.connect(bp); bp.connect(lp); lp.connect(amp); amp.connect(envG); envG.connect(sfxGain);
  src.start(now); osc.start(now); src.stop(now + dur); osc.stop(now + dur);
  snoreSrc = src;
}
async function playSnore(dur) {
  if (!actx || !sfxGain || !(+settings.snore > 0)) return;
  stopSnore();
  if (sounds.chrapanie.length) {
    const others = sounds.chrapanie.filter(u => u !== lastSnore);
    const url = pick(others.length ? others : sounds.chrapanie); lastSnore = url;
    try {
      const s = actx.createBufferSource(); s.buffer = await decode(url);
      s.playbackRate.value = rand(0.94, 1.06);                 // każde chrapnięcie trochę inne
      s.connect(sfxGain); s.start(); snoreSrc = s; return;
    } catch (e) { console.warn('Chrapanie:', url, e); }
  }
  synthSnore(dur);
}
function readSnore(dt) {
  let target = 0;
  if (sfxAnalyser && snoreSrc) {
    sfxAnalyser.getFloatTimeDomainData(sfxBuf);
    let sum = 0; for (let i = 0; i < sfxBuf.length; i++) sum += sfxBuf[i] * sfxBuf[i];
    target = clamp01(Math.sqrt(sum / sfxBuf.length) / Math.max(0.03, 0.1 * (+settings.snore || 1)));
  }
  snoreEnv = lerp(snoreEnv, target, 1 - Math.exp(-dt / (target > snoreEnv ? 0.08 : 0.2)));
}

// ------------------------------------------------------------------ sen: wiercenie, przysypianie, mlaskanie
const ease = (x) => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
const POSE0 = { bx: 0, by: 0, br: 0, hy: 0, hr: 0 };
const SL = { pose: { ...POSE0 }, from: null, to: null, t0: 0, dur: 0, next: 6, nod: null, nextNod: 18,
             chew: null, nextChew: 25, flutterT: -99, nextFlutter: 12, snoreMode: true, nextMode: 40, cycle: 0 };
function updateSleep(dt, t, on) {
  const out = { ...SL.pose, bx2: 0, jaw: 0, lid: 0 };
  if (!on) {                                                   // po przebudzeniu ciało wraca do pozycji
    for (const k in POSE0) SL.pose[k] = lerp(SL.pose[k], 0, 1 - Math.exp(-dt * 2));
    SL.from = SL.nod = SL.chew = null;
    return { ...SL.pose, bx2: 0, jaw: 0, lid: 0 };
  }
  // wiercenie: co jakiś czas przesuwa się w fotelu i zostaje w nowej pozycji
  SL.next -= dt;
  if (!SL.from && !SL.nod && SL.next <= 0) {
    SL.from = { ...SL.pose };
    SL.to = { bx: rand(-8, 8), by: rand(0, 6), br: rand(-0.022, 0.022), hy: rand(-2, 7), hr: rand(-0.06, 0.05) };
    SL.t0 = t; SL.dur = rand(1.3, 2.6); SL.next = rand(16, 40);
  }
  let shake = 0;
  if (SL.from) {
    const x = Math.min(1, (t - SL.t0) / SL.dur), e = ease(x);
    for (const k in POSE0) SL.pose[k] = lerp(SL.from[k], SL.to[k], e);
    shake = Math.sin(x * Math.PI);
    if (x >= 1) SL.from = null;
  }
  Object.assign(out, SL.pose);
  out.bx2 = shake * 2.5 * Math.sin(t * 11);
  out.br += shake * 0.006 * Math.sin(t * 8.3);
  out.hr += shake * 0.02 * Math.sin(t * 6.1);
  // przysypianie: głowa powoli opada, potem gwałtownie się podrywa
  SL.nextNod -= dt;
  if (!SL.nod && !SL.from && SL.nextNod <= 0) { SL.nod = { t0: t, drop: rand(5, 9) }; SL.nextNod = rand(30, 70); }
  if (SL.nod) {
    const x = t - SL.nod.t0; let d;
    if (x < SL.nod.drop) d = ease(x / SL.nod.drop);
    else {
      const y = (x - SL.nod.drop) / 0.35;
      d = y < 1 ? 1 - ease(y) * 1.25 : -0.25 * (1 - Math.min(1, y - 1));
      if (y >= 2) SL.nod = null;
    }
    out.hy += d * 10; out.hr += d * 0.035;
  }
  // mlaskanie przez sen
  SL.nextChew -= dt;
  if (!SL.chew && SL.nextChew <= 0) { SL.chew = { t0: t }; SL.nextChew = rand(25, 60); }
  if (SL.chew) {
    const x = t - SL.chew.t0;
    if (x > 1.6) SL.chew = null;
    else out.jaw = Math.max(0, Math.sin(x * Math.PI * 2 / 0.55)) * 0.35 * Math.sin(Math.PI * x / 1.6);
  }
  // drżenie powiek (sen REM)
  SL.nextFlutter -= dt;
  if (SL.nextFlutter <= 0) { SL.flutterT = t; SL.nextFlutter = rand(15, 40); }
  const fx = t - SL.flutterT;
  if (fx < 1.2) out.lid = 0.14 * Math.abs(Math.sin(fx * 25)) * (1 - fx / 1.2);
  return out;
}
// ------------------------------------------------------------------ mimika na jawie: brwi, wiercenie, ramiona
const IDL = { brow: 0, browT: 0, diff: 0, diffT: 0, hold: 0, nextBrow: 3, envSlow: 0,
              pose: { bx: 0, by: 0, br: 0, hr: 0 }, from: null, to: null, t0: 0, dur: 0, next: 10,
              shrug: -99, nextShrug: 20 };
function updateIdle(dt, t, on) {
  const k = (s) => 1 - Math.exp(-dt * s);
  // brwi od niechcenia: unosi, marszczy, czasem tylko jedną
  IDL.nextBrow -= dt;
  if (IDL.nextBrow <= 0) {
    const r = Math.random();
    IDL.browT = r < 0.45 ? rand(-2.8, -1.5) : r < 0.7 ? rand(0.8, 1.6) : 0;
    IDL.diffT = Math.random() < 0.35 ? rand(-1.6, 1.6) : 0;
    IDL.hold = t + rand(0.6, 1.8); IDL.nextBrow = rand(3, 10);
  }
  if (t > IDL.hold) { IDL.browT = 0; IDL.diffT = 0; }
  IDL.brow = lerp(IDL.brow, IDL.browT, k(6)); IDL.diff = lerp(IDL.diff, IDL.diffT, k(6));
  // w mowie brwi podskakują przy mocniej akcentowanych sylabach
  IDL.envSlow = lerp(IDL.envSlow, env, k(2));
  const accent = Math.max(0, env - IDL.envSlow - 0.15) * 4;
  // wiercenie na krześle i zmiana przechylenia głowy – drobniej niż we śnie
  IDL.next -= dt;
  if (on && !IDL.from && IDL.next <= 0) {
    IDL.from = { ...IDL.pose };
    IDL.to = { bx: rand(-4, 4), by: rand(0, 2), br: rand(-0.012, 0.012), hr: rand(-0.03, 0.03) };
    IDL.t0 = t; IDL.dur = rand(0.9, 1.8); IDL.next = rand(10, 25);
  }
  let shake = 0;
  if (IDL.from) {
    const x = Math.min(1, (t - IDL.t0) / IDL.dur), e = ease(x);
    for (const key in IDL.pose) IDL.pose[key] = lerp(IDL.from[key], IDL.to[key], e);
    shake = Math.sin(x * Math.PI);
    if (x >= 1) IDL.from = null;
  }
  if (!on) for (const key in IDL.pose) IDL.pose[key] = lerp(IDL.pose[key], 0, k(2));
  // wzruszenie ramion: szybko w górę, wolniej w dół
  IDL.nextShrug -= dt;
  if (on && IDL.nextShrug <= 0) { IDL.shrug = t; IDL.nextShrug = rand(18, 45); }
  const sx = t - IDL.shrug;
  const shrug = sx < 0.25 ? ease(sx / 0.25) : sx < 0.45 ? 1 : sx < 1.1 ? 1 - ease((sx - 0.45) / 0.65) : 0;
  const w = on ? 1 : 0;
  return { brow: (IDL.brow - accent) * w, browD: IDL.diff * w,
           bx: IDL.pose.bx + shake * 1.2 * Math.sin(t * 9), by: IDL.pose.by - shrug * 3.5 * w,
           br: IDL.pose.br, hr: IDL.pose.hr + shake * 0.006 * Math.sin(t * 7) };
}

// chrapnięcia przy wdechu – seriami, z przerwami na ciszę
function maybeSnore(on, period) {
  const cycle = Math.floor((breathPhase + Math.PI / 2) / (2 * Math.PI));   // nowy cykl = początek wdechu
  if (cycle === SL.cycle) return;
  SL.cycle = cycle;
  if (!on) return;
  SL.nextMode -= period;
  if (SL.nextMode <= 0) { SL.snoreMode = Math.random() < 0.65; SL.nextMode = rand(30, 90); }
  if (SL.snoreMode && Math.random() < 0.75) playSnore(period * 0.45);
}

// ------------------------------------------------------------------ WebSocket
const conn = document.getElementById('conn');
let ws, retry = 500;
function setSpeaking(v) {
  if (speaking === v) return;
  speaking = v;
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'speaking', value: v }));
}
function setMood(m) { if (MOODS[m]) { mood = m; if (m !== 'sleep') stopSnore(); } }
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=portrait`);
  ws.onopen = () => {
    conn.classList.add('ok'); retry = 500;
    if (actx && actx.state === 'running') ws.send(JSON.stringify({ type: 'audio_ready', value: true }));
  };
  ws.onclose = () => { conn.classList.remove('ok'); setTimeout(connect, retry = Math.min(retry * 2, 5000)); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'settings') { settings = { ...settings, ...m.settings }; applySettings(); }
    else if (m.type === 'mood') setMood(m.mood);
    else if (m.type === 'prepare') { if (mood === 'sleep') setMood('idle'); }
    else if (m.type === 'say') {
      if (m.mood) setMood(m.mood); else if (mood === 'sleep') setMood('idle');
      if (m.queue && (busy || queue.length)) queue.push({ url: m.url, raw: !!m.raw });   // kolejne zdanie improwizacji
      else { queue = []; playUrl(m.url, !!m.raw); }
    }
    else if (m.type === 'thinking') thinking = !!m.value;
    else if (m.type === 'stop') { queue = []; thinking = false; busy = false; audio.pause(); }
    else if (m.type === 'reload_landmarks') loadLandmarks();
  };
}

// ------------------------------------------------------------------ pętla
function resize() {
  const vw = window.innerWidth, vh = window.innerHeight;
  canvas.height = RENDER_H;
  canvas.width = Math.round(RENDER_H * vw / vh);
  gl.viewport(0, 0, canvas.width, canvas.height);
  if (CALIB && imgReady) placeHandles();
}
window.addEventListener('resize', resize);
resize();

let last = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  acc += now - last; last = now;
  if (acc < 1000 / FPS - 2) return;
  const dt = Math.min(acc / 1000, 0.1); acc = 0;
  if (!imgReady) return;
  const t = now / 1000;
  // gdy AI układa odpowiedź, a obraz nic nie mówi – zamyśla się (chyba że jest zły)
  const M = (thinking && !speaking && mood !== 'angry') ? MOODS.thinking : MOODS[mood];

  const k = 1 - Math.exp(-dt * 2.5);
  for (const key of ['blink', 'brow', 'rot', 'ox', 'oy', 'breath', 'light', 'vig', 'tremble']) cur[key] = lerp(cur[key], M[key], k);
  cur.period = lerp(cur.period, M.period, k);
  for (let i = 0; i < 3; i++) cur.tint[i] = lerp(cur.tint[i], M.tint[i], k);

  readVoice(dt);
  readSnore(dt);
  const asleep = mood === 'sleep' && !speaking;
  const Z = updateSleep(dt, t, asleep);
  const I = updateIdle(dt, t, mood !== 'sleep');

  // mruganie
  let blinkAnim = 0;
  nextBlink -= dt;
  if (nextBlink <= 0 && blinkT < 0) { blinkT = 0; doubleBlink = Math.random() < 0.18; nextBlink = 2.2 + Math.random() * 4.5; }
  if (blinkT >= 0) {
    // zamykanie 0,12 s, pełne zamknięcie 0,07 s, otwieranie 0,2 s
    const CLOSE = 0.12, HOLD = 0.07, d = CLOSE + HOLD + 0.2;
    if (blinkT === 0) blinkClosedFrames = 0;
    blinkT += dt;
    // Powieka nie może ruszyć w górę, dopóki nie zostaną narysowane co najmniej 2 klatki z okiem całkiem
    // zamkniętym – nawet gdy komputer jest obciążony (OBS) i klatki są rzadkie, mrugnięcie zawsze się domyka.
    if (blinkT >= CLOSE && blinkClosedFrames < 2) { blinkT = Math.min(blinkT, CLOSE + HOLD * 0.5); blinkClosedFrames++; }
    blinkAnim = blinkT < CLOSE ? ease(blinkT / CLOSE)
              : blinkT < CLOSE + HOLD ? 1
              : Math.max(0, 1 - ease((blinkT - CLOSE - HOLD) / (d - CLOSE - HOLD)));
    if (blinkT > d) { if (doubleBlink) { blinkT = -0.12; doubleBlink = false; } else blinkT = -1; }
  } else if (blinkT < -0.5) { /* czeka */ } else if (blinkT < 0 && blinkT > -1) { blinkT += dt; if (blinkT >= 0) blinkT = 0; }
  const b = Math.max(0, Math.max(cur.blink, blinkAnim) - Z.lid);

  // oddech i drobne ruchy (we śnie mniej kołysania, za to wiercenie z updateSleep)
  breathPhase += dt * 2 * Math.PI / cur.period;
  maybeSnore(asleep, cur.period);
  const inhale = Math.sin(breathPhase) * 0.5 + 0.5;
  const breath = inhale * cur.breath;
  const awake = 1 - clamp01(cur.blink);                          // płynnie 0 we śnie, 1 na jawie
  let rot = cur.rot + (0.013 * Math.sin(t * 0.37) + 0.008 * Math.sin(t * 0.71 + 1.3)) * (0.3 + 0.7 * awake) + Z.hr;
  let ox = cur.ox + 5.0 * Math.sin(t * 0.23 + 0.5) * (0.3 + 0.7 * awake);
  let oy = cur.oy + 2.8 * Math.sin(t * 0.31) + Z.hy;
  if (cur.tremble > 0.01) { ox += cur.tremble * 0.9 * Math.sin(t * 23); rot += cur.tremble * 0.002 * Math.sin(t * 17); }
  const jawMax = LM ? Math.abs(LM.mouthR[0] - LM.mouthL[0]) * 0.24 : 14;
  // we śnie usta lekko uchylone w rytm oddechu, szerzej przy chrapnięciu i mlaskaniu
  const sleepJaw = (1 - awake) * (0.08 + 0.06 * inhale) + snoreEnv * 0.4 + Z.jaw;
  const jaw = Math.max(env * (+settings.mouth || 1), sleepJaw) * jawMax;
  oy += env * 2.2 + snoreEnv * 1.5; rot += env * 0.008 * Math.sin(t * 2.1) + I.hr;
  const flicker = 1 + 0.012 * Math.sin(t * 7.3) + 0.008 * Math.sin(t * 13.1 + 2) + 0.006 * Math.sin(t * 2.3);

  const D = derived();
  gl.uniform2f(U.uRes, canvas.width, canvas.height);
  gl.uniform2f(U.uImg, LM.width, LM.height);
  gl.uniform4f(U.uEyeL, LM.eyeL[0], LM.eyeL[1], LM.eyeW, LM.eyeH);
  gl.uniform4f(U.uEyeR, LM.eyeR[0], LM.eyeR[1], LM.eyeW, LM.eyeH);
  gl.uniform4f(U.uMouth, D.mcx, D.mcy, D.mw, LM.nose[1]);
  gl.uniform1f(U.uChinY, LM.chin[1]);
  gl.uniform4f(U.uHead, D.hcx, D.hcy, D.hrx, D.hry);
  gl.uniform2f(U.uPivot, D.pivot[0], D.pivot[1]);
  gl.uniform1f(U.uJaw, jaw);
  gl.uniform1f(U.uWidth, width);
  gl.uniform1f(U.uRound, Math.max(round, snoreEnv * 0.6));
  gl.uniform3f(U.uBody, Z.bx + Z.bx2 + I.bx, Z.by + I.by, Z.br + I.br);
  gl.uniform1f(U.uBrow, cur.brow + I.brow + b * 0.6);   // przy mrugnięciu brwi lekko opadają
  gl.uniform1f(U.uBrowD, I.browD);
  const deg = Math.PI / 180;
  gl.uniform2f(U.uEyeTilt, (LM.eyeLTilt ?? 0) * deg, (LM.eyeRTilt ?? 0) * deg);
  gl.uniform2f(U.uEyeScale, LM.eyeLScale ?? 1, LM.eyeRScale ?? 1);
  gl.uniform1f(U.uMouthTilt, D.faceTilt + (LM.mouthTilt ?? 0) * deg);
  gl.uniform4fv(U.uLidL, LM.lidL || [0, 0, 0, 0]);
  gl.uniform4fv(U.uLidR, LM.lidR || [0, 0, 0, 0]);
  gl.uniform1f(U.uHeadRot, rot);
  gl.uniform1f(U.uBreath, breath);
  gl.uniform1f(U.uLight, cur.light * flicker);
  gl.uniform1f(U.uVig, cur.vig);
  gl.uniform2f(U.uBlink, b, b);
  gl.uniform2f(U.uHeadOff, ox, oy);
  gl.uniform3f(U.uTint, cur.tint[0], cur.tint[1], cur.tint[2]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
requestAnimationFrame(frame);

// ------------------------------------------------------------------ start, pełny ekran, kursor
const wake = document.getElementById('wake');
function start() {
  Promise.resolve(initAudio()).then(() => {
    if (actx && actx.state === 'running' && ws && ws.readyState === 1)
      ws.send(JSON.stringify({ type: 'audio_ready', value: true }));
  }).catch(err => console.warn('Nie udało się aktywować audio:', err));
  wake.style.display = 'none';
}
wake.addEventListener('click', () => {
  start();
  if (!CALIB && !params.has('autostart')) document.documentElement.requestFullscreen?.().catch(() => {});
});
if (CALIB) start();
else if (params.has('autostart')) {
  wake.innerHTML = 'Kliknij, aby włączyć dźwięk<small>Przeglądarka wymaga jednego kliknięcia po każdym odświeżeniu strony.</small>';
}
window.addEventListener('pointerdown', () => {
  if (actx) actx.resume().then(() => {
    if (actx.state === 'running' && ws && ws.readyState === 1)
      ws.send(JSON.stringify({ type: 'audio_ready', value: true }));
  });
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'f' || e.key === 'F') {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen();
  }
});
let cursorTimer;
window.addEventListener('mousemove', () => {
  document.body.classList.remove('hide-cursor');
  clearTimeout(cursorTimer);
  if (!CALIB) cursorTimer = setTimeout(() => document.body.classList.add('hide-cursor'), 2000);
});

// ------------------------------------------------------------------ kalibracja
const HANDLES = [['forehead', 'środek czoła'], ['eyeL', 'oko lewe'], ['eyeR', 'oko prawe'], ['nose', 'czubek nosa'], ['mouthL', 'kącik ust'],
                 ['mouthR', 'kącik ust'], ['chin', 'koniec brody'], ['headTop', 'czubek głowy']];
const handleEls = {};
function imgToScreen([x, y]) {
  const s = Math.max(canvas.width / LM.width, canvas.height / LM.height);
  const k = canvas.clientWidth / canvas.width;
  return [((x - LM.width / 2) * s + canvas.width / 2) * k, ((y - LM.height / 2) * s + canvas.height / 2) * k];
}
function screenToImg([x, y]) {
  const s = Math.max(canvas.width / LM.width, canvas.height / LM.height);
  const k = canvas.clientWidth / canvas.width;
  return [Math.round((x / k - canvas.width / 2) / s + LM.width / 2), Math.round((y / k - canvas.height / 2) / s + LM.height / 2)];
}
function placeHandles() {
  for (const [key] of HANDLES) {
    const [x, y] = imgToScreen(LM[key]);
    handleEls[key].style.left = x + 'px'; handleEls[key].style.top = y + 'px';
  }
}
function buildCalib() {
  if (document.getElementById('calib')) { placeHandles(); return; }
  for (const [key, label] of HANDLES) {
    const el = document.createElement('div');
    el.className = 'h'; el.innerHTML = `<span>${label}</span>`;
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      const move = (ev) => { LM[key] = screenToImg([ev.clientX, ev.clientY]); placeHandles(); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', () => el.removeEventListener('pointermove', move), { once: true });
    });
    document.body.appendChild(el); handleEls[key] = el;
  }
  const box = document.createElement('div');
  box.id = 'calib';
  box.innerHTML = `<b>Kalibracja portretu</b><br>Przeciągnij kropki na środki źrenic, kąciki ust, czubek nosa,
    koniec brody i czubek głowy.
    <label>Szerokość oka: <b id="ewv"></b><input id="ew" type="range" min="8" max="80"></label>
    <label>Wysokość oka: <b id="ehv"></b><input id="eh" type="range" min="4" max="40"></label>
    <label>Lewa powieka – rozmiar: <b id="lscv"></b><input id="lsc" type="range" min="0.7" max="1.6" step="0.01"></label>
    <label>Lewa powieka – obrót [°]: <b id="ltlv"></b><input id="ltl" type="range" min="-20" max="20" step="0.5"></label>
    <label>Prawa powieka – rozmiar: <b id="rscv"></b><input id="rsc" type="range" min="0.7" max="1.6" step="0.01"></label>
    <label>Prawa powieka – obrót [°]: <b id="rtlv"></b><input id="rtl" type="range" min="-20" max="20" step="0.5"></label>
    <label>Usta – korekta obrotu [°]: <b id="mtlv"></b><input id="mtl" type="range" min="-15" max="15" step="0.5"></label>
    <div id="axis" style="font-size:12px;opacity:.75"></div>
    <button id="tb">Mrugnij</button><button id="tm">Test ust</button>
    <button id="tz">Zaśnij/obudź</button><button id="ts">Zapisz</button><div id="msg"></div>`;
  document.body.appendChild(box);
  const ew = box.querySelector('#ew'), eh = box.querySelector('#eh');
  const sync = () => { box.querySelector('#ewv').textContent = LM.eyeW; box.querySelector('#ehv').textContent = LM.eyeH; };
  ew.value = LM.eyeW; eh.value = LM.eyeH; sync();
  // powieki: lewa/prawa na ekranie; podczas przesuwania suwaka oko zostaje zamknięte, żeby było widać efekt
  for (const [id, key, def] of [['lsc', 'eyeLScale', 1], ['ltl', 'eyeLTilt', 0], ['rsc', 'eyeRScale', 1], ['rtl', 'eyeRTilt', 0]]) {
    const el = box.querySelector('#' + id), out = box.querySelector('#' + id + 'v');
    el.value = LM[key] ?? def; out.textContent = el.value;
    el.oninput = () => { LM[key] = +el.value; out.textContent = el.value; MOODS.idle.blink = 1; };
    el.onchange = () => { MOODS.idle.blink = 0; };
  }
  // usta: obrót wynika z osi twarzy, suwak to tylko korekta; podczas przesuwania usta się otwierają
  const mtl = box.querySelector('#mtl'), mtlv = box.querySelector('#mtlv');
  const axisInfo = () => { box.querySelector('#axis').textContent = `Oś twarzy daje ${(derived().faceTilt * 180 / Math.PI).toFixed(1)}°, razem ${(derived().faceTilt * 180 / Math.PI + (LM.mouthTilt ?? 0)).toFixed(1)}°`; };
  mtl.value = LM.mouthTilt ?? 0; mtlv.textContent = mtl.value; axisInfo();
  mtl.oninput = () => { LM.mouthTilt = +mtl.value; mtlv.textContent = mtl.value; testMouth = true; axisInfo(); };
  mtl.onchange = () => { testMouth = false; };
  ew.oninput = () => { LM.eyeW = +ew.value; sync(); };
  eh.oninput = () => { LM.eyeH = +eh.value; sync(); };
  box.querySelector('#tb').onclick = () => { blinkT = 0; };
  box.querySelector('#tm').onclick = () => { testMouth = !testMouth; };
  box.querySelector('#tz').onclick = () => setMood(mood === 'sleep' ? 'idle' : 'sleep');
  box.querySelector('#ts').onclick = async () => {
    const { width, height, ...rest } = LM;
    const r = await fetch('/api/landmarks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...rest, width, height }) });
    box.querySelector('#msg').textContent = r.ok ? 'Zapisano ✔' : 'Błąd zapisu';
  };
  placeHandles();
}

loadLandmarks();
connect();
