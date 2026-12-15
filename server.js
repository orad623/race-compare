// Orienteering race comparison – zero-dependency Node server.
// Talks to WinSplits Online, parses its result/split tables, serves the web UI.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const WS_BASE = 'https://obasen.orientering.se/winsplits/online/en/';
const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const UA = 'Mozilla/5.0 (compatible; OrienteeringCompare/1.0)';

/* ---------------------------------------------------------------- fetching */
let cookie = '';
let sessionPromise = null;
const latin1 = new TextDecoder('windows-1252');

function pctLatin1(s) {
  // WinSplits expects ISO-8859-1 form encoding
  let out = '';
  for (const ch of String(s)) {
    const c = ch.charCodeAt(0);
    if (/[A-Za-z0-9\-_.~]/.test(ch)) out += ch;
    else if (c === 32) out += '+';
    else if (c < 256) out += '%' + c.toString(16).toUpperCase().padStart(2, '0');
    else out += '%3F';
  }
  return out;
}

function takeCookies(res) {
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of set) {
    const kv = c.split(';')[0];
    const name = kv.split('=')[0];
    cookie = cookie.split('; ').filter(x => x && !x.startsWith(name + '=')).concat(kv).join('; ');
  }
}

async function rawFetch(url, opts = {}) {
  const res = await fetch(url, {
    redirect: 'follow',
    ...opts,
    headers: { 'User-Agent': UA, Cookie: cookie, ...(opts.headers || {}) },
    signal: AbortSignal.timeout(90000),
  });
  takeCookies(res);
  const buf = await res.arrayBuffer();
  return { status: res.status, text: latin1.decode(buf) };
}

function startSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      cookie = '';
      await rawFetch(WS_BASE + 'default.asp?ct=true');
      await rawFetch(WS_BASE + 'events.asp?ce=true');
    })().catch(e => { sessionPromise = null; throw e; });
  }
  return sessionPromise;
}

async function ws(pathAndQuery, opts) {
  await startSession();
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await rawFetch(WS_BASE + pathAndQuery, opts);
    const bad = r.status >= 500 || /cookieError/.test(r.text);
    if (!bad) return r.text;
    sessionPromise = null; // session expired – start again
    await startSession();
  }
  throw new Error('WinSplits did not return a usable page');
}

/* ----------------------------------------------------------------- caching */
const cache = new Map();
function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.p;
  const p = fn().catch(e => { cache.delete(key); throw e; });
  cache.set(key, { t: Date.now(), p });
  return p;
}

/* ----------------------------------------------------------------- parsing */
const decodeEntities = s => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const stripTags = s => decodeEntities(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

// "24.01" -> 1441 s ; "1:10.31" -> 4231 s ; "+3.51" -> 231 ; "-0.28" -> -28
function parseTime(str) {
  if (str == null) return null;
  let s = String(str).trim();
  let sign = 1;
  if (s[0] === '+') s = s.slice(1);
  else if (s[0] === '-') { sign = -1; s = s.slice(1); }
  const m = s.match(/^(?:(\d+):)?(\d+)\.(\d{2})$/);
  if (!m) return null;
  return sign * ((m[1] ? +m[1] * 3600 : 0) + +m[2] * 60 + +m[3]);
}

function parseEventList(html) {
  const out = [];
  const re = /<TR>\s*<TD class="line\d"[^>]*>\s*([\d/]+)\s*<\/TD>\s*<TD[^>]*>\s*<B>\s*<A href="default\.asp\?page=classes&databaseId=(\d+)"[^>]*?(?:title="([^"]*)")?[^>]*>(.*?)<\/A>.*?<\/TD>\s*<TD[^>]*>(.*?)<\/TD>\s*<TD[^>]*>(.*?)<\/TD>\s*<TD[^>]*>\s*(\d+)\s*<\/TD>/gis;
  let m;
  while ((m = re.exec(html))) {
    const [d, mo, y] = m[1].split('/');
    out.push({
      id: +m[2],
      date: `${y}-${mo}-${d}`,
      name: decodeEntities(m[3] || stripTags(m[4])),
      organiser: stripTags(m[5]),
      country: stripTags(m[6]),
      classes: +m[7],
    });
  }
  return out;
}

function parseClassList(html, id) {
  const head = html.match(/<TD class="header" colspan="\d+">(.*?)<\/TD>/is);
  const title = head ? stripTags(head[1]) : 'Event ' + id;
  const classes = [];
  const re = /categoryId=(\d+)"[^>]*>\s*(.*?)\s*<\/A>.*?<\/TD>\s*<TD[^>]*>\s*(\d+)\s*<\/TD>\s*<TD[^>]*>\s*(\d+)\s*<\/TD>/gis;
  let m;
  while ((m = re.exec(html))) classes.push({ cat: +m[1], name: stripTags(m[2]), runners: +m[3], controls: +m[4] });
  const dm = title.match(/\[(\d\d)\/(\d\d)\/(\d{4})\]\s*$/);
  return {
    id,
    title,
    name: title.replace(/,?\s*[^,]*\[\d\d\/\d\d\/\d{4}\]\s*$/, '') || title,
    date: dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : null,
    classes,
  };
}

function tds(rowHtml) {
  const out = [];
  const re = /<TD([^>]*)>(.*?)<\/TD>/gis;
  let m;
  while ((m = re.exec(rowHtml))) out.push({ attrs: m[1], html: m[2], text: stripTags(m[2]) });
  return out;
}
const titleOf = html => { const m = html.match(/title="([^"]*)"/i); return m ? decodeEntities(m[1]) : ''; };
const lossOf = t => { const m = t.match(/Time loss:\s*([\d:.]+)/i); return m ? parseTime(m[1]) : 0; };

function parseTable(html) {
  const body = html.slice(html.search(/<BODY/i));
  const rows = body.match(/<TR[^>]*>.*?<\/TR>/gis) || [];
  // header row 2 holds control labels like "S-1 (74)" ... "12-F"
  let controls = [];
  for (const r of rows) {
    const labels = tds(r).filter(t => /colspan="2"/.test(t.attrs) && /^(S|\d+)-(\d+|F)\b/.test(t.text)).map(t => t.text);
    if (labels.length) { controls = labels; break; }
  }
  const nLegs = controls.length;
  const byIdx = new Map();
  const re = /<TR id="(\d+)_(\d)"[^>]*>(.*?)<\/TR>/gis;
  let m;
  while ((m = re.exec(body))) {
    const i = +m[1];
    if (!byIdx.has(i)) byIdx.set(i, {});
    byIdx.get(i)[m[2] === '0' ? 'a' : 'b'] = tds(m[3]);
  }
  const runners = [];
  for (const [, r] of [...byIdx].sort((x, y) => x[0] - y[0])) {
    const a = r.a, b = r.b || [];
    if (!a || a.length < 5) continue;
    const pos = a[0].text;
    const rawName = a[1].text;
    const flag = (rawName.match(/\s+(mp|ret|dns|dnf|dsq|disq|ot|ns)$/i) || [])[1];
    const name = rawName.replace(/\s+(mp|ret|dns|dnf|dsq|disq|ot|ns)$/i, '').trim();
    const finishTd = a[2];
    const finishTitle = titleOf(finishTd.html);
    const total = parseTime(finishTd.text);
    const cells = a.slice(4); // leg pairs then trailing name
    const legs = [];
    for (let i = 0; i < nLegs; i++) {
      const tc = cells[2 * i], rc = cells[2 * i + 1];
      const t = tc ? parseTime(tc.text) : null;
      const rk = rc ? +(rc.text.match(/\((\d+)\)/) || [])[1] || null : null;
      legs.push({ t, rank: rk, loss: tc ? lossOf(titleOf(tc.html)) : 0 });
    }
    const cum = [];
    const bc = b.slice(1);
    for (let i = 0; i < nLegs; i++) {
      const tc = bc[2 * i], rc = bc[2 * i + 1];
      cum.push({ t: tc ? parseTime(tc.text) : null, rank: rc ? +(rc.text.match(/\((\d+)\)/) || [])[1] || null : null });
    }
    const valid = !flag && total != null && legs.every(l => l.t != null && l.t > 0);
    runners.push({
      pos: /^\d+$/.test(pos) ? +pos : null,
      name,
      club: b[0] ? b[0].text : '',
      total: total,
      status: valid ? 'ok' : 'mp',
      loss: lossOf(finishTitle),
      legs,
      cum,
    });
  }
  return { controls, runners };
}

/* ------------------------------------------------------------- data access */
const searchEvents = ({ q = '', range = 'month', country = 'ALL' }) =>
  cached(`s:${q}|${range}|${country}`, 5 * 60 * 1000, async () => {
    const fields = [['eventSelectionEventName', q], ['eventSelectionEventOrganiser', ''], ['eventSelectionCountryCode', country],
      ['eventSelectionEventClassificationInternational', 'on'], ['eventSelectionEventClassificationNational', 'on'],
      ['eventSelectionEventClassificationRegional', 'on'], ['eventSelectionEventClassificationLocal', 'on'],
      ['eventSelectionEventClassificationClub', 'on'], ['searchEvents', 'Search events']];
    if (range === 'all') fields.unshift(['eventSelectionDateType', 'all']);
    else fields.unshift(['eventSelectionDateType', 'last'], ['eventSelectionDateLast1', range === 'year' ? '1' : '1'],
      ['eventSelectionDateLast2', range]);
    const body = fields.map(([k, v]) => `${k}=${pctLatin1(v)}`).join('&');
    const html = await ws('events.asp', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    const list = parseEventList(html);
    if (!list.length && !q) { cache.delete(`s:${q}|${range}|${country}`); throw new Error('WinSplits returned an empty event list – please retry.'); }
    if (!list.length) cache.delete(`s:${q}|${range}|${country}`);
    return list;
  });

const getEvent = id => cached(`e:${id}`, 10 * 60 * 1000, async () =>
  parseClassList(await ws(`classes.asp?databaseId=${id}`), id));

const getClass = (id, cat) => cached(`c:${id}:${cat}`, 30 * 60 * 1000, async () => {
  const html = await ws(`table.asp?databaseId=${id}&categoryId=${cat}`);
  return parseTable(html);
});

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

// Every athlete in an event (loads every class once; cached afterwards).
const getAthletes = id => cached(`a:${id}`, 30 * 60 * 1000, async () => {
  const ev = await getEvent(id);
  const failed = [];
  const per = await pool(ev.classes, 5, async c => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const t = await getClass(id, c.cat);
        return t.runners.map(r => ({ name: r.name, club: r.club, cat: c.cat, className: c.name, pos: r.pos, status: r.status }));
      } catch (e) { /* retry once */ }
    }
    failed.push(c.name);
    return [];
  });
  // never cache a partial list: the next attempt re-uses the classes that did load
  if (failed.length) throw new Error(`WinSplits was too slow loading class(es): ${failed.join(', ')}. Please try again.`);
  return per.flat();
});

/* ------------------------------------------------------------------ server */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/events') {
      return json(res, 200, await searchEvents({ q: u.searchParams.get('q') || '', range: u.searchParams.get('range') || 'month' }));
    }
    let m;
    if ((m = u.pathname.match(/^\/api\/event\/(\d+)$/))) return json(res, 200, await getEvent(+m[1]));
    if ((m = u.pathname.match(/^\/api\/event\/(\d+)\/athletes$/))) return json(res, 200, await getAthletes(+m[1]));
    if ((m = u.pathname.match(/^\/api\/event\/(\d+)\/class\/(\d+)$/))) {
      const [ev, t] = await Promise.all([getEvent(+m[1]), getClass(+m[1], +m[2])]);
      const cls = ev.classes.find(c => c.cat === +m[2]);
      return json(res, 200, { event: { id: ev.id, name: ev.name, title: ev.title, date: ev.date }, className: cls ? cls.name : '', ...t });
    }
    if (u.pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });

    // static files
    let p = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname);
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  } catch (e) {
    console.error(u.pathname, e.message);
    json(res, 502, { error: 'Could not reach WinSplits: ' + e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => console.log(`Orienteering compare running at http://localhost:${PORT}`));
}
module.exports = { parseTable, parseTime, parseClassList, parseEventList };
