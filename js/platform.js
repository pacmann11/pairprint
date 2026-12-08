// Where the app runs: Telegram, MAX, VK or a plain browser. One build serves all of them.
// The platform and the signed launch data are read from the URL, so they are known before any bridge script
// loads; the bridge (window.__bridge, started in index.html) is needed only for actions.
import { CONFIG } from './config.js?v=202612082246';

const H = location.hash.slice(1), QS = location.search.slice(1);
const Q = new URLSearchParams(QS);
const hp = new URLSearchParams(H);
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);

function tgSession() { try { const o = JSON.parse(sessionStorage.getItem('__telegram__initParams') || 'null'); return o && o.tgWebAppData ? o : null; } catch (_) { return null; } }
function maxSession() { try { return sessionStorage.getItem('WebAppData') || ''; } catch (_) { return ''; } } // MAX's own copy
function detect() {
  if (window.__plat) return window.__plat; // decided by the loader in index.html
  if (hp.get('tgWebAppData') || window.TelegramWebviewProxy || tgSession()) return 'tg';
  if (Q.get('vk_app_id') && Q.get('sign')) return 'vk';
  if (hp.get('WebAppData') || maxSession()) return 'max';
  return 'web';
}
export const plat = detect();

// signed launch data as the server checks it
function tgInit() { const s = tgSession(); return hp.get('tgWebAppData') || (s && s.tgWebAppData) || ''; }
function maxInit() { return hp.get('WebAppData') || maxSession(); }
function vkQuery() { // only the vk_* params and their sign: the server recomputes the sign from exactly these
  const p = new URLSearchParams();
  for (const [k, v] of Q) if (k.startsWith('vk_') || k === 'sign') p.append(k, v);
  return p.toString();
}
function userOf(init) { try { return JSON.parse(new URLSearchParams(init).get('user') || 'null'); } catch (_) { return null; } }

const tgUser = plat === 'tg' ? userOf(tgInit()) : null;
const maxUser = plat === 'max' ? userOf(maxInit()) : null;
export const userLang = String((tgUser && tgUser.language_code) || (maxUser && maxUser.language_code) || (plat === 'vk' && Q.get('vk_language')) || '').toLowerCase();
export const startParam = String((plat === 'tg' && (new URLSearchParams(tgInit()).get('start_param') || Q.get('tgWebAppStartParam')))
  || (plat === 'max' && new URLSearchParams(maxInit()).get('start_param'))
  || (plat === 'vk' && ((/^[a-z0-9_-]{1,32}$/i.test(H) && H) || (Q.get('vk_ref') ? 'vk_' + Q.get('vk_ref') : ''))) // ad tag: vk.com/app<id>#<tag>
  || Q.get('src') || '').slice(0, 32);

// The own site (CONFIG.site) takes rubles through YooKassa like MAX; any other plain page sends people to Telegram.
const onSite = !!CONFIG.site && location.origin === new URL(CONFIG.site).origin;
export const payKind = plat === 'tg' ? 'stars' : plat === 'vk' ? 'votes' : (plat === 'max' || onSite || (LOCAL && Q.get('pay') === 'rub')) ? 'rub' : 'tglink';

// a random device key stands in for an account on the own site (it only links a payment to this browser)
function devKey() {
  try {
    let k = localStorage.getItem('pp_dev');
    if (!/^[0-9a-f]{32}$/.test(k || '')) { const a = new Uint8Array(16); crypto.getRandomValues(a); k = Array.from(a, b => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('pp_dev', k); }
    return k;
  } catch (_) { return ''; }
}
// what the server needs to know who is asking
export function auth() {
  if (plat === 'tg') { const WA = tg(); return { plat: 'tg', initData: (WA && WA.initData) || tgInit() }; }
  if (plat === 'max') { const WA = max(); return { plat: 'max', initData: (WA && WA.initData) || maxInit() }; }
  if (plat === 'vk') return { plat: 'vk', vk: vkQuery() };
  return { plat: 'web', dev: devKey() };
}
export const canCheckPaid = plat === 'tg' || plat === 'max' || plat === 'vk' || payKind === 'rub';

// ---------- bridges ----------
const tg = () => (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? window.Telegram.WebApp : null);
const max = () => window.WebApp || null;
const vk = () => window.vkBridge || null;
// VK's bridge outside VK (a copied link in a normal browser) never answers: treat that as a plain page
const vkEmbedded = () => !!vk() && (typeof vk().isEmbedded !== 'function' || vk().isEmbedded());
const bridgeLoaded = () => (plat === 'tg' ? !!tg() : plat === 'max' ? !!max() : plat === 'vk' ? vkEmbedded() : false);
// init runs whenever the bridge arrives, even after main.js stopped waiting for it
if (window.__bridge) window.__bridge.then(() => init());
export const ready = Promise.race([window.__bridge || Promise.resolve(), new Promise(r => setTimeout(r, plat === 'tg' ? 10000 : 6000))])
  .then(() => { init(); return bridgeLoaded(); });
export const platformName = () => (plat === 'tg' ? 'tg:' + (hp.get('tgWebAppPlatform') || (tg() && tg().platform) || '') : plat === 'max' ? 'max:' + (hp.get('WebAppPlatform') || (max() && max().platform) || '')
  : plat === 'vk' ? 'vk:' + (Q.get('vk_platform') || '') : 'web');

let backFn = null, inited = false, backWanted = null;
function init() {
  if (inited || !bridgeLoaded()) return;
  inited = true;
  if (backWanted !== null) setTimeout(() => back.show(backWanted), 0);
  try {
    if (plat === 'tg' && tg()) {
      const WA = tg(); WA.ready(); WA.expand();
      WA.setHeaderColor && WA.setHeaderColor('#04060b'); WA.setBackgroundColor && WA.setBackgroundColor('#04060b');
      WA.disableVerticalSwipes && WA.disableVerticalSwipes();
      WA.BackButton.onClick(() => backFn && backFn());
    } else if (plat === 'max' && max()) {
      const WA = max(); WA.ready && WA.ready();
      WA.disableVerticalSwipes && WA.disableVerticalSwipes();
      WA.BackButton && WA.BackButton.onClick(() => backFn && backFn());
    } else if (plat === 'vk' && vk()) {
      vk().send('VKWebAppInit').catch(() => {});
      vk().send('VKWebAppSetViewSettings', { status_bar_style: 'light', action_bar_color: '#04060b', navigation_bar_color: '#04060b' }).catch(() => {});
    }
  } catch (_) {}
}
// native Back button (Telegram, MAX); VK has none, every screen has its own buttons
export const back = {
  onClick(fn) { backFn = fn; },
  show(on) {
    backWanted = on;
    try {
      const B = plat === 'tg' ? tg() && tg().BackButton : plat === 'max' ? max() && max().BackButton : null;
      if (B) on ? B.show() : B.hide();
    } catch (_) {}
  },
};
export function haptic(kind, v) { // kind 'i' impact (light/medium), 'n' notification (success/error)
  try {
    if (plat === 'tg' && tg() && tg().HapticFeedback) kind === 'n' ? tg().HapticFeedback.notificationOccurred(v) : tg().HapticFeedback.impactOccurred(v);
    else if (plat === 'max' && max() && max().HapticFeedback) kind === 'n' ? max().HapticFeedback.notificationOccurred(v) : max().HapticFeedback.impactOccurred(v);
    else if (plat === 'vk' && vk()) (kind === 'n' ? vk().send('VKWebAppTapticNotificationOccurred', { type: v }) : vk().send('VKWebAppTapticImpactOccurred', { style: v })).catch(() => {});
  } catch (_) {}
}
// external page (terms, payment). MAX needs it to follow a tap; Telegram opens its in-app browser.
export function openLink(url) {
  url = new URL(url, location.href).href;
  if (plat === 'tg' && tg()) return tg().openLink(url);
  if (plat === 'max' && max() && max().openLink) return max().openLink(url);
  const w = window.open(url, '_blank');
  if (w) { try { w.opener = null; } catch (_) {} } else location.href = url; // blocked pop-up or no bridge: same tab
}
export const appLink = (src) => (plat === 'max' ? (CONFIG.maxBot ? `https://max.ru/${CONFIG.maxBot}?startapp=${src}` : CONFIG.site || location.origin + location.pathname)
  : plat === 'vk' && Q.get('vk_app_id') ? `https://vk.com/app${Q.get('vk_app_id')}`
  : plat === 'web' && CONFIG.site && payKind === 'rub' ? CONFIG.site
  : CONFIG.botUsername ? `https://t.me/${CONFIG.botUsername}?startapp=${src}` : location.origin + location.pathname);
// returns true when a share sheet was opened
export async function share(text, url) {
  try {
    if (plat === 'tg' && tg()) { tg().openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text)); return true; }
    if (plat === 'max' && max() && max().shareMaxContent) { await max().shareMaxContent({ text, link: url }); return true; }
    if (plat === 'vk' && vkEmbedded()) { await vk().send('VKWebAppShare', { link: url, text }); return true; }
  } catch (_) { return true; } // the user closed the sheet
  if (navigator.share) { try { await navigator.share({ text, url }); } catch (_) {} return true; }
  return false;
}
export const isIOSvk = plat === 'vk' && /iphone|ipad/.test(Q.get('vk_platform') || '');
export const canVkPay = () => vkEmbedded();
export async function vkOrder(item) { // VK votes: VK asks our server for the price, the user confirms
  if (!vkEmbedded()) throw new Error('no bridge');
  return vk().send('VKWebAppShowOrderBox', { type: 'item', item });
}
export function tgInvoice(link, cb) { tg().openInvoice(link, cb); }
export const hasTg = () => !!tg();
