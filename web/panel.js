'use strict';
const $ = (s) => document.querySelector(s);
const text = $('#text'), msg = $('#msg'), st = $('#st'), live = $('#live');
let ws, retry = 500, phrases = [], history = [];
let mode = localStorageGet('mode') || 'sufler';

function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch { /* bez znaczenia */ } }

function note(t, err = false) { msg.textContent = t; msg.className = err ? 'err' : ''; }
function send(o) {
  if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return true; }
  note('Brak połączenia z serwerem.', true); return false;
}

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=panel`);
  ws.onopen = () => { retry = 500; };
  ws.onclose = () => { st.className = ''; st.querySelector('span').textContent = 'rozłączono…'; setTimeout(connect, retry = Math.min(retry * 2, 5000)); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'status') {
      st.className = m.speaking ? 'talk' : (m.portraits ? 'ok' : '');
      st.querySelector('span').textContent = m.speaking ? 'mówi…' : (m.portraits ? `ekranów: ${m.portraits}` : 'brak ekranu portretu');
      document.querySelectorAll('#moods button').forEach(b => b.classList.toggle('on', b.dataset.m === m.mood));
      $('#mem').textContent = m.memory ?? 0;
      fillSettings(m.settings);
    } else if (m.type === 'said') {
      note(`Mówi (start po ${m.ms} ms)`);
    } else if (m.type === 'improv_text') {
      live.textContent = m.text;
      if (m.done) {
        if (m.review) { text.value = m.text; setMode('sufler'); note('Popraw tekst, jeśli trzeba, i naciśnij Powiedz.'); }
        else note(`Gotowe (${(m.ms / 1000).toFixed(1)} s)`);
      }
    } else if (m.type === 'error') {
      note(m.message, true);
    }
  };
}

function remember(t) {
  history = [t, ...history.filter(h => h !== t)].slice(0, 15);
  renderHistory();
}
function say(t) {
  t = (t || '').trim();
  if (!t) return;
  if (!send({ type: 'say', text: t })) return;
  note('Generuję głos…');
  remember(t);
}
function improvise(kind) {
  const t = text.value.trim();
  if (!t) { text.focus(); return; }
  const review = $('#review').checked;
  if (!send({ type: 'improv', kind, text: t, review })) return;
  live.textContent = '';
  note(review ? 'Postać układa odpowiedź (do podglądu)…' : 'Postać się zastanawia…');
  text.value = '';
  text.focus();
}

function setMode(m) {
  mode = m; localStorageSet('mode', m);
  document.body.classList.toggle('mode-sufler', m === 'sufler');
  document.body.classList.toggle('mode-improv', m === 'improv');
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  text.placeholder = m === 'sufler'
    ? 'Co ma powiedzieć obraz? (Ctrl+Enter = powiedz)'
    : 'Np. „Gracz w czerwonej bluzie skłamał – wyśmiej go” albo słowa gracza (Ctrl+Enter = reżyseria)';
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
setMode(mode);

$('#say').onclick = () => { say(text.value); text.value = ''; text.focus(); };
$('#direct').onclick = () => improvise('direct');
$('#player').onclick = () => improvise('player');
$('#forget').onclick = () => { send({ type: 'forget' }); note('Postać zapomniała dotychczasową rozmowę.'); };
document.querySelectorAll('.stop').forEach(b => b.onclick = () => send({ type: 'stop' }));
text.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (mode === 'sufler' ? $('#say') : $('#direct')).click(); }
});
document.querySelectorAll('#moods button').forEach(b => b.onclick = () => send({ type: 'mood', mood: b.dataset.m }));

// ---- gotowe kwestie
async function loadPhrases() { phrases = await (await fetch('/api/kwestie')).json(); renderPhrases(); }
async function savePhrases() {
  await fetch('/api/kwestie', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(phrases) });
}
function itemRow(t, onX, xLabel) {
  const row = document.createElement('div'); row.className = 'item';
  const b = document.createElement('button'); b.className = 't'; b.textContent = t; b.onclick = () => say(t);
  row.appendChild(b);
  if (onX) { const x = document.createElement('button'); x.className = 'x'; x.textContent = xLabel; x.onclick = onX; row.appendChild(x); }
  return row;
}
function renderPhrases() {
  const box = $('#phrases'); box.innerHTML = '';
  if (!phrases.length) box.innerHTML = '<div class="hint">Wpisz tekst i naciśnij ☆, żeby zapisać kwestię na później.</div>';
  phrases.forEach((p, i) => box.appendChild(itemRow(p, () => { if (confirm('Usunąć tę kwestię?')) { phrases.splice(i, 1); renderPhrases(); savePhrases(); } }, '✕')));
}
function renderHistory() {
  const box = $('#history'); box.innerHTML = '';
  history.forEach(h => box.appendChild(itemRow(h, () => { text.value = h; setMode('sufler'); text.focus(); }, '✎')));
}
$('#save').onclick = () => {
  const t = text.value.trim();
  if (!t || phrases.includes(t)) return;
  phrases.push(t); renderPhrases(); savePhrases(); note('Zapisano w gotowych kwestiach.');
};

// ---- postać
async function loadCharacter() {
  const c = await (await fetch('/api/postac')).json();
  $('#char-name').value = c.imie; $('#char-desc').value = c.opis; $('#char-know').value = c.wiedza || '';
  knowLen();
}
function knowLen() {
  const n = $('#char-know').value.length + $('#char-desc').value.length;
  $('#know-len').textContent = `${n} znaków opisu` + (n > 5000 ? ' – dużo, odpowiedzi mogą zwolnić' : '');
}
$('#char-know').addEventListener('input', knowLen);
$('#char-desc').addEventListener('input', knowLen);
$('#char-save').onclick = async () => {
  const r = await fetch('/api/postac', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imie: $('#char-name').value.trim(), opis: $('#char-desc').value.trim(),
                           wiedza: $('#char-know').value.trim() }) });
  note(r.ok ? 'Zapisano postać.' : 'Błąd zapisu postaci.', !r.ok);
};

// ---- ustawienia
const KEYS = ['pitch', 'tempo', 'reverb', 'volume', 'mouth', 'temperature'];
let dragging = false;
function fillSettings(s) {
  if (!s || dragging) return;
  for (const k of KEYS) { const el = $('#' + k); if (s[k] == null) continue; el.value = s[k]; el.nextElementSibling.textContent = (+s[k]).toFixed(2); }
}
let tmr;
for (const k of KEYS) {
  const el = $('#' + k);
  el.addEventListener('pointerdown', () => dragging = true);
  el.addEventListener('pointerup', () => dragging = false);
  el.addEventListener('input', () => {
    el.nextElementSibling.textContent = (+el.value).toFixed(2);
    clearTimeout(tmr);
    tmr = setTimeout(() => send({ type: 'settings', settings: { [k]: +el.value } }), 120);
  });
}

async function loadModels() {
  const { current, models } = await (await fetch('/api/modele')).json();
  const sel = $('#llm');
  sel.innerHTML = '';
  for (const m of (models.length ? models : [current])) {
    const o = document.createElement('option');
    o.value = m; o.textContent = m.replace(/^SpeakLeash\//, '') + (models.length ? '' : ' (niedostępny)');
    o.selected = m === current; sel.appendChild(o);
  }
  sel.onchange = () => { send({ type: 'settings', settings: { llm_model: sel.value } }); note('Wczytuję model… (do 30 s)'); };
}

loadPhrases();
loadCharacter();
loadModels();
connect();
