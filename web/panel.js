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
      st.querySelector('span').textContent = m.speaking ? 'mówi…' : (m.portraits
        ? `ekranów: ${m.portraits}${m.audio_ready ? '' : ' · kliknij portret, aby włączyć dźwięk'}`
        : 'brak ekranu portretu');
      document.querySelectorAll('#moods button').forEach(b => b.classList.toggle('on', b.dataset.m === m.mood));
      $('#mem').textContent = m.memory ?? 0;
      if (m.twitch) {
        $('#tw-status').textContent = `${m.twitch.message || 'Niepołączono'} · etap: ${m.twitch.stage || 'idle'}${m.twitch.queued ? ` · kolejka: ${m.twitch.queued}` : ''}${m.twitch.dropped ? ` · pominięte: ${m.twitch.dropped}` : ''}`;
        $('#tw-connect').textContent = m.twitch.connected ? 'Połączono' : 'Zapisz i połącz';
        $('#tw-activity').textContent = `Odebrane: ${m.twitch.received || 0} · Odpowiedzi: ${m.twitch.responses || 0}`;
        $('#tw-last').textContent = [m.twitch.last_chat && `Ostatni czat: ${m.twitch.last_chat}`,
          m.twitch.last_event && `Etap: ${m.twitch.last_event}`,
          m.twitch.last_response && `Ostatnia odpowiedź: ${m.twitch.last_response}`,
          m.twitch.last_error && `Błąd: ${m.twitch.last_error}`].filter(Boolean).join(' · ');
      }
      fillSettings(m.settings);
    } else if (m.type === 'said') {
      note(`Mówi (start po ${m.ms} ms)`);
    } else if (m.type === 'improv_text') {
      live.textContent = m.text;
      if (m.done) {
        if (m.review) { text.value = m.text; setMode('sufler'); note('Popraw tekst, jeśli trzeba, i naciśnij Powiedz.'); }
        else note(`Gotowe (${(m.ms / 1000).toFixed(1)} s)`);
      }
    } else if (m.type === 'story') {
      showStory(m);
    } else if (m.type === 'story_appended') {
      $('#story').value = ''; localStorageSet('story', '');
      note(`Dodano do gawędy – w kolejce jest teraz ${m.total} fragmentów. Możesz wkleić następną część.`);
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
  if (!t) { note('Wpisz tekst albo wybierz gotową kwestię.', true); return false; }
  if (!send({ type: 'say', text: t })) return false;
  note('Generuję głos…');
  remember(t);
  return true;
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
  document.body.classList.toggle('mode-gaweda', m === 'gaweda');
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  text.placeholder = m === 'sufler'
    ? 'Co ma powiedzieć obraz? (Ctrl+Enter = powiedz)'
    : 'Np. „Gracz w czerwonej bluzie skłamał – wyśmiej go” albo słowa gracza (Ctrl+Enter = reżyseria)';
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
setMode(mode);

$('#say').onclick = () => { if (say(text.value)) { text.value = ''; text.focus(); } };
$('#direct').onclick = () => improvise('direct');
$('#player').onclick = () => improvise('player');
$('#forget').onclick = () => { send({ type: 'forget' }); note('Postać zapomniała dotychczasową rozmowę.'); };
document.querySelectorAll('.stop').forEach(b => b.onclick = () => send({ type: 'stop' }));
text.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (mode === 'sufler' ? $('#say') : $('#direct')).click(); }
});
document.querySelectorAll('#moods button').forEach(b => b.onclick = () => send({ type: 'mood', mood: b.dataset.m }));

// ---- gotowe kwestie
async function loadPhrases() {
  try {
    const r = await fetch('/api/kwestie');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    phrases = Array.isArray(data) ? data.filter(p => typeof p === 'string') : [];
    renderPhrases();
  } catch (e) { note(`Nie udało się wczytać gotowych kwestii: ${e.message}`, true); }
}
async function savePhrases() {
  const r = await fetch('/api/kwestie', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(phrases) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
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
  if (!t) { note('Najpierw wpisz kwestię, którą chcesz zapisać.', true); return; }
  if (phrases.includes(t)) { note('Ta kwestia jest już na liście.'); return; }
  phrases.push(t); renderPhrases();
  savePhrases().then(() => note('Zapisano gotową kwestię. Kliknij ją na liście, aby portret ją wypowiedział.'))
    .catch(e => { note(`Nie udało się zapisać kwestii: ${e.message}`, true); loadPhrases(); });
};

// ---- postać
async function loadCharacter() {
  const c = await (await fetch('/api/postac')).json();
  $('#char-name').value = c.imie; $('#char-desc').value = c.opis;
  $('#char-behavior').value = c.zachowanie || '';
  knowLen();
}
function knowLen() {
  const n = $('#char-desc').value.length + $('#char-behavior').value.length;
  $('#know-len').textContent = `${n} znaków opisu i instrukcji postaci`;
}
$('#char-desc').addEventListener('input', knowLen);
$('#char-behavior').addEventListener('input', knowLen);
$('#char-save').onclick = async () => {
  try {
    const r = await fetch('/api/postac', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imie: $('#char-name').value.trim(), opis: $('#char-desc').value.trim(),
                             zachowanie: $('#char-behavior').value.trim() }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    note('Zapisano postać i jej sposób zachowania.');
  } catch (e) { note(`Nie udało się zapisać postaci: ${e.message}`, true); }
};

async function loadKnowledgeBase() {
  try {
    const r = await fetch('/api/baza-wiedzy');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    const root = $('#knowledge-categories'); root.replaceChildren();
    for (const category of data.categories || []) {
      const card = document.createElement('section'); card.className = 'knowledge-card';
      const title = document.createElement('h3'); title.textContent = category.title;
      const about = document.createElement('p'); about.className = 'hint'; about.textContent = category.about;
      const area = document.createElement('textarea'); area.dataset.knowledgeId = category.id;
      area.placeholder = 'Dodaj krótkie fakty, wspomnienia, nazwy i szczegóły…'; area.value = category.content || '';
      card.append(title, about, area); root.appendChild(card);
    }
  } catch (e) { note(`Nie udało się wczytać bazy wiedzy: ${e.message}`, true); }
}
$('#knowledge-save').onclick = async () => {
  const categories = Object.fromEntries([...document.querySelectorAll('[data-knowledge-id]')]
    .map(area => [area.dataset.knowledgeId, area.value.trim()]));
  try {
    const r = await fetch('/api/baza-wiedzy', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categories }) });
    const result = await r.json();
    if (!r.ok || !result.ok) throw new Error(result.message || `HTTP ${r.status}`);
    note(`Zapisano ${result.categories} kategorii gawędziarza.`);
  } catch (e) { note(`Nie udało się zapisać bazy wiedzy: ${e.message}`, true); }
};

// ---- Twitch IRC: sekret pobieramy wyłącznie z formularza i nie odsyłamy go do przeglądarki
async function loadTwitchConfig() {
  const c = await (await fetch('/api/twitch')).json();
  $('#tw-channel').value = c.channel || '';
  $('#tw-user').value = c.username || '';
  $('#tw-token-state').textContent = c.token_set ? 'Token zapisany lokalnie.' : 'Token nie jest ustawiony.';
}
$('#tw-connect').onclick = async () => {
  const b = $('#tw-connect'); b.disabled = true;
  try {
    const r = await fetch('/api/twitch', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: $('#tw-channel').value, username: $('#tw-user').value, token: $('#tw-token').value }) });
    const result = await r.json();
    if (!result.ok) { note(result.message || 'Nie udało się zapisać ustawień Twitcha.', true); return; }
    $('#tw-token').value = '';
    $('#tw-token-state').textContent = result.token_set ? 'Token zapisany lokalnie.' : 'Brak tokenu OAuth.';
    send({ type: 'twitch_start' });
    note('Łączę z czatem Twitcha…');
  } catch (e) { note(`Błąd konfiguracji Twitcha: ${e.message}`, true); }
  finally { b.disabled = false; }
};
$('#tw-disconnect').onclick = () => { send({ type: 'twitch_stop' }); note('Rozłączam Twitcha…'); };

// ---- ustawienia
const KEYS = ['pitch', 'tempo', 'reverb', 'volume', 'mouth', 'fire', 'snore', 'temperature', 'story_tempo', 'story_gap'];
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
  const { current, models, gemini_key } = await (await fetch('/api/modele')).json();
  const sel = $('#llm');
  sel.innerHTML = '';
  const list = models.includes(current) ? models : [current, ...models];
  for (const m of list) {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = m.startsWith('gemini:')
      ? `☁ ${m.slice(7)} (chmura${gemini_key ? '' : ' – brak klucza'})`
      : `💻 ${m.replace(/^SpeakLeash\//, '')} (lokalnie)`;
    o.selected = m === current; sel.appendChild(o);
  }
  $('#gem-key').placeholder = gemini_key ? 'klucz zapisany – wklej nowy, aby zmienić' : 'wklej klucz API z AI Studio';
  sel.onchange = () => {
    send({ type: 'settings', settings: { llm_model: sel.value } });
    note(sel.value.startsWith('gemini:') ? 'Przełączono na Gemini (chmura).' : 'Wczytuję model lokalny… (do 30 s)');
  };
}
$('#gem-save').onclick = async () => {
  note('Sprawdzam klucz…');
  const r = await (await fetch('/api/gemini', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: $('#gem-key').value.trim() }) })).json();
  $('#gem-key').value = '';
  note(r.message, !r.ok);
  loadModels();
};

// ---- gawęda
try { $('#story').value = localStorageGet('story') || ''; $('#story-title').value = localStorageGet('storyTitle') || ''; } catch { /* brak */ }
$('#story').addEventListener('input', () => localStorageSet('story', $('#story').value));
$('#story-title').addEventListener('input', () => localStorageSet('storyTitle', $('#story-title').value));
$('#story-start').onclick = () => {
  const text = $('#story').value.trim();
  if (!text) { note('Wklej najpierw tekst gawędy.', true); return; }
  send({ type: 'story_start', text, title: $('#story-title').value.trim() });
};
$('#story-append').onclick = () => {
  const text = $('#story').value.trim();
  if (!text) { note('Wklej kolejną część gawędy.', true); return; }
  send({ type: 'story_append', text, title: $('#story-title').value.trim() });
};
$('#story-pause').onclick =() => send({ type: 'story_pause', now: true });
$('#story-resume').onclick = () => send({ type: 'story_resume' });
$('#story-stop').onclick = () => send({ type: 'story_stop' });
const STORY_STATE = { idle: 'nie trwa', playing: 'opowiada', paused: 'pauza – kliknij „Wznów”', twitch: 'pauza – odpowiada widzom' };
function showStory(m) {
  const pct = m.total ? Math.round(100 * m.idx / m.total) : 0;
  $('#story-state').innerHTML = `Gawęda <b>${STORY_STATE[m.state] || m.state}</b>` +
    (m.total ? ` · ${m.idx}/${m.total} (${pct}%)` : '') + (m.note ? ` · ${m.note}` : '') +
    (m.current ? `<br><i>„${m.current.replace(/</g, '&lt;')}”</i>` : '');
}

async function loadFillers() {
  try {
    const cats = await (await fetch('/api/przerywniki')).json();
    if (!cats.length) return;
    const box = $('#fillers'); box.innerHTML = '';
    for (const c of cats) {
      const b = document.createElement('button');
      b.textContent = `${c.title} (${c.count})`;
      b.onclick = () => send({ type: 'filler', cat: c.cat });
      box.appendChild(b);
    }
  } catch { /* stary serwer bez przerywników */ }
}

loadFillers();
loadPhrases();
loadCharacter();
loadKnowledgeBase();
loadModels();
loadTwitchConfig();
connect();
