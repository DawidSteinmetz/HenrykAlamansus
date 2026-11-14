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
uniform float uJaw, uWidth, uBrow, uHeadRot, uBreath, uLight, uVig;
uniform vec2 uBlink, uHeadOff;
uniform vec3 uTint;

vec2 blink(vec2 P, vec4 E, float b, inout float lash){
  float dx = (P.x - E.x) / E.z;
  if (abs(dx) > 1.2 || b < 0.001) return P;
  float prof = sqrt(max(0.0, 1.0 - dx*dx));
  float hm = 1.0 - smoothstep(0.8, 1.15, abs(dx));
  float top = E.y - E.w*prof - 1.0;
  float bot = E.y + E.w*prof*0.75;
  float e = mix(top, bot, b);
  float lidTop = top - E.w*1.4;
  if (P.y > lidTop && P.y < e) {
    float k = (P.y - lidTop) / max(e - lidTop, 0.001);
    P.y = mix(P.y, mix(lidTop, top, k), hm);
  }
  lash = max(lash, (1.0 - smoothstep(0.0, 2.2, abs(P.y - e))) * b * hm * prof);
  return P;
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

  // głowa: obrót wokół szyi + przesunięcie
  vec2 rel = P - uPivot;
  float a = -uHeadRot * hm;
  P = uPivot + vec2(cos(a)*rel.x - sin(a)*rel.y, sin(a)*rel.x + cos(a)*rel.y) - uHeadOff*hm;

  // brwi
  float nx = uMouth.x;
  P = brow(P, uEyeL, uBrow, sign(nx - uEyeL.x));
  P = brow(P, uEyeR, uBrow, sign(nx - uEyeR.x));

  // powieki
  float lash = 0.0;
  P = blink(P, uEyeL, uBlink.x, lash);
  P = blink(P, uEyeR, uBlink.y, lash);

  // usta i żuchwa
  vec2 Pm = P;
  float w = uMouth.z * uWidth;
  float dx = P.x - uMouth.x;
  float le = sqrt(max(0.0, 1.0 - (dx/w)*(dx/w)));
  float cav = uJaw * le;
  float up = uJaw * 0.22 * le;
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

  vec3 col = texture2D(uTex, clamp(P / uImg, 0.0, 1.0)).rgb;

  // wnętrze ust
  float top = uMouth.y - up, bot = uMouth.y + cav;
  float cm = smoothstep(top - 0.8, top + 0.8, Pm.y) * (1.0 - smoothstep(bot - 0.8, bot + 0.8, Pm.y))
           * smoothstep(0.0, 0.2, le) * step(0.3, uJaw);
  if (cm > 0.0) {
    float depth = (Pm.y - top) / max(bot - top, 1.0);
    vec3 inside = mix(vec3(0.16, 0.06, 0.05), vec3(0.06, 0.02, 0.02), smoothstep(0.0, 0.7, depth));
    float teeth = (1.0 - smoothstep(0.0, 0.32, depth)) * (1.0 - smoothstep(0.35, 0.75, abs(dx)/w)) * smoothstep(3.0, 9.0, uJaw);
    inside = mix(inside, vec3(0.55, 0.49, 0.41) * 0.65, teeth * 0.75);
    col = mix(col, inside, cm);
  }
  col *= 1.0 - 0.55 * lash;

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
for (const n of ['uTex','uRes','uImg','uEyeL','uEyeR','uMouth','uChinY','uHead','uPivot','uJaw','uWidth','uBrow',
                 'uHeadRot','uBreath','uLight','uVig','uBlink','uHeadOff','uTint'])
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
  const mw = Math.abs(LM.mouthR[0] - LM.mouthL[0]) / 2;
  const eyeDist = Math.hypot(rx - lx, ry - ly);
  const hcx = (lx + rx) / 2, hcy = (LM.headTop[1] + LM.chin[1]) / 2;
  const hry = (LM.chin[1] - LM.headTop[1]) / 2 * 1.1, hrx = eyeDist * 1.45;
  return { mcx, mcy, mw, hcx, hcy, hrx, hry, pivot: [hcx, LM.chin[1] + (LM.chin[1] - hcy) * 0.25] };
}

// ------------------------------------------------------------------ stan animacji
const MOODS = {
  idle:     { blink: 0,    brow: 0,    rot: 0,     ox: 0, oy: 0,  breath: 1.6, period: 4.6, light: 1.0,  vig: .35, tint: [1, 1, 1],         tremble: 0 },
  thinking: { blink: .3,   brow: 1.6,  rot: .035,  ox: 4, oy: -3, breath: 1.4, period: 5.5, light: .98,  vig: .38, tint: [1, 1, 1],         tremble: 0 },
  sleep:    { blink: 1,    brow: -.6,  rot: -.03,  ox: 0, oy: 9,  breath: 2.6, period: 6.5, light: .82,  vig: .55, tint: [.93, .96, 1.05],  tremble: 0 },
  angry:    { blink: .22,  brow: 3.6,  rot: 0,     ox: 0, oy: -2, breath: 2.2, period: 2.7, light: 1.03, vig: .55, tint: [1.12, .93, .88],  tremble: 1 },
  happy:    { blink: .12,  brow: -1.2, rot: -.015, ox: 0, oy: -1, breath: 1.8, period: 4.0, light: 1.06, vig: .3,  tint: [1.05, 1.01, .95], tremble: 0 },
};
let mood = 'idle';
const cur = { ...MOODS.idle, tint: [...MOODS.idle.tint] };
let settings = { pitch: .88, reverb: .18, volume: 1, mouth: 1 };
let blinkT = -1, nextBlink = 2, doubleBlink = false;
let env = 0, width = 1, speaking = false, testMouth = false, breathPhase = 0;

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
  return actx.resume();
}
function applySettings() {
  audio.playbackRate = +settings.pitch || 1;
  if (!actx) return;
  wet.gain.value = +settings.reverb || 0;
  dry.gain.value = 1 - (+settings.reverb || 0) * 0.4;
  master.gain.value = +settings.volume || 1;
}
let queue = [], thinking = false, busy = false;
function playUrl(url) {
  thinking = false; busy = true;
  audio.src = url;
  audio.playbackRate = +settings.pitch || 1;
  audio.play().catch(err => console.warn('Odtwarzanie zablokowane – kliknij ekran.', err));
}
audio.addEventListener('ended', () => {
  if (queue.length) { setTimeout(() => queue.length && playUrl(queue.shift()), 180); return; }  // krótki oddech między zdaniami
  busy = false; setSpeaking(false);
});
audio.addEventListener('pause', () => setSpeaking(false));
audio.addEventListener('playing', () => setSpeaking(true));

function readVoice(dt) {
  let target = 0, wTarget = 1;
  if (analyser && speaking) {
    analyser.getFloatTimeDomainData(timeBuf);
    let sum = 0;
    for (let i = 0; i < timeBuf.length; i++) sum += timeBuf[i] * timeBuf[i];
    const rms = Math.sqrt(sum / timeBuf.length);
    target = Math.min(1, Math.max(0, (rms - 0.02) / 0.3));
    analyser.getByteFrequencyData(freqBuf);
    const hz = actx.sampleRate / analyser.fftSize;
    let num = 0, den = 0;
    for (let i = Math.floor(200 / hz); i < Math.floor(5000 / hz); i++) { num += freqBuf[i] * i * hz; den += freqBuf[i]; }
    const centroid = den ? num / den : 1000;
    wTarget = 0.86 + 0.3 * Math.min(1, Math.max(0, (centroid - 900) / 1800));
  }
  if (testMouth) { const t = performance.now() / 1000; target = Math.max(0, Math.sin(t * 7) * 0.5 + Math.sin(t * 11.3) * 0.4); }
  const k = 1 - Math.exp(-dt / (target > env ? 0.025 : 0.07));
  env = lerp(env, target, k);
  width = lerp(width, wTarget, 1 - Math.exp(-dt / 0.08));
}

// ------------------------------------------------------------------ WebSocket
const conn = document.getElementById('conn');
let ws, retry = 500;
function setSpeaking(v) {
  if (speaking === v) return;
  speaking = v;
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'speaking', value: v }));
}
function setMood(m) { if (MOODS[m]) mood = m; }
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=portrait`);
  ws.onopen = () => { conn.classList.add('ok'); retry = 500; };
  ws.onclose = () => { conn.classList.remove('ok'); setTimeout(connect, retry = Math.min(retry * 2, 5000)); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'settings') { settings = { ...settings, ...m.settings }; applySettings(); }
    else if (m.type === 'mood') setMood(m.mood);
    else if (m.type === 'prepare') { if (mood === 'sleep') setMood('idle'); }
    else if (m.type === 'say') {
      if (m.mood) setMood(m.mood); else if (mood === 'sleep') setMood('idle');
      if (m.queue && (busy || queue.length)) queue.push(m.url);   // kolejne zdanie improwizacji
      else { queue = []; playUrl(m.url); }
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

  // mruganie
  let blinkAnim = 0;
  nextBlink -= dt;
  if (nextBlink <= 0 && blinkT < 0) { blinkT = 0; doubleBlink = Math.random() < 0.18; nextBlink = 2.2 + Math.random() * 4.5; }
  if (blinkT >= 0) {
    blinkT += dt;
    const d = 0.16;
    blinkAnim = blinkT < 0.06 ? blinkT / 0.06 : Math.max(0, 1 - (blinkT - 0.06) / (d - 0.06));
    if (blinkT > d) { if (doubleBlink) { blinkT = -0.12; doubleBlink = false; } else blinkT = -1; }
  } else if (blinkT < -0.5) { /* czeka */ } else if (blinkT < 0 && blinkT > -1) { blinkT += dt; if (blinkT >= 0) blinkT = 0; }
  const b = Math.max(cur.blink, blinkAnim * (1 - cur.blink * 0.0));

  // oddech i drobne ruchy
  breathPhase += dt * 2 * Math.PI / cur.period;
  const breath = (Math.sin(breathPhase) * 0.5 + 0.5) * cur.breath;
  let rot = cur.rot + 0.006 * Math.sin(t * 0.37) + 0.004 * Math.sin(t * 0.71 + 1.3);
  let ox = cur.ox + 2.2 * Math.sin(t * 0.23 + 0.5);
  let oy = cur.oy + 1.2 * Math.sin(t * 0.31);
  if (cur.tremble > 0.01) { ox += cur.tremble * 0.9 * Math.sin(t * 23); rot += cur.tremble * 0.002 * Math.sin(t * 17); }
  const jawMax = LM ? Math.abs(LM.mouthR[0] - LM.mouthL[0]) * 0.17 : 12;
  const jaw = env * jawMax * (+settings.mouth || 1);
  oy += env * 1.6; rot += env * 0.004 * Math.sin(t * 2.1);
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
  gl.uniform1f(U.uBrow, cur.brow);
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
function start() { initAudio(); wake.style.display = 'none'; }
wake.addEventListener('click', () => { start(); if (!CALIB) document.documentElement.requestFullscreen?.().catch(() => {}); });
if (params.has('autostart') || CALIB) start();
window.addEventListener('pointerdown', () => actx && actx.resume());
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
const HANDLES = [['eyeL', 'oko lewe'], ['eyeR', 'oko prawe'], ['nose', 'czubek nosa'], ['mouthL', 'kącik ust'],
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
    <button id="tb">Mrugnij</button><button id="tm">Test ust</button>
    <button id="tz">Zaśnij/obudź</button><button id="ts">Zapisz</button><div id="msg"></div>`;
  document.body.appendChild(box);
  const ew = box.querySelector('#ew'), eh = box.querySelector('#eh');
  const sync = () => { box.querySelector('#ewv').textContent = LM.eyeW; box.querySelector('#ehv').textContent = LM.eyeH; };
  ew.value = LM.eyeW; eh.value = LM.eyeH; sync();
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
