'use strict';
/* ======================================================================
   Race Compare – front end
   Flow: pick race 1 + race 2  ->  pick athlete  ->  comparison
   ====================================================================== */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WS_EVENT = id => `https://obasen.orientering.se/winsplits/online/en/default.asp?page=classes&databaseId=${id}`;
const WS_CLASS = (id, cat) => `https://obasen.orientering.se/winsplits/online/en/default.asp?page=table&databaseId=${id}&categoryId=${cat}`;

const api = async url => {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
};

const state = { races: [null, null], athletes: [null, null], pairs: [], step: 1, mode: 'compare' };
let LBL = ['Race 1', 'Race 2'];

/* ------------------------------------------------------------ formatting */
function fmt(sec, opts = {}) {
  if (sec == null || isNaN(sec)) return '–';
  const neg = sec < 0; sec = Math.round(Math.abs(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const body = h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  return (neg ? '−' : opts.plus ? '+' : '') + body;
}
const pct = (v, d = 1) => (v == null || isNaN(v)) ? '–' : v.toFixed(d) + '%';
const nameKey = n => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');

function heat(p) { // background for % behind best split
  if (p == null) return '';
  if (p <= 0.5) return '#bbf7d0';
  if (p <= 5) return '#dcfce7';
  if (p <= 12) return '#f7fee7';
  if (p <= 25) return '#fef9c3';
  if (p <= 45) return '#fed7aa';
  return '#fecaca';
}

/* --------------------------------------------------------------- stage UI */
function setStep(n) {
  state.step = n;
  ['s1', 's2', 's3'].forEach((id, i) => { $('#' + id).hidden = i + 1 !== n; });
  document.querySelectorAll('#steps li').forEach(li => {
    const k = +li.dataset.step;
    li.classList.toggle('on', k === n);
    li.classList.toggle('done', k < n);
  });
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('#steps li').forEach(li => li.addEventListener('click', () => {
  const k = +li.dataset.step;
  if (k < state.step) setStep(k);
}));
function showError(msg) { const e = $('#error'); e.hidden = !msg; e.textContent = msg || ''; }

/* ------------------------------------------------------- step 1: pickers */
function buildPicker(i) {
  const el = document.createElement('div');
  el.className = 'card picker';
  el.innerHTML = `
    <h3><span class="dot d${i + 1}"></span> Race ${i + 1}</h3>
    <div class="row">
      <input type="search" class="q" placeholder="Search event name, or paste WinSplits link" autocomplete="off">
      <select class="range" title="How far back to search">
        <option value="week">Last week</option><option value="month" selected>Last month</option>
        <option value="year">Last year</option><option value="all">All time</option>
      </select>
    </div>
    <div class="list"><div class="empty">Loading recent uploads…</div></div>
    <div class="picked"></div>`;
  const q = el.querySelector('.q'), range = el.querySelector('.range'), list = el.querySelector('.list');
  let timer = null, seq = 0, events = [];

  const renderList = () => {
    if (!events.length) { list.innerHTML = '<div class="empty">No events found. Try “All time”, or paste a link.</div>'; return; }
    list.innerHTML = events.map(e => `<button class="item p${i + 1}${state.races[i] && state.races[i].id === e.id ? ' sel' : ''}" data-id="${e.id}">
      <b>${esc(e.name)}</b><small>${esc(e.date)} · ${esc(e.organiser)} · ${esc(e.country)} · ${e.classes} classes</small></button>`).join('');
  };
  const load = async () => {
    const my = ++seq;
    const text = q.value.trim();
    const link = text.match(/databaseId=(\d+)/i) || (/^\d{4,}$/.test(text) ? [0, text] : null);
    if (link) { await choose(+link[1]); return; }
    list.innerHTML = '<div class="empty"><span class="spin"></span> Searching WinSplits…</div>';
    try {
      const r = await api(`/api/events?q=${encodeURIComponent(text)}&range=${text && range.value !== 'all' ? 'year' : range.value}`);
      if (my !== seq) return;
      events = r; renderList();
    } catch (e) { list.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  const choose = async id => {
    showError('');
    el.querySelector('.picked').textContent = 'Loading event…';
    try {
      const ev = await api(`/api/event/${id}`);
      state.races[i] = ev;
      el.querySelector('.picked').innerHTML = `Selected: <b>${esc(ev.name)}</b> (${esc(ev.date || '')}, ${ev.classes.length} classes) · <a target="_blank" rel="noopener" href="${WS_EVENT(id)}">view on WinSplits</a>`;
      renderList(); updateNext();
    } catch (e) { el.querySelector('.picked').textContent = ''; showError(e.message); }
  };
  el.addEventListener('click', e => { const b = e.target.closest('.item'); if (b) choose(+b.dataset.id); });
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 350); });
  range.addEventListener('change', load);
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(timer); load(); } });
  load();
  el.choose = choose;
  return el;
}
const pickers = [buildPicker(0), buildPicker(1)];
pickers.forEach(p => $('#pickers').appendChild(p));

function updateNext() {
  const rerun = state.mode === 'rerun';
  const ok = state.races[0] && (rerun || state.races[1]);
  $('#toStep2').disabled = !ok;
  $('#s1hint').textContent = !ok ? (rerun ? 'Choose a race.' : 'Choose a race in both boxes.')
    : (!rerun && state.races[0].id === state.races[1].id
      ? 'Same event in both boxes: you’ll compare one athlete’s two different classes / courses.' : 'Ready.');
}
function setMode(m) {
  state.mode = m;
  const rerun = m === 'rerun';
  pickers[1].hidden = rerun;
  pickers[0].querySelector('h3').lastChild.textContent = rerun ? ' Race to re-run' : ' Race 1';
  $('#modeBtn').textContent = rerun ? '← Back to comparing two races' : 'Or: estimate a second run of one race';
  $('#s1lead').textContent = rerun
    ? 'Pick the race. Next you’ll choose the athlete and get an estimate of how a second run (knowing the course and routes) would go.'
    : 'Search WinSplits Online for each race, or paste a WinSplits link. Recent uploads appear automatically. To compare two courses from the same event, pick the same event in both boxes.';
  updateNext();
}
$('#modeBtn').addEventListener('click', () => setMode(state.mode === 'rerun' ? 'compare' : 'rerun'));

/* ---------------------------------------------------- step 2: athletes */
$('#toStep2').addEventListener('click', loadAthletes);
$('#back1').addEventListener('click', () => setStep(1));

async function loadAthletes() {
  showError('');
  setStep(2);
  const rerun = state.mode === 'rerun';
  const [a, b] = state.races;
  $('#chosen').innerHTML = (rerun ? [a] : [a, b]).map((r, i) => `<div class="card c${i + 1}"><small>${rerun ? 'Race to re-run' : 'Race ' + (i + 1)}</small><b>${esc(r.name)}</b><small>${esc(r.date || '')}</small></div>`).join('');
  $('#chosen').classList.toggle('one', rerun);
  $('#athleteLoad').hidden = false; $('#athleteBox').hidden = true;
  document.querySelector('details.manual').hidden = rerun;
  try {
    const [la, lb] = await Promise.all([api(`/api/event/${a.id}/athletes`), rerun ? Promise.resolve([]) : api(`/api/event/${b.id}/athletes`)]);
    state.athletes = [la, lb];
    state.pairs = [];
    if (rerun) {
      la.forEach(x => state.pairs.push({ a: x, b: null }));
    } else if (a.id === b.id) {
      // same event: athletes who appear in two different classes
      const by = new Map();
      la.forEach(x => { const k = nameKey(x.name); if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
      by.forEach(v => { if (v.length > 1) state.pairs.push({ a: v[0], b: v[1] }); });
    } else {
      const mapB = new Map();
      lb.forEach(x => { if (!mapB.has(nameKey(x.name))) mapB.set(nameKey(x.name), []); mapB.get(nameKey(x.name)).push(x); });
      const seen = new Set();
      la.forEach(x => {
        const k = nameKey(x.name);
        if (seen.has(k) || !mapB.has(k)) return;
        seen.add(k);
        state.pairs.push({ a: x, b: mapB.get(k)[0] });
      });
    }
    state.pairs.sort((p, q) => p.a.name.localeCompare(q.a.name));
    $('#athleteTitle').textContent = rerun ? 'Choose the athlete' : (a.id === b.id ? 'Athletes who ran more than one class in this event' : 'Athletes found in both races');
    $('#athleteLoad').hidden = true; $('#athleteBox').hidden = false;
    renderAthletes();
    const opts = l => l.slice().sort((x, y) => x.name.localeCompare(y.name)).map(x => `<option value="${x.cat}|${esc(x.name)}">${esc(x.name)} – ${esc(x.className)} (${esc(x.club)})</option>`).join('');
    $('#manA').innerHTML = opts(la); $('#manB').innerHTML = opts(lb.length ? lb : la);
    $('#athleteSearch').focus();
  } catch (e) { $('#athleteLoad').hidden = true; showError(e.message); }
}

function renderAthletes() {
  const q = $('#athleteSearch').value.trim().toLowerCase();
  const rerun = state.mode === 'rerun';
  const rows = state.pairs.filter(p => !q || (p.a.name + ' ' + p.a.club + ' ' + (p.b ? p.b.club : '')).toLowerCase().includes(q));
  const empty = rerun ? 'No match.' : (state.races[0].id === state.races[1].id
    ? 'Nobody in this event is listed in two classes. Pick two different events, or use “Match manually”.'
    : 'No athlete appears in both races under the same name. Use “Match manually” below.');
  $('#athleteList').innerHTML = rows.length
    ? rows.slice(0, 300).map(p => `<button class="item" data-k="${esc(nameKey(p.a.name))}" data-c="${p.a.cat}"><b>${esc(p.a.name)}</b>
        <small>${rerun ? `${esc(p.a.className)}${p.a.pos ? ' (#' + p.a.pos + ')' : ''} · ${esc(p.a.club)}`
          : `${esc(p.a.className)}${p.a.pos ? ' (#' + p.a.pos + ')' : ''} → ${esc(p.b.className)}${p.b.pos ? ' (#' + p.b.pos + ')' : ''} · ${esc(p.a.club)}`}</small></button>`).join('')
    : `<div class="empty">${state.pairs.length ? 'No match.' : empty}</div>`;
}
$('#athleteSearch').addEventListener('input', renderAthletes);
$('#athleteList').addEventListener('click', e => {
  const b = e.target.closest('.item'); if (!b) return;
  const p = state.pairs.find(x => nameKey(x.a.name) === b.dataset.k && String(x.a.cat) === b.dataset.c);
  if (!p) return;
  if (state.mode === 'rerun') runRerun(p.a); else runCompare(p.a, p.b);
});
$('#manGo').addEventListener('click', () => {
  const pick = (sel, list) => { const [cat, name] = sel.value.split('|'); return list.find(x => String(x.cat) === cat && x.name === name); };
  const a = pick($('#manA'), state.athletes[0]), b = pick($('#manB'), state.athletes[1]);
  if (a && b) runCompare(a, b);
});

/* ------------------------------------------------------------ analysis */
const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

function analyse(data, athleteName) {
  const key = nameKey(athleteName);
  const all = data.runners;
  const ok = all.filter(r => r.status === 'ok');
  const me = all.find(r => nameKey(r.name) === key);
  const n = data.controls.length;
  const out = { data, me, ok, n, valid: !!(me && me.status === 'ok' && ok.length) };
  if (!out.valid) return out;

  const best = [], bestCum = [];
  for (let i = 0; i < n; i++) best.push(Math.min(...ok.map(r => r.legs[i].t)));
  let run = 0; best.forEach(b => { run += b; bestCum.push(run); });
  const superman = run;
  const winner = ok.reduce((a, b) => (b.total < a.total ? b : a));
  const rank = 1 + ok.filter(r => r.total < me.total).length;

  let wRun = 0, mRun = 0;
  const legs = me.legs.map((l, i) => {
    const behind = l.t - best[i];
    wRun += winner.legs[i].t; mRun += l.t;
    return { i, label: data.controls[i], t: l.t, best: best[i], behind, pct: behind / best[i] * 100, rank: l.rank, loss: l.loss || 0,
      cumBehindWin: mRun - wRun, cum: me.cum[i] && me.cum[i].t, cumRank: me.cum[i] && me.cum[i].rank };
  });
  const lossTotal = me.loss || legs.reduce((s, l) => s + l.loss, 0);
  const behindWinner = me.total - winner.total;
  const behindSuper = me.total - superman;
  const lossPctWin = lossTotal / winner.total * 100;
  const half = Math.ceil(n / 2);
  const gapOf = ls => ls.reduce((s, l) => s + l.behind, 0) / ls.reduce((s, l) => s + l.best, 0) * 100;
  const sorted = legs.slice().sort((a, b) => a.best - b.best);
  const third = Math.ceil(n / 3);
  const bins = n >= 6 ? [sorted.slice(0, third), sorted.slice(third, 2 * third), sorted.slice(2 * third)] : null;

  Object.assign(out, {
    best, bestCum, superman, winner, rank, field: ok.length, legs, lossTotal,
    total: me.total, winnerTotal: winner.total,
    behindWinner, pctWinner: behindWinner / winner.total * 100,
    behindSuper, pctSuper: behindSuper / superman * 100,
    lossPct: lossTotal / me.total * 100, lossPctWin,
    speedGapPct: behindWinner / winner.total * 100 - lossPctWin,
    top3: legs.filter(l => l.rank && l.rank <= 3).length,
    near: legs.filter(l => l.pct <= 10).length,
    bad: legs.filter(l => l.pct >= 30).length,
    consistency: sd(legs.map(l => l.pct)),
    firstHalf: gapOf(legs.slice(0, half)), secondHalf: gapOf(legs.slice(half)),
    worst: legs.slice().sort((a, b) => b.behind - a.behind)[0],
    lossLegs: legs.filter(l => l.loss > 0).length,
    bins: bins && bins.map(b => gapOf(b)),
    // progression: x = share of superman time, y = % of superman time lost so far
    prog: [{ x: 0, y: 0 }].concat(legs.map((l, i) => ({ x: bestCum[i] / superman * 100, y: ((l.cum ?? 0) - bestCum[i]) / superman * 100, label: l.label }))),
  });
  return out;
}

/* ---------------------------------------------------- step 3: compare */
async function runCompare(a, b) {
  showError('');
  setStep(3);
  $('#results').innerHTML = '<div class="loading"><span class="spin"></span> Crunching splits…</div>';
  try {
    const [da, db] = await Promise.all([
      api(`/api/event/${state.races[0].id}/class/${a.cat}`),
      api(`/api/event/${state.races[1].id}/class/${b.cat}`),
    ]);
    const A = analyse(da, a.name), B = analyse(db, b.name);
    const url = new URL(location.href);
    url.search = new URLSearchParams({ a: state.races[0].id, b: state.races[1].id, n: a.name, ca: a.cat, cb: b.cat }).toString();
    LBL = state.races[0].id === state.races[1].id ? [`Course 1 (${esc(da.className)})`, `Course 2 (${esc(db.className)})`] : ['Race 1', 'Race 2'];
    history.replaceState(null, '', url);
    renderResults(A, B, a.name, [a, b]);
  } catch (e) { $('#results').innerHTML = ''; showError(e.message); }
}

function renderResults(A, B, name, picks, extraHtml = '') {
  const R = [A, B];
  const invalid = R.map((r, i) => r.valid ? null : `${LBL[i]}: ${name} has no complete valid set of splits (mispunch, DNF or missing splits), so this race can’t be compared leg by leg.`).filter(Boolean);
  let html = `
  <div class="hero"><h1>${esc(name)}</h1>
    <div class="sub">${state.mode === 'rerun' ? esc(A.data.event.name) + ' · actual run vs estimated second run'
      : A.data.event.id === B.data.event.id ? esc(A.data.event.name) + ' · <span class="dot d1"></span> ' + LBL[0] + ' vs <span class="dot d2"></span> ' + LBL[1]
      : esc(A.data.event.name) + ' <span class="dot d1"></span> vs <span class="dot d2"></span> ' + esc(B.data.event.name)}</div>
    <div class="share"><button class="btn" id="copyLink">Copy shareable link</button><button class="btn" id="again">Choose another athlete</button></div>
  </div>`;
  html += extraHtml;
  if (invalid.length) html += `<div class="error">${invalid.map(esc).join('<br>')}</div>`;

  html += '<div class="racecards">' + R.map((r, i) => {
    const ev = r.data.event, p = picks[i];
    if (!r.valid) return `<div class="rc c${i + 1}"><h3>${esc(ev.name)}</h3><div class="meta">${esc(ev.date || '')} · ${esc(r.data.className)}</div><p>No valid result.</p></div>`;
    return `<div class="rc c${i + 1}"><h3>${esc(ev.name)}</h3>
      <div class="meta">${esc(ev.date || '')} · ${esc(r.data.className)} · ${r.n} legs · <a target="_blank" rel="noopener" href="${WS_CLASS(ev.id, p.cat)}">WinSplits ↗</a></div>
      <div class="kpis">
        <div class="kpi"><div class="v">${r.rank}<span style="font-size:13px;color:var(--mute)">/${r.field}</span></div><div class="l">Place</div></div>
        <div class="kpi"><div class="v">${fmt(r.total)}</div><div class="l">Time</div></div>
        <div class="kpi"><div class="v">${pct(r.pctWinner)}</div><div class="l">Behind winner</div></div>
      </div></div>`;
  }).join('') + '</div>';

  if (A.valid && B.valid) {
    html += compareTable(A, B) + insightsCard(A, B) + chartsCard(A, B);
  }
  html += splitsCard(R);
  $('#results').innerHTML = html;

  $('#copyLink').onclick = e => { navigator.clipboard.writeText(location.href); e.target.textContent = 'Link copied ✓'; };
  $('#again').onclick = () => setStep(2);
  if (state.mode === 'rerun') bindRerunControls();
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('.splitpane').forEach(p => p.hidden = p.dataset.i !== b.dataset.i);
  });
}

/* ---- comparison table */
function row(label, a, b, o = {}) {
  // o.lower: lower is better (default). o.diff: numeric diff fn result for display. o.sub: explanatory text
  const d = b.num - a.num;
  const tol = o.tol ?? 0.0001;
  let cls = 'same', arrow = '';
  if (Math.abs(d) > tol && !o.neutral) { const better = o.higher ? d > 0 : d < 0; cls = better ? 'better' : 'worse'; arrow = d < 0 ? '▼' : '▲'; }
  else if (o.neutral && Math.abs(d) > tol) arrow = d < 0 ? '▼' : '▲';
  return `<tr><td class="name">${esc(label)}${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</td><td>${a.txt}</td><td>${b.txt}</td>
    <td class="${cls}">${arrow} ${o.dfmt ? o.dfmt(d) : ''}</td></tr>`;
}
const signed = (v, f) => (v > 0 ? '+' : v < 0 ? '−' : '') + f(Math.abs(v));

function compareTable(A, B) {
  const T = (x, f) => ({ num: x, txt: f(x) });
  const pp = v => signed(v, x => x.toFixed(1)) + ' pts';
  const rows = [
    row('Place in class', T(A.rank / A.field * 100, v => `${A.rank}/${A.field}`), T(B.rank / B.field * 100, v => `${B.rank}/${B.field}`), { sub: 'Change shown as share of the field', dfmt: v => signed(v, x => x.toFixed(0)) + ' pts of field', tol: 0.5 }),
    row('Time behind winner', T(A.behindWinner, v => fmt(v)), T(B.behindWinner, v => fmt(v)), { sub: 'Raw time – races differ in length, so see % below', neutral: true, dfmt: v => signed(v, x => fmt(x)), tol: 1 }),
    row('% behind winner', T(A.pctWinner, pct), T(B.pctWinner, pct), { sub: 'Best way to compare races of different length', dfmt: pp, tol: 0.05 }),
    row('Time behind “superman”', T(A.behindSuper, v => fmt(v)), T(B.behindSuper, v => fmt(v)), { sub: 'vs. sum of best splits in class (raw time)', neutral: true, dfmt: v => signed(v, x => fmt(x)), tol: 1 }),
    row('% behind superman', T(A.pctSuper, pct), T(B.pctSuper, pct), { dfmt: pp, tol: 0.05 }),
    row('Time loss', T(A.lossTotal, v => fmt(v)), T(B.lossTotal, v => fmt(v)), { sub: 'Time lost on mistakes (WinSplits figure, or estimated if it has none)', neutral: true, dfmt: v => signed(v, x => fmt(x)), tol: 1 }),
    row('Time loss as % of your time', T(A.lossPct, pct), T(B.lossPct, pct), { sub: 'Mistake cost, fair across race lengths', dfmt: pp, tol: 0.05 }),
    row('Gap without time loss', T(A.speedGapPct, pct), T(B.speedGapPct, pct), { sub: '% behind winner minus time loss: pure speed/route gap', dfmt: pp, tol: 0.05 }),
    row('Legs within 10% of best', T(A.near / A.n * 100, v => `${A.near}/${A.n}`), T(B.near / B.n * 100, v => `${B.near}/${B.n}`), { higher: true, dfmt: v => signed(v, x => x.toFixed(0)) + ' pts of legs', tol: 0.5 }),
    row('Legs 30%+ behind best', T(A.bad / A.n * 100, v => `${A.bad}/${A.n}`), T(B.bad / B.n * 100, v => `${B.bad}/${B.n}`), { dfmt: v => signed(v, x => x.toFixed(0)) + ' pts of legs', tol: 0.5 }),
    row('Consistency (spread of leg %)', T(A.consistency, v => v.toFixed(1)), T(B.consistency, v => v.toFixed(1)), { sub: 'Lower = steadier race', dfmt: v => signed(v, x => x.toFixed(1)), tol: 0.1 }),
    row('First half of race: % behind best', T(A.firstHalf, pct), T(B.firstHalf, pct), { dfmt: pp, tol: 0.05 }),
    row('Second half of race: % behind best', T(A.secondHalf, pct), T(B.secondHalf, pct), { dfmt: pp, tol: 0.05 }),
  ];
  return `<div class="cardwide"><h3>Side by side</h3>
    <table class="cmp"><thead><tr><th>Measure</th><th><span class="dot d1"></span> ${LBL[0]}</th><th><span class="dot d2"></span> ${LBL[1]}</th><th>Change</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>
    <div class="note">Green = improved from ${LBL[0]} to ${LBL[1]}, red = got worse. “Superman” is the sum of the fastest split on every leg in the class.</div></div>`;
}

/* ---- automatic insights */
function insightsCard(A, B) {
  const L = [];
  const add = (cls, t) => L.push(`<li class="${cls}">${t}</li>`);
  const dGap = B.pctWinner - A.pctWinner;
  if (Math.abs(dGap) < 0.5) add('info', `<b>About the same overall.</b> You were ${pct(A.pctWinner)} behind the winner in ${LBL[0]} and ${pct(B.pctWinner)} in ${LBL[1]}.`);
  else add(dGap < 0 ? 'good' : 'bad', `<b>${dGap < 0 ? 'Closer to the winner' : 'Further from the winner'} in ${LBL[1]}.</b> ${pct(A.pctWinner)} behind in ${LBL[0]} (${fmt(A.behindWinner)}) vs ${pct(B.pctWinner)} in ${LBL[1]} (${fmt(B.behindWinner)}) – a swing of ${Math.abs(dGap).toFixed(1)} percentage points.`);

  // mistakes vs speed
  const dLoss = B.lossPctWin - A.lossPctWin, dSpeed = B.speedGapPct - A.speedGapPct;
  if (Math.abs(dLoss) >= 0.5 || Math.abs(dSpeed) >= 0.5) {
    const main = Math.abs(dLoss) > Math.abs(dSpeed) ? 'mistakes' : 'speed';
    add(dGap <= 0 ? 'good' : 'bad', `<b>${main === 'mistakes' ? 'The change came from time loss' : 'The change came from running speed / route'}.</b> Time loss cost ${fmt(A.lossTotal)} (${A.lossPctWin.toFixed(1)}% of winner’s time) in ${LBL[0]} and ${fmt(B.lossTotal)} (${B.lossPctWin.toFixed(1)}%) in ${LBL[1]}. Without time loss you’d have been ${pct(A.speedGapPct)} vs ${pct(B.speedGapPct)} behind.`);
  } else add('info', `<b>Mistake cost was similar.</b> Time loss was ${fmt(A.lossTotal)} vs ${fmt(B.lossTotal)}.`);

  // share of gap that is mistakes
  [A, B].forEach((r, i) => {
    if (r.behindWinner > 30 && r.lossTotal > 0) {
      const share = Math.max(0, Math.min(100, r.lossTotal / r.behindWinner * 100));
      add(share > 60 ? 'bad' : 'info', `<b>${LBL[i]}:</b> about ${share.toFixed(0)}% of your gap to the winner was time loss (${fmt(r.lossTotal)} of ${fmt(r.behindWinner)}).`);
    }
  });

  // worst legs
  const w = r => r.worst && r.worst.behind > 20 ? `leg ${r.worst.i + 1} (${esc(r.worst.label)}) cost ${fmt(r.worst.behind)} vs best split, ${pct(r.worst.pct, 0)} behind` : null;
  if (w(A) || w(B)) add('info', `<b>Biggest single leg.</b> ${LBL[0]}: ${w(A) || 'no leg lost more than 20 s'}. ${LBL[1]}: ${w(B) || 'no leg lost more than 20 s'}.`);

  // fade / fast start
  const fade = r => r.secondHalf - r.firstHalf;
  const fd = [A, B].map(fade);
  const f = v => Math.abs(v) < 2 ? 'even through the race' : v > 0 ? `faded (${v.toFixed(1)} pts worse in 2nd half)` : `finished stronger (${Math.abs(v).toFixed(1)} pts better in 2nd half)`;
  add('info', `<b>Pacing.</b> ${LBL[0]}: ${f(fd[0])}. ${LBL[1]}: ${f(fd[1])}.`);

  // consistency
  const dc = B.consistency - A.consistency;
  if (Math.abs(dc) >= 0.8) add(dc < 0 ? 'good' : 'bad', `<b>${dc < 0 ? 'Steadier' : 'Less steady'} in ${LBL[1]}.</b> ${B.near}/${B.n} legs within 10% of the best split (vs ${A.near}/${A.n} in ${LBL[0]}); ${B.bad} legs 30%+ behind (vs ${A.bad}).`);

  // leg length
  if (A.bins && B.bins) {
    const names = ['short', 'medium', 'long'];
    const diffs = A.bins.map((v, k) => B.bins[k] - v);
    const k = diffs.reduce((m, v, idx) => Math.abs(v) > Math.abs(diffs[m]) ? idx : m, 0);
    if (Math.abs(diffs[k]) >= 2) add(diffs[k] < 0 ? 'good' : 'bad', `<b>Leg length.</b> Biggest change was on ${names[k]} legs: ${pct(A.bins[k])} behind best in ${LBL[0]} → ${pct(B.bins[k])} in ${LBL[1]}.`);
    else add('info', `<b>Leg length.</b> Short / medium / long legs: ${A.bins.map(v => pct(v, 0)).join(' / ')} behind best in ${LBL[0]}, ${B.bins.map(v => pct(v, 0)).join(' / ')} in ${LBL[1]}.`);
  }
  return `<div class="cardwide"><h3>What changed between the races</h3><ul class="insights">${L.join('')}</ul></div>`;
}

/* ---- charts (hand-rolled SVG) */
function lineChart(A, B) {
  const W = 760, H = 270, m = { l: 44, r: 14, t: 12, b: 34 };
  const maxY = Math.max(1, ...A.prog.map(p => p.y), ...B.prog.map(p => p.y)) * 1.08;
  const X = v => m.l + v / 100 * (W - m.l - m.r), Y = v => H - m.b - v / maxY * (H - m.t - m.b);
  const step = maxY > 40 ? 10 : maxY > 18 ? 5 : maxY > 8 ? 2 : 1;
  let g = '';
  for (let v = 0; v <= maxY; v += step) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e5e7eb"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}%</text>`;
  for (let v = 0; v <= 100; v += 25) g += `<text x="${X(v)}" y="${H - 14}" text-anchor="middle">${v}%</text>`;
  g += `<text x="${(W + m.l) / 2}" y="${H - 1}" text-anchor="middle">progress through the race (share of best-split time)</text>`;
  const line = (r, col) => {
    const pts = r.prog.map(p => `${X(p.x).toFixed(1)},${Y(Math.max(0, p.y)).toFixed(1)}`).join(' ');
    return `<polyline fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" points="${pts}"/>` +
      r.prog.slice(1).map((p, i) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(Math.max(0, p.y)).toFixed(1)}" r="3.2" fill="${col}"><title>${esc(p.label)}: ${p.y.toFixed(1)}% of superman time lost so far</title></circle>`).join('');
  };
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cumulative time lost">${g}${line(A, '#2563eb')}${line(B, '#ea580c')}</svg>`;
}

function barChart(r, col, maxY) {
  const W = 760, H = 190, m = { l: 44, r: 10, t: 8, b: 26 };
  const n = r.legs.length, bw = (W - m.l - m.r) / n;
  const Y = v => H - m.b - Math.min(v, maxY) / maxY * (H - m.t - m.b);
  let g = '';
  const step = maxY > 120 ? 50 : maxY > 60 ? 25 : 10;
  for (let v = 0; v <= maxY; v += step) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e5e7eb"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}%</text>`;
  r.legs.forEach((l, i) => {
    const x = m.l + i * bw + bw * 0.12, w = bw * 0.76, y = Y(l.pct);
    const hasLoss = l.loss > 0;
    g += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1, H - m.b - y).toFixed(1)}" rx="2" fill="${col}" opacity="${hasLoss ? 1 : 0.55}"${hasLoss ? ' stroke="#111827" stroke-width="1.2"' : ''}>
      <title>Leg ${i + 1} (${esc(l.label)}): ${fmt(l.t)} · +${fmt(l.behind)} vs best (${l.pct.toFixed(0)}%) · rank ${l.rank ?? '–'}${hasLoss ? ' · time loss ' + fmt(l.loss) : ''}</title></rect>`;
    if (n <= 40 || i % 2 === 0) g += `<text x="${(x + w / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle">${i + 1}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Leg by leg % behind best split">${g}</svg>`;
}

function chartsCard(A, B) {
  const maxY = Math.max(20, Math.min(150, Math.ceil(Math.max(...A.legs.map(l => l.pct), ...B.legs.map(l => l.pct)) / 10) * 10));
  return `<div class="cardwide"><h3>Where did the time go?</h3>
    <div class="legend"><span><i style="background:#2563eb"></i>${LBL[0]}</span><span><i style="background:#ea580c"></i>${LBL[1]}</span></div>
    ${lineChart(A, B)}
    <div class="note">Each line shows the share of the race you’d lost to the best splits by that point – the end of the line is “% behind superman”. Steep sections are where time went; flat sections are where you matched the best.</div></div>
  <div class="cardwide"><h3>Leg by leg: % behind the best split</h3>
    <div class="legend"><span><i style="background:#2563eb"></i>${LBL[0]}</span><span style="color:var(--mute)">Dark outline = WinSplits flagged time loss on that leg · hover a bar for detail${maxY >= 150 ? ' · bars capped at 150%' : ''}</span></div>
    ${barChart(A, '#2563eb', maxY)}
    <div class="legend" style="margin-top:12px"><span><i style="background:#ea580c"></i>${LBL[1]}</span></div>
    ${barChart(B, '#ea580c', maxY)}</div>`;
}

/* ---- Mesh-O style split tables */
function splitsCard(R) {
  const valid = R.map((r, i) => r.valid ? i : -1).filter(i => i >= 0);
  if (!valid.length) return '';
  const pane = (r, i) => `<div class="splitpane" data-i="${i}"${i !== valid[0] ? ' hidden' : ''}>
    <table class="splits"><thead><tr><th>#</th><th>Leg</th><th>Split</th><th>Rank</th><th>Best</th><th>Behind best</th><th>%</th><th>Cumulative</th><th>Cum. rank</th><th>Cum. behind winner</th><th>Time loss</th></tr></thead><tbody>
    ${r.legs.map(l => `<tr class="${l.loss > 0 ? 'lossrow' : ''}"><td>${l.i + 1}</td><td>${esc(l.label)}</td><td>${fmt(l.t)}</td><td>${l.rank ?? '–'}</td><td>${fmt(l.best)}</td>
      <td style="background:${heat(l.pct)}">${l.behind > 0 ? '+' + fmt(l.behind) : '0:00'}</td><td style="background:${heat(l.pct)}">${l.pct.toFixed(0)}%</td>
      <td>${fmt(l.cum)}</td><td>${l.cumRank ?? '–'}</td><td class="${l.cumBehindWin > 0 ? 'worse' : l.cumBehindWin < 0 ? 'better' : 'same'}">${l.cumBehindWin === 0 ? '0:00' : fmt(l.cumBehindWin, { plus: true })}</td><td>${l.loss > 0 ? fmt(l.loss) : ''}</td></tr>`).join('')}
    <tr><td></td><td><b>Total</b></td><td><b>${fmt(r.total)}</b></td><td><b>${r.rank}</b></td><td><b>${fmt(r.superman)}</b></td><td><b>+${fmt(r.behindSuper)}</b></td><td><b>${r.pctSuper.toFixed(1)}%</b></td><td></td><td></td><td class="${r.behindWinner > 0 ? 'worse' : 'better'}"><b>${r.behindWinner === 0 ? '0:00' : fmt(r.behindWinner, { plus: true })}</b></td><td><b>${fmt(r.lossTotal)}</b></td></tr>
    </tbody></table></div>`;
  return `<div class="cardwide"><h3>Full splits (Mesh-O style)</h3>
    <div class="tabs">${valid.map((i, k) => `<button data-i="${i}" class="${k === 0 ? 'on' : ''}">${LBL[i]}: ${esc(R[i].data.event.name.slice(0, 32))}</button>`).join('')}</div>
    ${valid.map(i => pane(R[i], i)).join('')}
    <div class="note">“Best” is the fastest split on that leg in the class; “Behind best” and % are measured against it (the “superman” total is the sum of the best column). “Cum. behind winner” is your running total minus the winner’s running total at that control: green/negative means you were ahead of the winner at that point.</div></div>`;
}

/* ------------------------------------------------ second-run estimate */
const RERUN_DEFAULTS = { gain: 3.5, band: 4, recover: 100 };
const rerun = { ...RERUN_DEFAULTS, ctx: null };
const median = a => { const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

// Builds {actual, predicted} datasets for one athlete.
function modelSecondRun(A, p) {
  const me = A.me, best = A.best, n = A.n;
  const g = median(me.legs.map((l, i) => l.t / best[i]));            // typical pace vs best split on each leg
  const hasWs = me.legs.some(l => l.loss > 0) || me.loss > 0;       // did WinSplits supply time loss?
  const estLoss = me.legs.map((l, i) => hasWs ? l.loss : Math.max(0, l.t - (1 + p.band / 100) * g * best[i]));
  const newT = me.legs.map((l, i) => {
    const clean = l.t - estLoss[i] * p.recover / 100;
    return Math.max(Math.round(clean * (1 - p.gain / 100)), Math.ceil(0.97 * best[i]));
  });
  const others = A.ok.filter(r => r !== me);
  let run = 0;
  const cum = newT.map(t => (run += t));
  const predRunner = {
    ...me, status: 'ok', total: run, loss: Math.round(estLoss.reduce((s, x) => s + x, 0) * (1 - p.recover / 100)),
    legs: newT.map((t, i) => ({ t, loss: 0, rank: 1 + others.filter(r => r.legs[i].t < t).length })),
    cum: cum.map((t, i) => ({ t, rank: 1 + others.filter(r => r.cum[i] && r.cum[i].t != null && r.cum[i].t < t).length })),
  };
  const actualRunner = { ...me, loss: Math.round(estLoss.reduce((s, x) => s + x, 0)), legs: me.legs.map((l, i) => ({ ...l, loss: Math.round(estLoss[i]) })) };
  const swap = r => ({ ...A.data, runners: A.data.runners.map(x => x === me ? r : x) });
  return { g, hasWs, estLoss, total: run, others, actualData: swap(actualRunner), predData: swap(predRunner) };
}

function scenarioRows(A, p) {
  return [Math.max(0, p.gain - 2), p.gain, p.gain + 3].map(gain => {
    const m = modelSecondRun(A, { ...p, gain });
    const place = 1 + m.others.filter(r => r.total < m.total).length;
    return { gain, total: m.total, place, behind: m.total - Math.min(m.total, ...m.others.map(r => r.total)) };
  });
}

function rerunCard(A, B, M, name) {
  const sc = scenarioRows(A, rerun);
  const lossLegs = M.estLoss.map((x, i) => x > 0.5 ? i + 1 : null).filter(Boolean);
  const lossSum = M.estLoss.reduce((s, x) => s + x, 0);
  const dT = B.total - A.total;
  return `<div class="cardwide rerun">
    <h3>Estimated second run: ${esc(name)}</h3>
    <div class="kpis big">
      <div class="kpi"><div class="v">${fmt(A.total)}</div><div class="l">Actual · ${A.rank}/${A.field}</div></div>
      <div class="kpi hi"><div class="v">${fmt(B.total)}</div><div class="l">Estimated 2nd run · ${B.rank}/${B.field}</div></div>
      <div class="kpi"><div class="v">${signed(dT, fmt)}</div><div class="l">Change (${pct(dT / A.total * 100)})</div></div>
      <div class="kpi"><div class="v">${pct(B.pctWinner)}</div><div class="l">Behind winner (was ${pct(A.pctWinner)})</div></div>
    </div>
    <div class="sliders">
      <label>Course knowledge gain <b id="vGain">${rerun.gain}%</b><input type="range" id="rGain" min="0" max="10" step="0.5" value="${rerun.gain}"><small>Faster running because you know every control, no reading or hesitation.</small></label>
      <label>Mistake threshold <b id="vBand">${rerun.band}%</b><input type="range" id="rBand" min="0" max="10" step="0.5" value="${rerun.band}"><small>A leg counts as a mistake/bad route if it is this much slower than your own typical pace.</small></label>
      <label>Mistakes avoided <b id="vRec">${rerun.recover}%</b><input type="range" id="rRec" min="0" max="100" step="5" value="${rerun.recover}"><small>100% = fresh and perfectly executed.</small></label>
      <button class="btn" id="rReset">Reset</button>
    </div>
    <table class="cmp scen"><thead><tr><th>Scenario (knowledge gain)</th><th>Time</th><th>Place</th><th>Behind winner</th></tr></thead><tbody>
      ${[['Cautious', sc[0]], ['Expected', sc[1]], ['Optimistic', sc[2]]].map(([n, r]) => `<tr><td class="name">${n} (${r.gain}%)</td><td>${fmt(r.total)}</td><td>${r.place}/${A.field}</td><td>${r.behind > 0 ? '+' + fmt(r.behind) : 'wins'}</td></tr>`).join('')}
    </tbody></table>
    <h3 style="margin-top:14px">How the estimate is built</h3>
    <ul class="insights">
      <li class="info">Your <b>running pace</b> is about ${(M.g * 100 - 100).toFixed(0)}% slower than the best split on a typical leg (median of all ${A.n} legs). That gap is kept: knowing the course doesn’t make you faster than your legs allow.</li>
      <li class="${lossLegs.length ? 'bad' : 'good'}"><b>Time loss:</b> ${M.hasWs ? 'WinSplits’ own time-loss figures are used.' : 'WinSplits had no time-loss figures for this event, so legs more than ' + rerun.band + '% slower than your own typical pace are treated as mistakes or poor route choices.'}
        ${lossLegs.length ? `That is ${fmt(lossSum)} over ${lossLegs.length} leg${lossLegs.length > 1 ? 's' : ''} (leg${lossLegs.length > 1 ? 's' : ''} ${lossLegs.join(', ')}); the estimate removes ${rerun.recover}% of it.` : 'No leg stood out, so there is almost nothing to recover from.'}</li>
      <li class="good"><b>Knowing the course:</b> every remaining leg is ${rerun.gain}% faster, and no leg goes below 97% of the best split in the class.</li>
      <li class="info"><b>Fresh legs:</b> no fatigue or pacing fade is applied; your leg-to-leg pattern in the real run is kept.</li>
      <li class="info"><b>Limits:</b> split data can’t show which route you took or what you misread, so route-choice savings are only picked up where a leg was clearly slower than your normal pace. Treat the result as a plausible range, not a prediction.</li>
    </ul></div>`;
}

async function runRerun(a) {
  showError('');
  setStep(3);
  $('#results').innerHTML = '<div class="loading"><span class="spin"></span> Modelling second run…</div>';
  try {
    const data = await api(`/api/event/${state.races[0].id}/class/${a.cat}`);
    const A0 = analyse(data, a.name);
    if (!A0.valid) { LBL = ['Actual run', 'Estimated 2nd run']; renderResults(A0, A0, a.name, [a, a]); return; }
    rerun.ctx = { A0, a, name: a.name };
    const url = new URL(location.href);
    url.search = new URLSearchParams({ a: state.races[0].id, n: a.name, ca: a.cat, mode: 'rerun' }).toString();
    history.replaceState(null, '', url);
    drawRerun();
  } catch (e) { $('#results').innerHTML = ''; showError(e.message); }
}

function drawRerun() {
  const { A0, a, name } = rerun.ctx;
  const M = modelSecondRun(A0, rerun);
  const A = analyse(M.actualData, name), B = analyse(M.predData, name);
  LBL = ['Actual run', 'Estimated 2nd run'];
  renderResults(A, B, name, [a, a], rerunCard(A, B, M, name));
}

function bindRerunControls() {
  const bind = (id, key, out, suffix) => {
    const el = $(id); if (!el) return;
    el.oninput = () => { $(out).textContent = el.value + suffix; };
    el.onchange = () => { rerun[key] = +el.value; drawRerun(); };
  };
  bind('#rGain', 'gain', '#vGain', '%'); bind('#rBand', 'band', '#vBand', '%'); bind('#rRec', 'recover', '#vRec', '%');
  const r = $('#rReset'); if (r) r.onclick = () => { Object.assign(rerun, RERUN_DEFAULTS); drawRerun(); };
}

/* -------------------------------------------------------- deep links */
(async function boot() {
  const p = new URLSearchParams(location.search);
  const a = +p.get('a'), b = +p.get('b'), n = p.get('n'), ca = p.get('ca'), cb = p.get('cb');
  const isRerun = p.get('mode') === 'rerun';
  if (!a || (!b && !isRerun)) return;
  try {
    if (isRerun) setMode('rerun');
    await Promise.all([pickers[0].choose(a), isRerun ? null : pickers[1].choose(b)]);
    if (!(state.races[0] && (isRerun || state.races[1]))) return;
    // fast path: the link already names the classes, so skip loading every class
    if (n && ca != null && (isRerun || cb != null)) {
      const A0 = { name: n, cat: +ca };
      if (isRerun) runRerun(A0); else runCompare(A0, { name: n, cat: +cb });
      return;
    }
    await loadAthletes();
    if (!n) return;
    const k = nameKey(n);
    const find = (list, cat) => list.find(x => nameKey(x.name) === k && (cat == null || String(x.cat) === cat));
    if (isRerun) { const x = find(state.athletes[0], ca); if (x) runRerun(x); return; }
    const x = find(state.athletes[0], ca);
    const y = a === b
      ? (cb != null && cb !== ca ? find(state.athletes[1], cb) : null) || state.athletes[1].find(z => nameKey(z.name) === k && x && z.cat !== x.cat)
      : find(state.athletes[1], cb);
    if (x && y) runCompare(x, y);
  } catch (e) { showError(e.message); }
})();
