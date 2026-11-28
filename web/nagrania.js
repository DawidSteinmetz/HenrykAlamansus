'use strict';
const $ = (s) => document.querySelector(s);
let sets = [], ci = 0, ii = 0;
let actx = null, stream = null, proc = null, analyser = null, recording = false, chunks = [], wav = null, player = null;

const msg = (t, err = false) => { $('#msg').textContent = t; $('#msg').className = err ? 'err' : ''; };
const goal = () => +$('#goal').value;
const cur = () => sets[ci] && sets[ci].items[ii];
const fileUrl = (f) => `/web/assets/dzwieki/przerywniki/${sets[ci].folder}/${f}?${Date.now()}`;

async function load(keep = true) {
  sets = await (await fetch('/api/nagrania')).json();
  if (!sets.length) { $('#text').textContent = 'Brak pliku przerywniki.md albo jest pusty.'; return; }
  if (!keep) {   // zacznij od pierwszego tekstu bez kompletu nagrań
    outer: for (let c = 0; c < sets.length; c++)
      for (let i = 0; i < sets[c].items.length; i++)
        if (sets[c].items[i].takes.length < goal()) { ci = c; ii = i; break outer; }
  }
  render();
}

function render() {
  const it = cur();
  $('#cat').textContent = `${ci + 1}. ${sets[ci].title} · tekst ${it.n} z ${sets[ci].items.length} · folder ${sets[ci].folder}`;
  $('#text').textContent = it.text;
  const box = $('#takes'); box.innerHTML = '';
  it.takes.forEach(f => {
    const row = document.createElement('div');
    row.innerHTML = `<span>✔ ${f}</span>`;
    const p = document.createElement('button'); p.textContent = '▶'; p.onclick = () => new Audio(fileUrl(f)).play();
    const d = document.createElement('button'); d.textContent = 'Usuń';
    d.onclick = async () => {
      if (!confirm(`Usunąć nagranie ${f}?`)) return;
      await fetch(`/api/nagrania?folder=${sets[ci].folder}&n=${it.n}&file=${f}`, { method: 'DELETE' });
      load();
    };
    row.append(p, d); box.appendChild(row);
  });
  const list = $('#list'); list.innerHTML = '';
  sets.forEach((s, c) => {
    const done = s.items.filter(x => x.takes.length >= goal()).length;
    const h = document.createElement('h3'); h.innerHTML = `<span>${s.title}</span><span>${done}/${s.items.length}</span>`;
    list.appendChild(h);
    s.items.forEach((x, i) => {
      const b = document.createElement('button');
      b.className = (c === ci && i === ii ? 'cur ' : '') + (x.takes.length >= goal() ? 'done' : '');
      b.innerHTML = `<i>${x.takes.length >= goal() ? '✔' : x.takes.length || '·'}</i><span></span>`;
      b.querySelector('span').textContent = x.text;
      b.onclick = () => { ci = c; ii = i; discard(); render(); };
      list.appendChild(b);
    });
  });
  list.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
}

function move(d) {
  discard();
  ii += d;
  if (ii >= sets[ci].items.length) { ci = (ci + 1) % sets.length; ii = 0; }
  if (ii < 0) { ci = (ci - 1 + sets.length) % sets.length; ii = sets[ci].items.length - 1; }
  render();
}
function discard() { wav = null; $('#play').disabled = $('#save').disabled = true; }

// ---------------------------------------------------------------- mikrofon
function savedMic() { try { return localStorage.getItem('mic') || ''; } catch { return ''; } }
async function fillMics() {
  const sel = $('#mic'), want = stream?.getAudioTracks()[0]?.getSettings().deviceId || savedMic();
  const mics = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  sel.innerHTML = '';
  for (const d of mics) {
    const o = document.createElement('option');
    o.value = d.deviceId; o.textContent = d.label || 'Mikrofon'; o.selected = d.deviceId === want;
    sel.appendChild(o);
  }
}
$('#mic').onchange = async () => {
  try { localStorage.setItem('mic', $('#mic').value); } catch { /* bez znaczenia */ }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; if (actx) actx.close(); actx = null; }
  try { await initMic(); msg('Mikrofon zmieniony – powiedz coś i patrz na pasek.'); } catch (e) { msg('Nie udało się włączyć mikrofonu: ' + e.message, true); }
};
async function initMic() {
  if (stream) return;
  const id = $('#mic').value || savedMic();
  stream = await navigator.mediaDevices.getUserMedia({ audio: {
    ...(id ? { deviceId: { exact: id } } : {}),
    channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  fillMics();
  actx = new AudioContext();
  const src = actx.createMediaStreamSource(stream);
  analyser = actx.createAnalyser(); analyser.fftSize = 2048;
  proc = actx.createScriptProcessor(4096, 1, 1);
  proc.onaudioprocess = (e) => { if (recording) chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  const mute = actx.createGain(); mute.gain.value = 0;
  src.connect(analyser); src.connect(proc); proc.connect(mute); mute.connect(actx.destination);
  const buf = new Float32Array(analyser.fftSize);
  let hold = 0;
  (function meter() {
    analyser.getFloatTimeDomainData(buf);
    let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v));
    hold = Math.max(peak, hold * 0.92);
    $('#lvl').style.width = `${Math.min(100, hold * 100)}%`;
    requestAnimationFrame(meter);
  })();
}

async function toggleRec() {
  try { await initMic(); } catch (e) { msg('Brak dostępu do mikrofonu: ' + e.message, true); return; }
  if (actx.state !== 'running') await actx.resume();
  if (!recording) {
    if (player) player.pause();
    chunks = []; recording = true; discard();
    $('#rec').classList.add('on'); $('#rec').innerHTML = '■ Stop <kbd>spacja</kbd>';
    msg('Nagrywam… mów tekst, potem spacja.');
    return;
  }
  recording = false;
  $('#rec').classList.remove('on'); $('#rec').innerHTML = '● Nagrywaj <kbd>spacja</kbd>';
  finish();
}

function finish() {
  const len = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Float32Array(len); let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  let peak = 0; for (const v of all) peak = Math.max(peak, Math.abs(v));
  if (peak < 0.003) { msg('Nic nie słychać – wybierz inny mikrofon z listy albo sprawdź przycisk wyciszenia na mikrofonie.', true); return; }
  // ciche mikrofony: wzmocnij do szczytu ok. -3 dB, zanim cokolwiek przytniemy
  const quiet = peak < 0.5;
  if (quiet) { const g = 0.7 / peak; for (let i = 0; i < all.length; i++) all[i] *= g; peak = 0.7; }
  // przytnij ciszę: próg względem szczytu, zostaw 0,2 s zapasu
  const th = Math.max(0.01, peak * 0.06), sr = actx.sampleRate, pad = Math.floor(sr * 0.2);
  let a = 0, b = all.length - 1;
  while (a < all.length && Math.abs(all[a]) < th) a++;
  while (b > a && Math.abs(all[b]) < th) b--;
  const cut = all.subarray(Math.max(0, a - pad), Math.min(all.length, b + pad));
  wav = encodeWav(cut, sr);
  $('#play').disabled = $('#save').disabled = false;
  const secs = (cut.length / sr).toFixed(1);
  if (peak > 0.98) msg(`Przesterowane (${secs} s) – odsuń się albo ścisz mikrofon i nagraj ponownie.`, true);
  else msg(`Nagrano ${secs} s${quiet ? ' (ciche – wzmocnione automatycznie; jeśli słychać szum, podgłośnij mikrofon w Windows)' : ''}. P – odsłuch, Enter – zapisz, spacja – nagraj od nowa.`);
  play();
}

function encodeWav(f32, sr) {
  const n = f32.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, f32[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

function play() { if (!wav) return; if (player) player.pause(); player = new Audio(URL.createObjectURL(wav)); player.play(); }

async function save() {
  if (!wav) return;
  const it = cur();
  const r = await (await fetch(`/api/nagrania?folder=${sets[ci].folder}&n=${it.n}`, { method: 'POST', body: wav })).json();
  if (!r.ok) { msg(r.message, true); return; }
  discard();
  it.takes.push(r.file);
  msg(`Zapisano ${r.file}.`);
  if ($('#auto').checked && it.takes.length >= goal()) move(1); else render();
}

$('#rec').onclick = toggleRec;
$('#play').onclick = play;
$('#save').onclick = save;
$('#prev').onclick = () => move(-1);
$('#next').onclick = () => move(1);
$('#goal').onchange = render;
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') { e.preventDefault(); toggleRec(); }
  else if (e.key === 'Enter') { e.preventDefault(); save(); }
  else if (e.key === 'p' || e.key === 'P') play();
  else if (e.key === 'ArrowRight') move(1);
  else if (e.key === 'ArrowLeft') move(-1);
});
load(false);
// mikrofon już dozwolony: włącz pasek poziomu od razu, żeby było widać, czy łapie dźwięk
navigator.permissions?.query({ name: 'microphone' }).then(p => {
  if (p.state === 'granted') initMic().then(() => msg('Mikrofon gotowy – powiedz coś i patrz na pasek. Spacja = nagrywanie.')).catch(() => {});
}).catch(() => {});
