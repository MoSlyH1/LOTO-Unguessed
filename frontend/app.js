'use strict';

const POOL = 42;
const PICK = 6;

const state = {
  picked: new Set(),
  freq: {},      // number -> count
  maxFreq: 1,
  historyShown: 10,
  historyTotal: 0,
};

const $ = (id) => document.getElementById(id);
const api = (path, opts) => fetch(path, opts).then(async (r) => {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status}).`);
  return data;
});

// ---- toast ----------------------------------------------------------------
let toastTimer;
function toast(msg, isErr) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 3600);
}

// ---- board ----------------------------------------------------------------
function tintFor(n) {
  const c = state.freq[n] || 0;
  const ratio = state.maxFreq ? c / state.maxFreq : 0;        // 0..1
  // cool surface -> warm. Mix toward a muted red as frequency rises.
  const r = Math.round(33 + ratio * 57);
  const g = Math.round(36 + ratio * 23);
  const b = Math.round(51 + ratio * 11);
  return `rgb(${r},${g},${b})`;
}

function buildBoard() {
  const board = $('board');
  board.innerHTML = '';
  for (let n = 1; n <= POOL; n++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ball';
    b.textContent = n;
    b.dataset.n = n;
    b.style.setProperty('--ball-tint', tintFor(n));
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => togglePick(n, b));
    board.appendChild(b);
  }
}

function togglePick(n, el) {
  if (state.picked.has(n)) {
    state.picked.delete(n);
    el.classList.remove('is-picked', 'is-burn');
    el.setAttribute('aria-pressed', 'false');
  } else {
    if (state.picked.size >= PICK) { toast('You already have six. Remove one first.'); return; }
    state.picked.add(n);
    el.classList.add('is-picked');
    el.setAttribute('aria-pressed', 'true');
  }
  refreshPickUI();
}

function refreshPickUI() {
  $('pickCount').textContent = state.picked.size;
  $('checkBtn').disabled = state.picked.size !== PICK;
}

function setBoard(nums) {
  state.picked = new Set(nums);
  document.querySelectorAll('.ball').forEach((el) => {
    const n = Number(el.dataset.n);
    el.classList.toggle('is-picked', state.picked.has(n));
    el.classList.remove('is-burn');
    el.setAttribute('aria-pressed', state.picked.has(n) ? 'true' : 'false');
  });
  refreshPickUI();
}

function clearBoard() { setBoard([]); showEmptyVerdict(); }

// ---- verdict --------------------------------------------------------------
function showEmptyVerdict() {
  $('verdict').className = 'panel verdict';
  $('verdictEmpty').hidden = false;
  $('verdictBody').hidden = true;
}

function levelOf(score) {
  return score < 20 ? 'good' : score < 50 ? 'mod' : 'burn';
}

function renderVerdict(res) {
  $('verdictEmpty').hidden = true;
  const body = $('verdictBody');
  body.hidden = false;

  const lvl = res.drawnBefore ? 'burn' : levelOf(res.score);
  $('verdict').className = 'panel verdict ' + (lvl === 'burn' ? 'state-burn' : lvl === 'good' ? 'state-good' : '');

  // light up the matched/burned balls when it's an exact past draw
  if (res.drawnBefore) {
    res.numbers.forEach((n) => {
      const el = document.querySelector(`.ball[data-n="${n}"]`);
      if (el) { el.classList.remove('is-picked'); el.classList.add('is-burn'); }
    });
  }

  const pct = Math.min(100, Math.round((res.score / 90) * 100));
  const meterLvl = lvl === 'burn' ? 'lvl-burn' : lvl === 'good' ? 'lvl-good' : 'lvl-mod';

  let html = '';
  if (res.drawnBefore) {
    const d = res.match;
    html += `<span class="v-flag burn">● Already drawn</span>
      <p class="v-head">This set won Draw #${d.drawNo}.</p>
      <p class="v-sub">It came up on ${fmtDate(d.date)}. A surprising number of people replay past winning numbers — if this hit again, you'd likely share the prize. Pick a fresh set instead.</p>`;
  } else {
    const flagClass = lvl === 'good' ? 'good' : lvl === 'mod' ? 'mod' : 'burn';
    const flagText = lvl === 'good' ? 'Low-overlap' : lvl === 'mod' ? 'Moderate overlap' : 'Crowded pick';
    const head = lvl === 'good'
      ? 'Few players would land on this.'
      : lvl === 'mod'
        ? 'A bit predictable in places.'
        : 'Lots of people pick sets like this.';
    html += `<span class="v-flag ${flagClass}">● ${flagText}</span>
      <p class="v-head">${head}</p>
      <p class="v-sub">Crowd-overlap score: <b>${res.score}</b> (lower is better). This reflects how shareable the prize would be — not your chance of winning, which never changes.</p>`;
  }

  html += `<div class="meter ${meterLvl}"><i style="width:${pct}%"></i></div>`;

  if (res.reasons && res.reasons.length) {
    html += '<ul class="reasons">' +
      res.reasons.map((x) => `<li><span>${x.text}</span><b>+${x.weight}</b></li>`).join('') +
      '</ul>';
  } else if (!res.drawnBefore) {
    html += '<ul class="reasons"><li class="clean">No crowd-pleasing patterns detected. Nicely spread.</li></ul>';
  }

  body.innerHTML = html;
}

function fmtDate(d) {
  try { return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
  catch { return d; }
}

// ---- generated sets -------------------------------------------------------
function renderSets(sets) {
  const list = $('setList');
  list.innerHTML = '';
  sets.forEach((s) => {
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'set-row';
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    const lvl = s.label === 'Low-overlap' ? 'good' : 'mod';
    row.innerHTML =
      `<div class="mini-balls">${s.numbers.map((n) => `<span class="mini">${n}</span>`).join('')}</div>
       <span class="badge ${lvl}">${s.label}</span>`;
    const load = () => { setBoard(s.numbers); showEmptyVerdict(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    row.addEventListener('click', load);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); load(); } });
    li.appendChild(row);
    list.appendChild(li);
  });
}

// ---- stats ----------------------------------------------------------------
function strip(id, nums) {
  $(id).innerHTML = (nums || []).map((n) => `<span class="mini">${n}</span>`).join('');
}

async function loadStats() {
  const s = await api('/api/stats');
  $('totalDraws').textContent = s.totalDraws;
  state.maxFreq = Math.max(1, ...s.table.map((t) => t.count));
  s.table.forEach((t) => { state.freq[t.number] = t.count; });
  strip('hotStrip', s.hot);
  strip('coldStrip', s.cold);
  strip('overdueStrip', s.overdue);
  // re-tint board now that we have frequencies
  document.querySelectorAll('.ball').forEach((el) => {
    el.style.setProperty('--ball-tint', tintFor(Number(el.dataset.n)));
  });
}

async function loadLastDraw() {
  const { draws } = await api('/api/draws?limit=1');
  if (draws.length) {
    const d = draws[0];
    $('lastDraw').textContent = `Latest: Draw #${d.drawNo} · ${d.numbers.join(' ')}${d.additional ? ' +' + d.additional : ''}`;
  }
}

// ---- recent draws history ---------------------------------------------------
function renderHistory(draws, total) {
  const list = $('historyList');
  list.innerHTML = '';

  if (!draws.length) {
    list.innerHTML = '<li class="history-empty">No draws stored yet. Press “Update from LLDJ”, or run the history backfill.</li>';
  }

  draws.forEach((d) => {
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'set-row history-row';
    row.innerHTML =
      `<div class="mini-balls">${d.numbers.map((n) => `<span class="mini">${n}</span>`).join('')}${
        d.additional ? `<span class="mini" style="opacity:.6">${d.additional}</span>` : ''
      }</div>
       <div class="history-meta">
         <span class="history-draw">#${d.drawNo}</span>
         <span class="history-date">${fmtDate(d.date)}</span>
       </div>`;
    li.appendChild(row);
    list.appendChild(li);
  });

  const moreBtn = $('historyMoreBtn');
  const note = $('historyNote');
  const allShown = state.historyShown >= total;
  moreBtn.hidden = allShown;
  note.hidden = !allShown || total === 0;
}

async function loadHistory(limit) {
  const { draws, total } = await api(`/api/draws?limit=${limit}`);
  state.historyShown = draws.length;
  state.historyTotal = total;
  renderHistory(draws, total);
}

async function doShowMoreHistory() {
  await loadHistory(state.historyShown + 10).catch((e) => toast(e.message, true));
}

// ---- actions --------------------------------------------------------------
async function doCheck() {
  try {
    const res = await api('/api/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ numbers: [...state.picked] }),
    });
    renderVerdict(res);
  } catch (e) { toast(e.message, true); }
}

async function doGenerate() {
  try {
    const { sets } = await api('/api/generate?count=5');
    renderSets(sets);
  } catch (e) { toast(e.message, true); }
}

async function doSurprise() {
  try {
    const { sets } = await api('/api/generate?count=1');
    if (sets.length) { setBoard(sets[0].numbers); showEmptyVerdict(); }
  } catch (e) { toast(e.message, true); }
}

async function doUpdate() {
  const btn = $('updateBtn');
  btn.classList.add('is-busy');
  try {
    const res = await api('/api/update', { method: 'POST' });
    toast(res.message);
    await Promise.all([loadStats(), loadLastDraw(), loadHistory(state.historyShown), doGenerate()]);
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.classList.remove('is-busy');
  }
}

// ---- init -----------------------------------------------------------------
function wire() {
  $('checkBtn').addEventListener('click', doCheck);
  $('clearBtn').addEventListener('click', clearBoard);
  $('surpriseBtn').addEventListener('click', doSurprise);
  $('genBtn').addEventListener('click', doGenerate);
  $('updateBtn').addEventListener('click', doUpdate);
  $('historyMoreBtn').addEventListener('click', doShowMoreHistory);
}

(async function init() {
  buildBoard();
  wire();
  refreshPickUI();
  try {
    await loadStats();
    await loadLastDraw();
    await loadHistory(state.historyShown);
    await doGenerate();
  } catch (e) {
    toast('Could not reach the server. Is the stack running?', true);
  }
})();