import { CONFIG } from './config.js?v=202612052019';
import { loadEngine, engineState, prepareImage, analyseCanvas, compare, pairReading, bbox, IDX } from './face.js?v=202612052019';
import { Scanner } from './scan.js?v=202612052019';
import { renderResult } from './report.js?v=202612052019';
import { t, lang, setLang, applyDom } from './i18n.js';

const $ = (s) => document.querySelector(s);
const qs = new URLSearchParams(location.search);
const WA = window.Telegram && window.Telegram.WebApp;
const inTG = !!(WA && WA.initData);
const sid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const startParam = (inTG && WA.initDataUnsafe && WA.initDataUnsafe.start_param) || qs.get('tgWebAppStartParam') || qs.get('src') || '';
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const MOCKPAY = !inTG && LOCAL && qs.get('mockpay') === '1'; // test payments only on this computer
const REPORTS_KEY = 'pp_reports_v1';
const MAX_REPORTS = 6;

// ---------- analytics (funnel only, no personal data) ----------
function track(e, x = {}) {
  const body = { e, sid, sp: startParam.slice(0, 32), plat: inTG ? WA.platform : 'web', v: CONFIG.version, l: lang, ...x };
  if (LOCAL && qs.get('debug') === '1') console.debug('[track]', body);
  if (!CONFIG.apiBase || LOCAL) return; // local tests never reach the real stats
  try { fetch(CONFIG.apiBase + '/api/ev', { method: 'POST', body: JSON.stringify(body), keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {}); } catch (_) {}
}
const haptic = (kind, v) => { try { if (inTG && WA.HapticFeedback) kind === 'n' ? WA.HapticFeedback.notificationOccurred(v) : WA.HapticFeedback.impactOccurred(v); } catch (_) {} };
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('is-on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('is-on'), ms);
}
function fetchT(url, opts, ms = 12000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  return fetch(url, { ...opts, signal: ac.signal }).finally(() => clearTimeout(t));
}

// ---------- screens ----------
let screen = 'intro';
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('is-active', s.id === 's-' + id));
  screen = id;
  if (inTG) { if (id === 'intro' || id === 'scan') WA.BackButton.hide(); else WA.BackButton.show(); }
}
if (inTG) {
  try {
    WA.ready(); WA.expand();
    WA.setHeaderColor && WA.setHeaderColor('#04060b'); WA.setBackgroundColor && WA.setBackgroundColor('#04060b');
    WA.disableVerticalSwipes && WA.disableVerticalSwipes();
    WA.BackButton.onClick(() => { if (screen !== 'scan') show('intro'); });
  } catch (_) {}
}
applyDom();
// EN / RU switch on the start screen (the choice is remembered)
document.querySelectorAll('.lang-switch button').forEach(b => {
  b.classList.toggle('is-on', b.dataset.lang === lang);
  b.addEventListener('click', () => { if (b.dataset.lang === lang) return; setLang(b.dataset.lang); track('lang', { to: b.dataset.lang }); const q = new URLSearchParams(location.search); q.delete('lang'); location.search = q.toString() || '?'; });
});
const TESTPAY = qs.get('testpay') || ''; // owner test payments (/testapp in the bot): the server checks the code

// ---------- reports kept on this device ----------
function loadReports() {
  try {
    const list = JSON.parse(localStorage.getItem(REPORTS_KEY) || 'null');
    // reports from before the couple reading (no .pair) are dropped: they cannot be shown in the new format
    if (Array.isArray(list)) return list.filter(r => r && r.cmp && r.thumbs && r.pair && r.pair.v === 3);
    return [];
  } catch (_) { return []; }
}
let reports = loadReports();
let state = null;
function save() {
  if (!state) return;
  reports = [state, ...reports.filter(r => r !== state && r.rid !== state.rid)].slice(0, MAX_REPORTS);
  try { localStorage.setItem(REPORTS_KEY, JSON.stringify(reports)); localStorage.removeItem('pp_last_v1'); } catch (_) {}
  refreshLast();
}
function refreshLast() {
  const b = $('#btn-last'); const r = reports[0];
  b.classList.toggle('hidden', !r);
  if (r) b.textContent = r.unlocked ? t('lastFull') : t('last');
}
// same two photos give the same measurements: reuse that report (and its payment) instead of a new one
const fingerprint = (c) => c.overall.toFixed(2) + '|' + c.groups.map(g => (g.score === null ? 'na' : g.score.toFixed(1))).join(',');

// ---------- engine ----------
const engineEl = $('#engine');
const simdOK = (() => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (_) { return false; } })();
function engineUI(p) {
  engineEl.querySelector('.engine-bar i').style.width = Math.round(p * 100) + '%';
  engineEl.querySelector('.engine-text').textContent = p >= 1 ? t('engReady') : t('engPrep', { p: Math.round(p * 100) });
  engineEl.classList.toggle('is-ready', p >= 1);
}
function bootEngine() {
  if (!simdOK) {
    engineEl.querySelector('.engine-text').textContent = t('engOld');
    track('engine_unsupported'); return;
  }
  engineEl.classList.remove('is-error'); engineEl.removeAttribute('role'); engineEl.onclick = null;
  loadEngine(engineUI).then(() => {
    track('engine_ready', { ms: Math.round(performance.now()) });
    ['a', 'b'].forEach(w => { if (faces[w] && faces[w].failed) analyse(w); }); // photos picked while the engine was failing
  }).catch(err => {
    engineEl.querySelector('.engine-text').textContent = t('engFail');
    engineEl.classList.add('is-error'); engineEl.setAttribute('role', 'button');
    engineEl.onclick = bootEngine;
    track('engine_error', { msg: String(err && err.message || err).slice(0, 80) });
  });
}
setTimeout(bootEngine, 350);

// ---------- upload ----------
const faces = { a: null, b: null };
const pickSeq = { a: 0, b: 0 };
function slotState(who, cls, text) {
  const el = $('#slot-' + who);
  el.classList.remove('is-ok', 'is-bad', 'is-wait', 'is-warn'); if (cls) el.classList.add(cls);
  el.querySelector('.slot-status').textContent = text;
}
function sameFace() {
  const A = faces.a, B = faces.b;
  if (!(A && A.res && A.res.ok && B && B.res && B.res.ok)) return false;
  return compare(A.res.m, B.res.m).overall >= 96;
}
function okStatus(who) {
  const r = faces[who].res;
  if (r.turned) slotState(who, 'is-warn', t('turned'));
  else slotState(who, 'is-ok', r.multi ? t('largest') : t('mapped'));
}
function updateAnalyse() {
  const both = faces.a && faces.a.res && faces.a.res.ok && faces.b && faces.b.res && faces.b.res.ok;
  const same = both && sameFace();
  if (same) slotState('b', 'is-bad', t('sameFace'));
  else if (faces.b && faces.b.res && faces.b.res.ok) okStatus('b');
  $('#btn-analyse').disabled = !(both && !same && $('#consent').checked);
}
function faceThumb(canvas, raw, size = 200) {
  const b = bbox(raw, IDX.oval); const side = Math.max(b.w, b.h) * 1.35;
  const c = document.createElement('canvas'); c.width = c.height = size;
  c.getContext('2d').drawImage(canvas, b.cx - side / 2, b.cy - side / 2 - b.h * 0.04, side, side, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.82);
}
async function onFile(who, file) {
  if (!file) return;
  const seq = ++pickSeq[who];
  const el = $('#slot-' + who);
  el.classList.add('has-photo'); slotState(who, 'is-wait', t('loading'));
  let canvas;
  try { canvas = await prepareImage(file); }
  catch (e) {
    if (seq !== pickSeq[who]) return;
    faces[who] = null; slotState(who, 'is-bad', t('cantRead')); toast(t('cantReadT'));
    track('photo', { who, ok: 0, reason: 'decode' }); updateAnalyse(); return;
  }
  if (seq !== pickSeq[who]) return; // a newer photo was picked meanwhile
  const prev = document.createElement('canvas'); const k = Math.min(1, 640 / Math.max(canvas.width, canvas.height));
  prev.width = canvas.width * k; prev.height = canvas.height * k; prev.getContext('2d').drawImage(canvas, 0, 0, prev.width, prev.height);
  el.querySelector('.slot-photo img').src = prev.toDataURL('image/jpeg', 0.85);
  faces[who] = { canvas, res: null, seq };
  updateAnalyse();
  await analyse(who);
}
async function analyse(who) {
  const mine = faces[who]; if (!mine) return;
  mine.failed = false;
  slotState(who, 'is-wait', engineState.ready ? t('checking') : t('waitEngine'));
  try {
    const res = await analyseCanvas(mine.canvas);
    if (faces[who] !== mine) return; // replaced meanwhile
    mine.res = res;
    if (res.ok) {
      okStatus(who);
      mine.thumb = faceThumb(mine.canvas, res.raw); haptic('i', 'light');
    } else {
      const known = ['noface', 'pose', 'small', 'partial'].includes(res.reason);
      slotState(who, 'is-bad', known ? t('e_' + res.reason) : t('e_other')); toast(known ? t('m_' + res.reason) : res.message, 3600); haptic('n', 'error');
    }
    track('photo', { who, ok: res.ok ? 1 : 0, reason: res.reason || '' });
  } catch (e) {
    if (faces[who] !== mine) return;
    mine.failed = true;
    slotState(who, 'is-bad', engineState.error ? t('engNot') : t('failed'));
    if (!engineState.error) toast(t('failedT'));
    track('photo', { who, ok: 0, reason: 'error' });
  }
  updateAnalyse();
}
['a', 'b'].forEach(who => {
  const inp = $('#file-' + who);
  inp.addEventListener('change', () => { onFile(who, inp.files && inp.files[0]); inp.value = ''; });
  // consent comes first: photos of another person are only analysed after it is confirmed
  $('#slot-' + who).addEventListener('click', (e) => {
    if ($('#consent').checked) return;
    e.preventDefault(); toast(t('consentFirst'));
    const c = $('.consent'); c.classList.remove('is-nudge'); void c.offsetWidth; c.classList.add('is-nudge');
  });
});
$('#consent').addEventListener('change', () => { document.body.classList.toggle('has-consent', $('#consent').checked); updateAnalyse(); });

// ---------- scan ----------
const ui = {
  stage(s, idx, n) {
    $('#step-title').textContent = s.title;
    $('#step-no').textContent = s.who === 'ab' ? t('match') : idx < 0 ? t('next') : String(idx + 1).padStart(2, '0') + '/' + String(n).padStart(2, '0');
    const who = $('#scan-who');
    who.textContent = s.who === 'b' ? t('subB') : s.who === 'a' ? t('subA') : t('subAB');
    who.classList.toggle('is-b', s.who === 'b');
    const ro = $('#readout'); ro.classList.toggle('is-b', s.who === 'b');
    if (s.id === 'swap' || s.id === 'compare') ro.innerHTML = '';
    haptic('i', s.who === 'ab' ? 'medium' : 'light');
  },
  row([label, value], who) {
    const ro = $('#readout'); const li = document.createElement('li');
    if (who === 'ab') li.className = 'is-cmp';
    li.innerHTML = '<span></span><b></b>'; li.firstChild.textContent = label; li.lastChild.textContent = value;
    ro.appendChild(li); while (ro.children.length > 8) ro.removeChild(ro.firstChild);
  },
  progress(p) { $('#scan-progress').style.width = (Math.min(1, p) * 100).toFixed(1) + '%'; },
};

function newRid() { const a = new Uint8Array(6); crypto.getRandomValues(a); return Array.from(a, b => b.toString(16).padStart(2, '0')).join(''); }
function slimCmp(c) {
  const g = (x) => ({ id: x.id, name: x.name, score: x.score, na: !!x.na, a: x.a, b: x.b, w: x.w });
  return { overall: c.overall, type: c.type, groups: c.groups.map(g), top: g(c.top), top3: c.top3.map(g), bottom: g(c.bottom),
    symA: c.symA, symB: c.symB, shapeA: c.shapeA, shapeB: c.shapeB, nearIdentical: c.nearIdentical, lead: c.lead };
}
function slimPair(p) {
  const r = (i) => ({ warmth: i.warmth, assert: i.assert, open: i.open, cheer: i.cheer, harmony: i.harmony, charisma: i.charisma });
  return { v: p.v, iA: r(p.iA), iB: r(p.iB), archA: p.archA, archB: p.archB, dyn: p.dyn, compat: p.compat, level: p.level, parts: p.parts,
    best: p.best, worst: p.worst, spread: p.spread, duels: p.duels };
}
function makeReport(cmp, A, B) {
  const slim = slimCmp(cmp); const fp = fingerprint(slim);
  const known = reports.find(r => r.fp === fp);
  if (known) return known; // same pair of photos again: keep its id and payment
  const turned = !!(A.res.turned || B.res.turned);
  const pair = slimPair(pairReading(A.res.m, B.res.m, cmp, { turned }));
  return { cmp: slim, pair, fp, thumbs: [A.thumb, B.thumb], turned: [!!A.res.turned, !!B.res.turned], unlocked: false, ts: Date.now(), rid: newRid() };
}
let scanning = false;
async function runScan() {
  if (scanning) return; scanning = true;
  const A = faces.a, B = faces.b;
  const cmp = compare(A.res.m, B.res.m, { turned: A.res.turned || B.res.turned });
  track('scan_start');
  show('scan'); $('#readout').innerHTML = ''; ui.progress(0);
  try {
    const scanner = new Scanner($('#scan-canvas'), ui);
    const mk = (F) => ({ canvas: F.canvas, raw: F.res.raw, m: F.res.m, pose: F.res.pose });
    await scanner.play(mk(A), mk(B), cmp);
  } finally { scanning = false; }
  haptic('n', 'success');
  state = makeReport(cmp, A, B); save();
  showResult();
  track('paywall', { s: state.pair.compat, t: state.pair.dyn, turned: (A.res.turned ? 1 : 0) + (B.res.turned ? 1 : 0), u: state.unlocked ? 1 : 0 });
  checkPaid();
}
$('#btn-analyse').addEventListener('click', () => { if (!$('#btn-analyse').disabled) runScan(); });

// Paid earlier but the app closed before the payment callback? Ask the bot server.
async function checkPaid(rep = state) {
  if (!rep || rep.unlocked || !rep.rid || !inTG || !CONFIG.apiBase) return false;
  try {
    const r = await fetchT(CONFIG.apiBase + '/api/paid', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ initData: WA.initData, rid: rep.rid }) }, 8000);
    const j = await r.json();
    if (j.paid && !rep.unlocked) {
      rep.unlocked = true; track('paid_restored');
      if (rep === state && screen === 'result') unlock(); else { const keep = state; state = rep; save(); state = keep; }
      return true;
    }
  } catch (_) {}
  return false;
}

// ---------- result + payment ----------
function showResult() { show('result'); renderResult($('#result'), state, { pay, restart, share, del }); }
function unlock() {
  state.unlocked = true; save();
  haptic('n', 'success'); showResult(); toast(t('unlocked'));
}
let paying = false;
async function pay() {
  if (paying) return;
  track('pay_click');
  if (MOCKPAY) { paying = true; setTimeout(() => { paying = false; track('paid', { mock: 1 }); unlock(); }, 700); return; }
  if (!inTG) {
    if (CONFIG.botUsername) { location.href = 'https://t.me/' + CONFIG.botUsername + '?startapp=web'; return; }
    toast(t('openInTg')); return;
  }
  if (!CONFIG.apiBase) { toast(t('payNA')); return; }
  paying = true;
  const btn = $('#r-pay'); if (btn) btn.disabled = true;
  const done = () => { paying = false; const b = $('#r-pay'); if (b) b.disabled = false; };
  try {
    const r = await fetchT(CONFIG.apiBase + '/api/invoice', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ initData: WA.initData, sid, rid: state.rid, test: TESTPAY || undefined }) });
    const j = await r.json();
    if (j.paid) { done(); track('paid_restored'); unlock(); return; }
    if (!r.ok || !j.link) throw new Error(j.error || 'invoice');
    track('invoice_open');
    const rep = state;
    WA.openInvoice(j.link, (status) => {
      done(); track('pay_' + status);
      if (status === 'paid') { if (state === rep) unlock(); else { rep.unlocked = true; const k = state; state = rep; save(); state = k; } return; }
      if (status === 'failed') toast(t('payFail'));
      else if (status === 'pending') toast(t('payPending'));
      // any other outcome: ask the server a few times in case Telegram finished the payment anyway
      [3000, 9000, 20000].forEach(ms => setTimeout(() => checkPaid(rep), ms));
    });
  } catch (e) {
    done(); toast(t('payErr'));
    track('invoice_error', { msg: String(e.name === 'AbortError' ? 'timeout' : e.message || e).slice(0, 60) });
  }
}
function resetUpload() {
  faces.a = faces.b = null; pickSeq.a++; pickSeq.b++;
  ['a', 'b'].forEach(w => { const el = $('#slot-' + w); el.classList.remove('has-photo', 'is-ok', 'is-bad', 'is-wait', 'is-warn'); el.querySelector('.slot-photo img').removeAttribute('src'); });
  $('#consent').checked = false; document.body.classList.remove('has-consent');
  updateAnalyse();
}
function restart() { resetUpload(); show('upload'); }
function share() {
  const text = t('share', { p: state.pair.compat, d: t('d_' + state.pair.dyn) });
  const url = CONFIG.botUsername ? `https://t.me/${CONFIG.botUsername}?startapp=share` : location.origin + location.pathname;
  track('share');
  if (inTG) { WA.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text)); return; }
  if (navigator.share) { navigator.share({ text, url }).catch(() => {}); return; }
  navigator.clipboard && navigator.clipboard.writeText(text + ' ' + url).then(() => toast(t('copied')));
}
function del() {
  try { localStorage.removeItem(REPORTS_KEY); localStorage.removeItem('pp_last_v1'); } catch (_) {}
  reports = []; state = null; resetUpload(); refreshLast(); track('delete');
  toast(t('deleted')); show('intro');
}

// ---------- intro ----------
$('#btn-start').addEventListener('click', () => { track('start'); show('upload'); });
$('#lnk-terms').addEventListener('click', (e) => { if (inTG) { e.preventDefault(); WA.openLink(new URL(t('termsUrl'), location.href).href); } });
$('#lnk-terms').setAttribute('href', t('termsUrl'));
$('#btn-last').addEventListener('click', () => { state = reports[0]; if (state) { showResult(); track('reopen', { u: state.unlocked ? 1 : 0 }); checkPaid(); } });
refreshLast();
show('intro');
track('open', { tg: inTG ? 1 : 0 });
if (reports[0] && !reports[0].unlocked) checkPaid(reports[0]).then(ok => { if (ok) refreshLast(); });

// debug hooks for automated tests (localhost + ?debug=1 only)
if (LOCAL && qs.get('debug') === '1') {
  document.body.classList.add('no-anim');
  window.__pp = {
    async loadUrl(who, url) { const b = await (await fetch(url)).blob(); await onFile(who, new File([b], 'x.png', { type: b.type })); return !!(faces[who] && faces[who].res && faces[who].res.ok); },
    consent() { $('#consent').checked = true; document.body.classList.add('has-consent'); updateAnalyse(); },
    faces, get state() { return state; }, get reports() { return reports; }, compare, unlock,
    result() { const A = faces.a, B = faces.b; const cmp = compare(A.res.m, B.res.m, { turned: A.res.turned || B.res.turned });
      state = makeReport(cmp, A, B); save(); showResult(); return state.cmp; },
    frame(ms) {
      const A = faces.a, B = faces.b; show('scan');
      const mk = (F) => ({ canvas: F.canvas, raw: F.res.raw, m: F.res.m, pose: F.res.pose });
      if (!window.__sc) { window.__sc = new Scanner($('#scan-canvas'), ui); window.__sc.prepare(mk(A), mk(B), compare(A.res.m, B.res.m, { turned: A.res.turned || B.res.turned })); }
      const s = window.__sc.render(ms); ui.stage(s, s.nOf.indexOf(s), s.nOf.length);
      $('#readout').innerHTML = ''; window.__sc.seq.filter(x => x.who === s.who && x.start <= ms).flatMap(x => x.rows || []).slice(-8).forEach(r => ui.row(r, s.who));
      return { stage: s.id, total: window.__sc.total };
    },
  };
}
