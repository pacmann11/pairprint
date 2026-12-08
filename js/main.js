import { CONFIG } from './config.js?v=202612082246';
import { loadEngine, engineState, prepareImage, analyseCanvas, compare, pairReading, bbox, IDX } from './face.js?v=202612082246';
import { Scanner } from './scan.js?v=202612082246';
import { renderResult } from './report.js?v=202612082246';
import { t, lang, setLang, applyDom } from './i18n.js';
import * as P from './platform.js?v=202612082246';

const $ = (s) => document.querySelector(s);
const qs = new URLSearchParams(location.search);
const sid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const startParam = P.startParam;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const MOCKPAY = P.plat === 'web' && LOCAL && qs.get('mockpay') === '1'; // test payments only on this computer
// price as shown on the button: Stars in Telegram, votes in VK, rubles in MAX and on the own site
const priceText = () => (P.payKind === 'votes' ? CONFIG.priceVotes + ' ' + t('votes') : P.payKind === 'rub' ? CONFIG.priceRub + ' ₽' : null);
const rubText = () => CONFIG.priceRub + ' ₽';
// Telegram, Russian interface: rubles through YooKassa next to Stars (owner 08.12.2026). The English version keeps
// Stars only: the ruble page is a Russian payment service.
const TG_RUB = P.payKind === 'stars' && P.plat === 'tg' && !!CONFIG.tgRub && lang === 'ru';
// The photo screen is the first screen for everyone (07.12: 131 of 150 ad visitors left the long start page
// without pressing Start; owner: «для всех»). The long page stays one tap away: «Как это работает».
const REPORTS_KEY = 'pp_reports_v1';
const MAX_REPORTS = 6;

// ---------- analytics (funnel only, no personal data) ----------
function track(e, x = {}) {
  const body = { e, sid, sp: startParam.slice(0, 32), plat: P.platformName(), v: CONFIG.version, l: lang, ...x };
  if (LOCAL && qs.get('debug') === '1') console.debug('[track]', body);
  if (!CONFIG.apiBase || LOCAL) return; // local tests never reach the real stats
  try { fetch(CONFIG.apiBase + '/api/ev', { method: 'POST', body: JSON.stringify(body), keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {}); } catch (_) {}
}
const haptic = P.haptic;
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
  P.back.show(!(id === 'upload' || id === 'scan'));
  if (id !== 'result') closeSheet();
}
P.back.onClick(() => { if (sheetOpen()) return closeSheet(); if (screen !== 'scan') show('upload'); });
applyDom();
// EN / RU switch on the start screen (the choice is remembered)
document.querySelectorAll('.lang-switch button').forEach(b => {
  b.classList.toggle('is-on', b.dataset.lang === lang);
  b.addEventListener('click', () => {
    if (b.dataset.lang === lang) return; setLang(b.dataset.lang); track('lang', { to: b.dataset.lang });
    const q = new URLSearchParams(location.search); const had = q.has('lang'); q.delete('lang');
    if (had) location.search = q.toString() || '?'; else location.reload(); // same address + hash would only jump, not reload
  });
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
  const r = reports[0];
  document.querySelectorAll('.js-last').forEach(b => {
    b.classList.toggle('hidden', !r);
    if (r) b.textContent = r.unlocked ? t('lastFull') : t('last');
  });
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
    track('photo', { who, ok: res.ok ? 1 : 0, reason: res.reason || '', tl: res.tiles || 0 });
  } catch (e) {
    if (faces[who] !== mine) return;
    mine.failed = true;
    slotState(who, 'is-bad', engineState.error ? t('engNot') : t('failed'));
    if (!engineState.error) toast(t('failedT'));
    track('photo', { who, ok: 0, reason: 'error' });
  }
  updateAnalyse();
}
let started = false;
function markStart(how) { if (started) return; started = true; track('start', how ? { d: how } : {}); }
['a', 'b'].forEach(who => {
  const inp = $('#file-' + who);
  inp.addEventListener('change', () => { onFile(who, inp.files && inp.files[0]); inp.value = ''; });
  // consent comes first: photos of another person are only analysed after it is confirmed
  $('#slot-' + who).addEventListener('click', (e) => {
    markStart(1);
    if ($('#consent').checked) return;
    e.preventDefault(); toast(t('consentFirst'));
    const c = $('.consent'); c.classList.remove('is-nudge'); void c.offsetWidth; c.classList.add('is-nudge');
  });
});
$('#consent').addEventListener('change', () => { markStart(1); document.body.classList.toggle('has-consent', $('#consent').checked); updateAnalyse(); });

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
  const pp = state.pair, R = Math.round;
  track('paywall', { s: pp.compat, t: pp.dyn, turned: (A.res.turned ? 1 : 0) + (B.res.turned ? 1 : 0), u: state.unlocked ? 1 : 0,
    pt: [pp.parts.roles, pp.parts.warmth, pp.parts.resemblance, pp.parts.harmony].join(','),
    im: [pp.iA.assert, pp.iA.warmth, pp.iB.assert, pp.iB.warmth].map(R).join(',') });
  checkPaid();
}
$('#btn-analyse').addEventListener('click', () => { if (!$('#btn-analyse').disabled) runScan(); });

// Paid earlier but the app closed before the payment callback? Ask the bot server.
async function checkPaid(rep = state) {
  if (!rep || rep.unlocked || !rep.rid || !P.canCheckPaid || !CONFIG.apiBase) return false;
  try {
    const r = await fetchT(CONFIG.apiBase + '/api/paid', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ ...P.auth(), rid: rep.rid }) }, 8000);
    const j = await r.json();
    if (j.paid && !rep.unlocked) {
      rep.unlocked = true; track('paid_restored');
      if (rep === state && screen === 'result') { closeSheet(); unlock(); } else { const keep = state; state = rep; save(); state = keep; }
      return true;
    }
  } catch (_) {}
  return false;
}

// ---------- result + payment ----------
let rubOff = false; // the server answered rub_off once: no ruble button for the rest of this session
function showResult() { show('result'); renderResult($('#result'), state, { pay, payRub: payRubTg, restart, share, del }, priceText(), TG_RUB && !rubOff ? rubText() : null); }
function unlock() {
  state.unlocked = true; save(); if (pendingRid === state.rid) setPending('');
  haptic('n', 'success'); showResult(); toast(t('unlocked'));
}
let paying = false;
async function pay() {
  if (paying) return;
  track('pay_click', TG_RUB ? { pm: 'stars' } : {});
  if (MOCKPAY) { paying = true; setTimeout(() => { paying = false; track('paid', { mock: 1 }); unlock(); }, 700); return; }
  if (!CONFIG.apiBase) { toast(t('payNA')); return; }
  if (P.payKind === 'rub') return payRub();
  if (P.payKind === 'votes') return payVotes();
  if (P.payKind !== 'stars' || !P.hasTg()) {
    if (CONFIG.botUsername) { location.href = 'https://t.me/' + CONFIG.botUsername + '?startapp=web'; return; }
    toast(t('openInTg')); return;
  }
  paying = true;
  const btn = $('#r-pay'); if (btn) btn.disabled = true;
  const done = () => { paying = false; const b = $('#r-pay'); if (b) b.disabled = false; };
  try {
    const r = await fetchT(CONFIG.apiBase + '/api/invoice', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ ...P.auth(), sid, rid: state.rid, test: TESTPAY || undefined }) });
    const j = await r.json();
    if (j.paid) { done(); track('paid_restored'); unlock(); return; }
    if (!r.ok || !j.link) throw new Error(j.error || 'invoice');
    track('invoice_open', TG_RUB ? { pm: 'stars' } : {});
    const rep = state;
    P.tgInvoice(j.link, (status) => {
      done(); track('pay_' + status, TG_RUB ? { pm: 'stars' } : {});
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
// ---------- VK: votes. VK asks our server for the item and tells it about the payment; then we ask the server. ----------
async function payVotes() {
  if (!P.canVkPay()) { toast(t('payVkNA')); return; }
  paying = true;
  const rep = state; const btn = $('#r-pay'); if (btn) btn.disabled = true;
  const done = () => { paying = false; const b = $('#r-pay'); if (b) b.disabled = false; };
  try {
    if (await checkPaid(rep)) { done(); return; } // paid earlier: never show the order box twice
    track('invoice_open');
    const res = await P.vkOrder('rep_' + rep.rid);
    track('pay_' + (res && res.success ? 'paid' : 'cancelled'));
    if (res) { // VK may report success late or not at all: ask our server either way
      for (const ms of [0, 1500, 3500, 7000, 15000]) { // the server may hear from VK a moment after the app
        await new Promise(r => setTimeout(r, ms));
        if (rep.unlocked || await checkPaid(rep)) break;
      }
      if (!rep.unlocked && res.success) toast(t('payPending'));
    }
  } catch (e) {
    const code = e && e.error_data && (e.error_data.error_code || e.error_data.error_reason);
    track('pay_cancelled', { msg: String(code || (e && e.message) || e).slice(0, 60) });
    // 4 = the user closed the box; anything else is a real failure
    if (!(e && e.error_data && (e.error_data.error_code === 4 || /cancel/i.test(String(e.error_data.error_reason || ''))))) toast(P.isIOSvk ? t('payVkIos') : t('payFail'), 4200);
  } finally { done(); }
}

// ---------- MAX and the own site: rubles through YooKassa (email for the 54-FZ receipt, payment page, back to the app) ----------
const MAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
let sheet = null; let pendingRid = ''; let sheetBack = null;
const PENDING_KEY = 'pp_pending';
function setPending(rid) { pendingRid = rid; try { rid ? localStorage.setItem(PENDING_KEY, JSON.stringify({ rid, ts: Date.now() })) : localStorage.removeItem(PENDING_KEY); } catch (_) {} }
function storedPending() { try { const o = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); return o && Date.now() - o.ts < 48 * 3600e3 ? o.rid : ''; } catch (_) { return ''; } }
const sheetOpen = () => !!(sheet && sheet.classList.contains('is-on'));
function closeSheet() {
  if (!sheetOpen()) return;
  sheet.classList.remove('is-on'); sheet.setAttribute('inert', '');
  if (sheetBack && document.contains(sheetBack)) try { sheetBack.focus(); } catch (_) {}
}
function openSheet(html) {
  if (!sheet) {
    sheet = document.createElement('div'); sheet.className = 'sheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'sheet-h');
    sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
    sheet.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeSheet(); return; }
      if (e.key !== 'Tab') return; // keep the focus inside the sheet
      const f = [...sheet.querySelectorAll('button:not([disabled]),input')]; if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    });
    document.body.appendChild(sheet);
  }
  if (!sheetOpen()) sheetBack = document.activeElement;
  sheet.innerHTML = '<div class="sheet-card">' + html + '</div>'; sheet.removeAttribute('inert'); sheet.classList.add('is-on');
  setTimeout(() => { const b = sheet.querySelector('input, .btn'); if (b && sheetOpen()) try { b.focus({ preventScroll: true }); } catch (_) {} }, 60);
  return sheet;
}
// Telegram: the second button on the paywall
function payRubTg() {
  if (paying) return;
  track('pay_click', { pm: 'rub' });
  if (MOCKPAY) return pay();
  if (!CONFIG.apiBase) { toast(t('payNA')); return; }
  payRub();
}
// the offer and the seller's details next to every ruble payment in Telegram (on the own site and in MAX they are on the main screen)
const sellerLine = () => (P.plat === 'tg' && CONFIG.seller ? `<p class="sheet-by sheet-seller">${CONFIG.seller} · <a href="oferta.html" class="js-oferta">${t('terms@rubOffer')}</a></p>` : '');
function wireOferta(s) { s.querySelectorAll('.js-oferta').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); P.openLink('oferta.html'); })); }
let waitTimer = 0;
function waitPaid(rep) { // while the «payment is ready» sheet is open: ask the server every 5 s (Telegram may not tell the page it is visible again)
  clearInterval(waitTimer); const t0 = Date.now();
  waitTimer = setInterval(() => {
    if (!sheetOpen() || rep.unlocked || Date.now() - t0 > 15 * 60e3) { clearInterval(waitTimer); return; }
    if (!document.hidden) checkPaid(rep).then(ok => { if (ok) { setPending(''); clearInterval(waitTimer); } });
  }, 5000);
}
function payRub() {
  const rep = state;
  let saved = ''; try { saved = localStorage.getItem('pp_mail') || ''; } catch (_) {}
  const s = openSheet(`<h3 id="sheet-h">${t('mailH')}</h3><p class="sheet-note" id="pay-note">${t('mailNote')}</p>
    <label class="sr" for="pay-mail">${t('mailH')}</label>
    <input id="pay-mail" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" maxlength="254" aria-describedby="pay-note">
    <p class="sheet-err" id="pay-err" aria-live="polite"></p>
    <button class="btn btn-pay" id="pay-go" type="button">${t('mailGo', { p: rubText() })}</button>
    <button class="btn-link" id="pay-x" type="button">${t('payCancel')}</button><p class="sheet-by">${t('payBy')}</p>${sellerLine()}`);
  wireOferta(s);
  const inp = s.querySelector('#pay-mail'); inp.placeholder = t('mailPh'); inp.value = saved;
  s.querySelector('#pay-x').onclick = closeSheet;
  const go = s.querySelector('#pay-go');
  const submit = async () => {
    const mail = inp.value.trim();
    if (!MAIL_RE.test(mail)) { s.querySelector('#pay-err').textContent = t('mailBad'); inp.focus(); return; }
    try { localStorage.setItem('pp_mail', mail); } catch (_) {}
    go.disabled = true; go.textContent = t('mailWait'); paying = true;
    try {
      const r = await fetchT(CONFIG.apiBase + '/api/rub', { method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ ...P.auth(), sid, rid: rep.rid, email: mail }) });
      const j = await r.json().catch(() => ({}));
      if (j.paid) { closeSheet(); track('paid_restored'); if (state === rep) unlock(); return; }
      if (j.error === 'rub_off') { // the server switched ruble payments in Telegram off: Stars only from now on
        rubOff = true; closeSheet(); document.querySelectorAll('#r-rub').forEach(b => b.remove()); toast(t('payRubOff'), 4200); track('invoice_error', { msg: 'rub_off', pm: 'rub' }); return;
      }
      if (!r.ok || !j.url) throw new Error(j.error || 'payment ' + r.status);
      if (!sheetOpen() || state !== rep) return; // closed with «Отмена» while the payment was being prepared
      track('invoice_open', TG_RUB ? { pm: 'rub' } : {}); setPending(rep.rid);
      if (P.plat === 'web') { location.href = j.url; return; } // the own site: YooKassa brings the visitor back to ?paid=<rid>
      // MAX and Telegram open outside links only right after a tap, so the page opens from a second, fresh tap
      const s2 = openSheet(`<h3 id="sheet-h">${t('payReadyH')}</h3><p class="sheet-note">${t('payReadyT')}</p>
        <button class="btn btn-pay" id="pay-open" type="button">${t('payOpen', { p: rubText() })}</button>
        <button class="btn btn-ghost" id="pay-check" type="button">${t('payCheck')}</button>
        <button class="btn-link" id="pay-x" type="button">${t('payCancel')}</button>`);
      s2.querySelector('#pay-open').onclick = () => { track('pay_open', TG_RUB ? { pm: 'rub' } : {}); P.openLink(j.url); };
      s2.querySelector('#pay-check').onclick = async (e) => { e.target.disabled = true; const ok = await checkPaid(rep); e.target.disabled = false; if (!ok) toast(t('payNotYet'), 3800); };
      s2.querySelector('#pay-x').onclick = closeSheet;
      waitPaid(rep);
    } catch (e) {
      go.disabled = false; go.textContent = t('mailGo', { p: rubText() }); if (sheetOpen()) toast(t('payErr'));
      track('invoice_error', { msg: String(e.name === 'AbortError' ? 'timeout' : e.message || e).slice(0, 60), ...(TG_RUB ? { pm: 'rub' } : {}) });
    } finally { paying = false; }
  };
  go.onclick = submit;
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

}
// back from the payment page: ask the server a few times (focus too: Telegram Desktop does not hide the page)
let backAt = 0;
function onBackFromPay() {
  if (document.hidden || !pendingRid || Date.now() - backAt < 4000) return;
  backAt = Date.now();
  const rep = reports.find(r => r.rid === pendingRid); if (!rep || rep.unlocked) { setPending(''); return; }
  [300, 3000, 8000].forEach(ms => setTimeout(() => { if (!rep.unlocked) checkPaid(rep).then(ok => { if (ok) setPending(''); }); }, ms));
}
document.addEventListener('visibilitychange', onBackFromPay);
window.addEventListener('focus', onBackFromPay);
// the browser's Back from the YooKassa page restores this page from its cache: no button may stay «Готовим оплату…»
window.addEventListener('pageshow', (e) => { if (e.persisted) { paying = false; closeSheet(); } });

function resetUpload() {
  faces.a = faces.b = null; pickSeq.a++; pickSeq.b++;
  ['a', 'b'].forEach(w => { const el = $('#slot-' + w); el.classList.remove('has-photo', 'is-ok', 'is-bad', 'is-wait', 'is-warn'); el.querySelector('.slot-photo img').removeAttribute('src'); });
  $('#consent').checked = false; document.body.classList.remove('has-consent');
  updateAnalyse();
}
function restart() { resetUpload(); show('upload'); }
function share() {
  const text = t('share', { p: state.pair.compat, d: t('d_' + state.pair.dyn) });
  const url = P.appLink('share');
  track('share');
  P.share(text, url).then(opened => { if (!opened && navigator.clipboard) navigator.clipboard.writeText(text + ' ' + url).then(() => toast(t('copied'))); });
}
function del() {
  try { localStorage.removeItem(REPORTS_KEY); localStorage.removeItem('pp_last_v1'); } catch (_) {}
  reports = []; state = null; resetUpload(); refreshLast(); track('delete');
  toast(t('deleted')); show('upload');
}

// ---------- intro ----------
$('#btn-start').addEventListener('click', () => { markStart(0); show('upload'); });
$('#lnk-how').addEventListener('click', (e) => { e.preventDefault(); track('how'); show('intro'); window.scrollTo(0, 0); });
document.querySelectorAll('.js-terms').forEach(a => {
  a.setAttribute('href', t('termsUrl'));
  a.addEventListener('click', (e) => { if (P.plat !== 'web') { e.preventDefault(); P.openLink(t('termsUrl')); } });
});
document.querySelectorAll('.js-last').forEach(b => b.addEventListener('click', () => { state = reports[0]; if (state) { showResult(); track('reopen', { u: state.unlocked ? 1 : 0 }); checkPaid(); } }));
refreshLast();
// where rubles are paid (own site, MAX) the seller's details are on every main screen (YooKassa asks for it)
if (P.payKind === 'rub' && CONFIG.seller) document.querySelectorAll('#seller, #seller2').forEach(el => { el.textContent = CONFIG.seller; el.classList.remove('hidden'); });
if (TG_RUB) { // Telegram with the ruble button: the fine print names both ways to pay
  document.querySelectorAll('[data-i18n="dhFine"]').forEach(el => { el.textContent = t('dhFine@both'); });
  document.querySelectorAll('[data-i18n-html="howS3"]').forEach(el => { el.innerHTML = t('howS3@both'); });
}
document.body.classList.add('is-direct');
show('upload');
// back from YooKassa on the own site (?paid=<rid>): show that report and wait for the payment a little
track('open', { tg: P.plat === 'tg' ? 1 : 0, d: 1 });
// a report waiting for a ruble payment: back from YooKassa on the own site (?paid=<rid>), MAX reopened from the
// payment page (startapp=paid) or simply the app opened again soon after paying
const backRid = qs.get('paid') || (startParam === 'paid' ? storedPending() || (reports[0] && reports[0].rid) : storedPending());
if (qs.get('paid')) history.replaceState(null, '', location.pathname + location.search.replace(/([?&])paid=[^&]*&?/, '$1').replace(/[?&]$/, '') + location.hash);
const waiting = backRid ? reports.find(r => r.rid === backRid) : null;
const explicit = !!qs.get('paid') || startParam === 'paid'; // came back from paying: show that report; otherwise check quietly
if (waiting && !waiting.unlocked) pendingRid = waiting.rid;
if (waiting && explicit) { state = waiting; showResult(); }
else if (qs.get('paid') && !waiting) // paid in another browser (a bank app opened the return address elsewhere)
  setTimeout(() => { const s = openSheet(`<h3 id="sheet-h">${t('otherBrH')}</h3><p class="sheet-note">${t('otherBrT')}</p><button class="btn btn-ghost" id="pay-x" type="button">OK</button>`); s.querySelector('#pay-x').onclick = closeSheet; }, 300);
P.ready.then(() => {
  const rep = waiting || reports[0];
  if (rep && !rep.unlocked) (async () => {
    for (const ms of waiting ? [0, 2500, 6000, 12000, 25000] : [0]) {
      await new Promise(r => setTimeout(r, ms));
      if (rep.unlocked || await checkPaid(rep)) { refreshLast(); break; }
    }
  })();
});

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
