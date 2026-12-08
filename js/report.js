// Result screen: the couple reading. Locked view raises questions (no score digit, partner profile, duel winners,
// pair content hidden); the unlocked view answers them in depth.
import { CONFIG } from './config.js?v=202612082246';
import { t } from './i18n.js';

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// placeholder text under the blur (never the real value, so nothing leaks from the page)
const LOCK = (n = 8) => `<span class="lockword" aria-hidden="true">${('Xxxxxxxxxxxxxxxxxxxxxxxx').slice(0, Math.max(3, n))}</span><span class="sr">${t('hiddenSr')}</span>`;
const LOCKLINE = (n) => `<span class="lockline" aria-hidden="true">${'Xxxxxx xxxx xxxxxxx xxx xxxxx xxxxxxxx xx'.slice(0, n)}</span>`;
const star = `<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6l2.8 5.9 6.4.8-4.7 4.5 1.2 6.4L12 17.1l-5.7 3.1 1.2-6.4-4.7-4.5 6.4-.8z"/></svg>`;
const I = {
  spark: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z"/></svg>',
  crown: '<svg viewBox="0 0 24 24"><path d="M4 17h16l1-10-5 4-4-6-4 6-5-4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  wave: '<svg viewBox="0 0 24 24"><path d="M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  smile: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 14c1 1.6 2.4 2.4 4 2.4s3-.8 4-2.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="9" cy="10" r="1.1" fill="currentColor"/><circle cx="15" cy="10" r="1.1" fill="currentColor"/></svg>',
  sym: '<svg viewBox="0 0 24 24"><path d="M12 3v18" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 2.4"/><path d="M9 6c-3 1-4.5 3.5-4.5 6.5S6 18 9 18M15 6c3 1 4.5 3.5 4.5 6.5S18 18 15 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 5 13h6l-1 9 8-11h-6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  tip: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 4 2.5 20h19z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 10v4M12 17v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.3-7-9.4A4 4 0 0 1 12 8a4 4 0 0 1 7 2.6C19 15.7 12 20 12 20Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="13.5" r="3.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M9 7l1.5-3h3L15 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
};
const TRAITS = ['warmth', 'assert', 'open', 'cheer', 'harmony', 'charisma'];
const TRAIT_LABEL = { warmth: 'im_warmth', assert: 'im_assert', open: 'im_open', cheer: 'im_cheer', harmony: 'im_harmony', charisma: 'im_charisma' };
const DUELS = [['leader', 'crown', 'duelLeader'], ['warmer', 'sun', 'duelWarm'], ['expressive', 'wave', 'duelExpr'],
  ['cheerful', 'smile', 'duelCheer'], ['harmonious', 'sym', 'duelHarm'], ['charismatic', 'bolt', 'duelChar']];
const PART_LABEL = { roles: 'p_roles', warmth: 'p_warmth', resemblance: 'p_resem', harmony: 'p_harmony' };
const gname = (g) => t('g_' + g.id);

function ring(value, locked) {
  const r = 50, C = 2 * Math.PI * r;
  // locked: no digit and no arc length, so the score stays a real question
  const off = locked ? 0 : C * (1 - value / 100);
  const num = locked ? '<span class="qq">??</span>' : String(Math.round(value));
  return `<div class="ring${locked ? ' is-locked' : ''}"><svg viewBox="0 0 120 120"><defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#46e0ff"/><stop offset="1" stop-color="#9a86ff"/></linearGradient></defs>
    <circle class="track" cx="60" cy="60" r="${r}" fill="none" stroke-width="9"/>
    <circle class="val" cx="60" cy="60" r="${r}" fill="none" stroke-width="9" stroke-dasharray="${locked ? '46 ' + (C - 46) : C}" stroke-dashoffset="${locked ? 0 : C}" data-off="${off}"/></svg>
    <div class="ring-num">${num}<small>%</small></div></div>`;
}
const bar = (label, v) => `<div class="ib"><span>${label}</span><b>${Math.round(v)}</b><i><em style="width:0%" data-w="${Math.round(v)}"></em></i></div>`;
const skel = (label) => `<div class="ib is-skel"><span>${label}</span><b aria-hidden="true">··</b><i><em></em></i></div>`;

// 3 statements: the two strongest traits (if clearly high) and the weakest (if clearly low)
function statements(imp) {
  const ranked = TRAITS.map(k => [k, imp[k]]).sort((a, b) => b[1] - a[1]);
  const out = [];
  for (const [k, v] of ranked) if (v >= 56 && out.length < 2) out.push(t('th_' + k));
  const [lk, lv] = ranked[ranked.length - 1];
  if (lv <= 44) out.push(t('tl_' + lk));
  for (const [k, v] of ranked) if (out.length < 3 && v >= 50 && !out.includes(t('th_' + k))) out.push(t('th_' + k));
  for (const [k] of ranked.slice().reverse()) if (out.length < 3 && !out.includes(t('tl_' + k))) out.push(t('tl_' + k));
  return out.slice(0, 3);
}

function profile(who, thumb, arch, imp, locked) {
  const name = who === 'a' ? t('you') : t('partner');
  if (locked) return `<div class="imp is-locked"><div class="imp-h"><img src="${thumb}" alt=""><div><small>${name}</small><b>${LOCK(10)}</b></div></div>
    <p class="imp-t">${LOCKLINE(38)} ${LOCKLINE(30)}</p>${TRAITS.map(k => skel(t(TRAIT_LABEL[k]))).join('')}
    <h5>${t('seenH')}</h5><ul class="seen">${[34, 28, 36].map(n => `<li>${LOCKLINE(n)}</li>`).join('')}</ul>
    <p class="imp-lock">${t('partnerProfileLocked')}</p></div>`;
  return `<div class="imp imp-${who}"><div class="imp-h"><img src="${thumb}" alt=""><div><small>${name}</small><b>${esc(t('ar_' + arch))}</b></div></div>
    <p class="imp-t">${esc(t('art_' + arch))}</p>${TRAITS.map(k => bar(t(TRAIT_LABEL[k]), imp[k])).join('')}
    <h5>${t('seenH')}</h5><ul class="seen">${statements(imp).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
}

function duels(pr, thumbs, locked) {
  return DUELS.map(([key, icon, q]) => {
    const w = pr.duels[key];
    const verdict = locked ? LOCK(6) : w === 'tie' ? t('tieShort') : w === 'na' ? t('na') : w === 'a' ? t('you') : t('partner');
    const cls = (x) => (!locked && w === x ? ' win' : '');
    return `<div class="duel-row"><span class="duel-ic">${I[icon]}</span><div class="duel-q">${t(q)}</div>
      <div class="duel-v"><img class="${cls('a')}" src="${thumbs[0]}" alt=""><img class="${cls('b')}" src="${thumbs[1]}" alt=""><b>${verdict}</b></div></div>`;
  }).join('');
}
const list = (icon, cls, items) => `<ul class="pts ${cls}">${items.map(x => `<li><span>${I[icon]}</span><p>${esc(x)}</p></li>`).join('')}</ul>`;

export function renderResult(root, st, handlers, price, rubPrice) {
  const { cmp, thumbs, unlocked } = st;
  const pr = st.pair;
  const L = !unlocked;
  const turned = (st.turned || []).some(Boolean);
  const d = pr.dyn;
  const html = [];

  html.push(`<div class="res-head"><p class="eyebrow">${t('rep')}</p><button class="btn-link" id="r-new" type="button">${t('newScan')}</button></div>`);
  html.push(`<div class="res-faces"><img src="${thumbs[0]}" alt="${t('you')}"><img src="${thumbs[1]}" alt="${t('partner')}"></div>`);

  // 1. score
  const scoreCopy = L
    ? `<b>${t('scoreLocked')}</b><p>${t('pairType')}: ${LOCK(10)}<br>${t('compat')}: ${LOCK(8)}</p>`
    : `<b>${esc(t('d_' + d))}</b><p><span class="lvl">${t('level_' + pr.level)}</span><br>${t('compat')}</p>`;
  html.push(`<div class="card score-card">${ring(pr.compat, L)}<div class="score-copy">${scoreCopy}</div>${L ? '<span class="shine"></span>' : ''}</div>`);

  if (L) {
    // 2. intrigue built from the real 4 areas (names only, no numbers)
    const spread = pr.spread >= 20;
    const hT = spread ? t('hookSpreadT') : t('hookEvenT');
    const hD = spread ? t('hookSpreadD', { best: t(PART_LABEL[pr.best]), worst: t(PART_LABEL[pr.worst]) }) : t('hookEvenD');
    html.push(`<div class="card hook"><span class="ic">${I.spark}</span><div><b>${hT}</b><p>${hD}</p></div></div>`);
    if (d === 'captain') html.push(`<div class="card hook hook-2"><span class="ic">${I.crown}</span><div><b>${t('hookLeaderT')}</b><p>${t('hookPairD')}</p></div></div>`);
  } else {
    html.push(`<div class="card type-card"><h4>${t('pairH')} · ${t('pairType')} 1 / 6</h4><b>${esc(t('d_' + d))}</b><p>${esc(t('dt_' + d))}</p>
      <div class="view"><small>${t('viewH')}</small><p>${esc(t('dv_' + d))}</p></div></div>`);
    html.push(`<div class="card"><h4>${t('partsH')}</h4>${Object.keys(PART_LABEL).map(k => `${bar(t(PART_LABEL[k]), pr.parts[k])}<p class="pe">${t('pe_' + k)}</p>`).join('')}
      <p class="disclaimer" style="text-align:left;margin:8px 0 0">${t('howCalcT')}</p></div>`);
  }

  // 3. profiles: yours is free (shows the depth), your partner's is the main reason to unlock
  html.push(`<div class="card"><h4>${t('firstImp')}</h4><div class="imps">${profile('a', thumbs[0], pr.archA, pr.iA, false)}${profile('b', thumbs[1], pr.archB, pr.iB, L)}</div></div>`);

  // 4. six duels
  html.push(`<div class="card"><h4>${t('duelsH')} · 6</h4>${duels(pr, thumbs, L)}${turned ? `<p class="disclaimer" style="text-align:left;margin:8px 0 0">${t('symTurned')}</p>` : ''}</div>`);

  // 5. the pair: strengths, friction, tips, date, photo
  if (L) {
    html.push(`<div class="card locked-pair"><h4>${t('strengthsH')}</h4><ul class="pts">${[36, 30, 34].map(n => `<li><span>${I.plus}</span><p>${LOCKLINE(n)}</p></li>`).join('')}</ul>
      <h4 style="margin-top:14px">${t('frictionH')}</h4><ul class="pts">${[32, 28].map(n => `<li><span>${I.warn}</span><p>${LOCKLINE(n)}</p></li>`).join('')}</ul>
      <h4 style="margin-top:14px">${t('tipsH')}</h4><ul class="pts">${[34, 36, 30].map(n => `<li><span>${I.tip}</span><p>${LOCKLINE(n)}</p></li>`).join('')}</ul></div>`);
    html.push(`<div class="card inside"><h4>${t('inside')}</h4><ul><li>${t('in1')}</li><li>${t('in2')}</li><li>${t('in3')}</li><li>${t('in4')}</li><li>${t('in5')}</li></ul></div>`);
  } else {
    html.push(`<div class="card"><h4>${t('strengthsH')}</h4>${list('plus', 'good', [t('ds1_' + d), t('ds2_' + d), t('ds3_' + d)])}
      <h4 style="margin-top:14px">${t('frictionH')}</h4>${list('warn', 'warn', [t('df1_' + d), t('df2_' + d)])}</div>`);
    const nm = (w) => (w === 'a' ? t('nameYou') : t('namePartner'));
    const dw = pr.duels.warmer, dl = pr.duels.leader;
    const photo = (dw === 'tie' || dl === 'tie' || dw === dl) ? t('photoTipTie') : t('photoTip', { w: nm(dw), l: nm(dl) });
    html.push(`<div class="card"><h4>${t('tipsH')}</h4>${list('tip', 'tips', [t('dt1_' + d), t('dt2_' + d), t('dt3_' + d)])}
      <div class="extra"><span>${I.heart}</span><div><small>${t('dateH')}</small><p>${esc(t('dd_' + d))}</p></div></div>
      <div class="extra"><span>${I.cam}</span><div><small>${t('photoH')}</small><p>${esc(photo)}</p></div></div></div>`);
    const top = cmp.top;
    html.push(`<div class="card"><h4>${t('resemH')}</h4><div class="resem"><b>${Math.round(cmp.overall)}%</b><p>${t('resemLine', { f: esc(gname(top).toLowerCase()), q: Math.round(top.score) })}</p></div></div>`);
    html.push(`<details class="card details"><summary>${t('detailsH')}</summary><div class="feat-list">${cmp.groups.map(g => g.na
      ? `<div class="feat"><span class="nm">${esc(gname(g))}</span><span class="pc" style="color:var(--dim)">${t('na')}</span></div>`
      : `<div class="feat"><span class="nm">${esc(gname(g))}</span><span class="pc">${Math.round(g.score)}%</span><span class="bar"><i style="width:${Math.round(g.score)}%"></i></span><div class="vals"><span class="va">${esc(g.a)}</span><span class="vb">${esc(g.b)}</span></div></div>`).join('')}</div></details>`);
    html.push(`<div class="card"><h4>${t('science_h')}</h4><p class="disclaimer" style="text-align:left;margin:4px 0 0;font-size:13px;color:#aab5c8">${t('science_t')}</p></div>`);
    html.push(`<div class="actions-row"><button class="btn btn-primary" id="r-share" type="button">${t('sendPartner')}</button><button class="btn btn-ghost" id="r-again" type="button">${t('another')}</button></div>`);
    html.push(`<button class="btn-link" id="r-delete" type="button" style="margin:2px auto 0">${t('del')}</button>`);
  }
  html.push(`<p class="disclaimer">${t('disclaimer')}</p>`);
  if (L) {
    html.push(`<button class="btn-link" id="r-delete" type="button" style="margin:0 auto">${t('del')}</button>`);
    // Telegram may offer rubles too (rubPrice): Stars stay the main button, card / SBP is the second one
    html.push(`<div class="paywall"><button class="btn btn-pay" id="r-pay" type="button">${t('unlock')} · ${price ? esc(price) : star + CONFIG.priceStars}</button>
      ${rubPrice ? `<button class="btn btn-ghost btn-rub" id="r-rub" type="button">${t('payRubBtn', { p: esc(rubPrice) })}</button>` : ''}
      <p class="paynote">${t(rubPrice ? 'paynote@both' : 'paynote')}</p></div>`);
  }
  root.innerHTML = html.join('');
  root.parentElement.scrollTop = 0;

  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!L) root.querySelectorAll('.ring .val').forEach(c => { c.style.strokeDashoffset = c.dataset.off; });
    root.querySelectorAll('.ib em[data-w]').forEach(i => { i.style.width = i.dataset.w + '%'; });
  }));

  const on = (id, fn) => { const el = root.querySelector('#' + id); if (el) el.addEventListener('click', fn); };
  on('r-pay', handlers.pay); on('r-rub', handlers.payRub); on('r-new', handlers.restart); on('r-again', handlers.restart);
  on('r-share', handlers.share); on('r-delete', handlers.del);
}
