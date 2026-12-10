// Face engine: loads MediaPipe Face Landmarker, finds 478 landmarks, measures features, compares two faces.
// Everything runs on the device; no image leaves the page.

import { t } from './i18n.js';
const VENDOR = new URL('../vendor/mediapipe/', import.meta.url).href;
const MODEL_URL = new URL('../models/face_landmarker.task', import.meta.url).href;
const SIZES = { wasm: 14936533, model: 3758596 }; // uncompressed bytes, for the progress bar

let enginePromise = null;
const listeners = new Set();
let mpModule = null;
export let TESS = [];          // mesh edges [[a,b], ...]
export const engineState = { progress: 0, ready: false, error: null };

async function fetchWithProgress(url, total, onBytes) {
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
  if (!res.body || !res.body.getReader) { const b = new Uint8Array(await res.arrayBuffer()); onBytes(b.length); return b; }
  const reader = res.body.getReader();
  const chunks = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length; onBytes(value.length);
  }
  const out = new Uint8Array(got); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// Phones drop long downloads (switching cell towers, the app sent to the background, VK/MAX in-app browsers).
// 08.12: 17 of 81 site visitors saw «network error» / «Load failed» and nothing tried again.
// So each file gets TRIES attempts; between attempts we wait until the page is on screen again.
// The final error says how many attempts ran and whether the page was hidden when the first one broke.
const TRIES = 3;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function whenVisible() {
  if (document.visibilityState !== 'hidden') return Promise.resolve();
  return new Promise(resolve => {
    const on = () => { if (document.visibilityState === 'hidden') return; document.removeEventListener('visibilitychange', on); resolve(); };
    document.addEventListener('visibilitychange', on);
  });
}
async function fetchWithRetry(url, total, onBytes) {
  let first = '';
  for (let n = 1; ; n++) {
    let got = 0;
    try {
      return await fetchWithProgress(url, total, (b) => { got += b; onBytes(b); });
    } catch (err) {
      if (got) onBytes(-got); // this attempt's bytes are thrown away: the bar goes back
      if (!first) first = document.visibilityState === 'hidden' ? 'hidden' : 'visible';
      const msg = String((err && err.message) || err);
      if (n >= TRIES || /^HTTP 4/.test(msg)) throw new Error(`${msg} · try ${n} · ${first}`);
      await sleep(700 * n);
      await whenVisible();
    }
  }
}

export function loadEngine(onProgress) {
  if (onProgress) { listeners.add(onProgress); onProgress(engineState.progress); }
  if (enginePromise) return enginePromise;
  const emit = (p) => listeners.forEach(fn => { try { fn(p); } catch (_) {} });
  enginePromise = (async () => {
    let loaded = 0; const total = SIZES.wasm + SIZES.model;
    const bump = (n) => { loaded += n; engineState.progress = Math.max(0, Math.min(0.97, loaded / total)); emit(engineState.progress); };
    const modP = import(VENDOR + 'vision_bundle.mjs');
    // Warm the HTTP cache for the wasm (MediaPipe fetches it again itself) and read the model ourselves.
    const [mod, wasm, model] = await Promise.all([
      modP,
      fetchWithRetry(VENDOR + 'vision_wasm_internal.wasm', SIZES.wasm, bump).catch(() => null),
      fetchWithRetry(MODEL_URL, SIZES.model, bump),
    ]);
    mpModule = mod;
    const { FaceLandmarker } = mod;
    // hand the bytes we already downloaded to MediaPipe instead of letting it fetch the 15 MB file again
    const wasmUrl = wasm ? URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })) : VENDOR + 'vision_wasm_internal.wasm';
    const fileset = { wasmLoaderPath: VENDOR + 'vision_wasm_internal.js', wasmBinaryPath: wasmUrl };
    const lm = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 3,
      minFaceDetectionConfidence: 0.45,
      minFacePresenceConfidence: 0.45,
      outputFacialTransformationMatrixes: true,
      outputFaceBlendshapes: false,
    });
    const seen = new Set();
    TESS = [];
    for (const c of (FaceLandmarker.FACE_LANDMARKS_TESSELATION || [])) {
      const a = Math.min(c.start, c.end), b = Math.max(c.start, c.end), key = a * 1000 + b;
      if (!seen.has(key)) { seen.add(key); TESS.push([a, b]); }
    }
    engineState.ready = true; engineState.progress = 1; emit(1);
    return lm;
  })().catch(err => { engineState.error = err; enginePromise = null; throw err; });
  return enginePromise;
}

// ---------- image preparation ----------
export async function prepareImage(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) {
    bmp = await new Promise((resolve, reject) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }
  const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
  const k = Math.min(1, 1280 / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  return c;
}

// ---------- landmark index sets (MediaPipe canonical mesh) ----------
export const IDX = {
  oval: [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109],
  eyeR: [33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246],
  eyeL: [263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466],
  browR: [70,63,105,66,107,55,65,52,53,46],
  browL: [300,293,334,296,336,285,295,282,283,276],
  browRUp: [70,63,105,66,107], browLUp: [300,293,334,296,336],
  irisR: [468,469,470,471,472], irisL: [473,474,475,476,477],
  lipsOut: [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146],
  lipsIn: [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95],
  noseBridge: [168,6,197,195,5,4,1],
  noseBase: [98,97,2,326,327],
  noseWing: [129,98,97,2,326,327,358],
  jaw: [234,93,132,58,172,136,150,149,176,148,152,377,400,378,379,365,397,288,361,323,454],
  midline: [10,151,9,8,168,6,197,195,5,4,1,19,94,2,164,0,17,18,200,199,175,152],
  earR: [127,234,93], earL: [356,454,323],
};
const PAIRS = (() => {
  const p = [[33,263],[133,362],[159,386],[145,374],[160,387],[144,373],[70,300],[105,334],[107,336],[63,293],[66,296],
    [129,358],[98,327],[61,291],[40,270],[91,321],[37,267],[84,314],[116,345],[123,352],[50,280],[205,425]];
  const ovR = [109,67,103,54,21,162,127,234,93,132,58,172,136,150,149,176,148];
  const ovL = [338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377];
  ovR.forEach((r, i) => p.push([r, ovL[i]]));
  return p;
})();

// ---------- geometry helpers ----------
const dist = (P, a, b) => Math.hypot(P[a].x - P[b].x, P[a].y - P[b].y);
const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
const deg = (r) => r * 180 / Math.PI;
function angleAt(P, o, a, b) {
  const ax = P[a].x - P[o].x, ay = P[a].y - P[o].y, bx = P[b].x - P[o].x, by = P[b].y - P[o].y;
  const c = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
  return deg(Math.acos(Math.max(-1, Math.min(1, c))));
}
function bbox(P, ids) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const i of ids) { const p = P[i]; if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
export { bbox };

function poseFromMatrix(m) {
  if (!m || !m.data || m.data.length < 16) return { yaw: 0, pitch: 0, roll: 0 };
  const d = m.data; // column-major 4x4
  const r00 = d[0], r10 = d[1], r20 = d[2], r21 = d[6], r22 = d[10];
  const yaw = deg(Math.asin(Math.max(-1, Math.min(1, -r20))));
  const pitch = deg(Math.atan2(r21, r22));
  const roll = deg(Math.atan2(r10, r00));
  return { yaw, pitch, roll };
}

// ---------- detection + measurement ----------
// Faces found in the part (x, y, w, h) of the canvas, with points in whole-canvas pixels.
// cut: the face touches the edge of that part (the model guesses the points outside it).
function detectPart(lm, canvas, x, y, w, h) {
  let input = canvas;
  if (x || y || w !== canvas.width || h !== canvas.height) {
    input = document.createElement('canvas'); input.width = w; input.height = h;
    input.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
  }
  const res = lm.detect(input);
  const edge = (p) => p.x < 0.005 || p.x > 0.995 || p.y < 0.005 || p.y > 0.995;
  return (res.faceLandmarks || []).map((f, i) => {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const p of f) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
    return {
      raw: f.map(p => ({ x: x + p.x * w, y: y + p.y * h, z: p.z * w })),
      n: f.length, cut: IDX.oval.some(k => edge(f[k])),
      area: (x1 - x0) * w * (y1 - y0) * h, cx: x + (x0 + x1) / 2 * w, cy: y + (y0 + y1) / 2 * h, fw: (x1 - x0) * w,
      matrix: (res.facialTransformationMatrixes || [])[i],
    };
  });
}
// The face finder works on the whole photo shrunk to a small square, so a face narrower than ~10% of the
// photo (half-body shot, photo with friends) is missed although it is big enough to measure.
// Look again in overlapping parts of the photo: 2×2 parts of 62%, then 3×3 parts of 45%.
const TILES = [[2, 0.62], [3, 0.45]];
function detectTiles(lm, canvas, n, f) {
  const W = canvas.width, H = canvas.height, w = Math.round(W * f), h = Math.round(H * f);
  const found = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = Math.round((W - w) * i / (n - 1)), y = Math.round((H - h) * j / (n - 1));
    found.push(...detectPart(lm, canvas, x, y, w, h));
  }
  // a face cut by a part's edge is whole in a neighbouring part; keep cut ones only if nothing else is found
  const whole = found.filter(d => !d.cut);
  const list = whole.length ? whole : found;
  // the same face found in two overlapping parts counts once (keep the larger find)
  list.sort((a, b) => b.area - a.area);
  const uniq = [];
  for (const d of list) if (!uniq.some(u => Math.hypot(u.cx - d.cx, u.cy - d.cy) < 0.5 * Math.max(u.fw, d.fw))) uniq.push(d);
  return uniq;
}

export async function analyseCanvas(canvas) {
  const lm = await loadEngine();
  const W = canvas.width, H = canvas.height;
  let faces = detectPart(lm, canvas, 0, 0, W, H), tiles = 0;
  for (const [n, f] of TILES) {
    if (faces.length) break;
    faces = detectTiles(lm, canvas, n, f); tiles = n;
  }
  if (!faces.length) return { ok: false, reason: 'noface', tiles, message: 'No face found. Try a clearer, front-facing photo.' };
  let best = 0;
  faces.forEach((d, i) => { if (d.area > faces[best].area) best = i; });
  const bestArea = faces[best].area;
  const multi = faces.filter(d => d.area > bestArea * 0.35).length > 1;
  const raw = faces[best].raw;
  // the model always returns 478 points, guessing the ones outside the photo: reject faces cut by the edge
  if (faces[best].n < 478 || faces[best].cut) return { ok: false, reason: 'partial', tiles, message: 'Part of the face is outside the photo. Use a photo that shows the whole face.' };
  const faceW = Math.hypot(raw[234].x - raw[454].x, raw[234].y - raw[454].y);
  if (faceW < 70) return { ok: false, reason: 'small', tiles, message: 'Face is too small. Use a closer photo.' };
  const pose = poseFromMatrix(faces[best].matrix);
  if (Math.abs(pose.yaw) > 25 || Math.abs(pose.pitch) > 28) {
    return { ok: false, reason: 'pose', tiles, message: 'Face is turned too much. Use a straight-on photo.' };
  }
  const m = measure(raw, pose);
  if (Math.abs(m.yawRatio) > 0.3) {
    return { ok: false, reason: 'pose', tiles, message: 'Face is turned. Use a straight-on photo.' };
  }
  const turned = Math.abs(pose.yaw) > 10 || Math.abs(pose.pitch) > 18;
  return { ok: true, multi, turned, raw, pose, m, W, H, tiles };
}

// Rotate the 3D landmarks back to a frontal pose (yaw, then pitch) around the nose bridge.
export const POSE_SIGN = { yaw: 1, pitch: -1 }; // signs checked on test photos (turned face -> frontal; same person, different pitch -> consistent vertical ratios)
function frontalize(raw, pose, sign = POSE_SIGN) {
  const c = raw[168];
  const ty = sign.yaw * pose.yaw * Math.PI / 180, tp = sign.pitch * pose.pitch * Math.PI / 180;
  const cy = Math.cos(ty), sy = Math.sin(ty), cp = Math.cos(tp), sp = Math.sin(tp);
  return raw.map(q => {
    const x = q.x - c.x, y = q.y - c.y, z = q.z - c.z;
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    const y1 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    return { x: x1 + c.x, y: y1 + c.y, z: z2 + c.z };
  });
}

// Measure in a frontalized, roll-corrected frame (eye line horizontal).
export function measure(raw0, pose, sign) {
  const raw = pose ? frontalize(raw0, pose, sign) : raw0;
  const R = raw[468], L = raw[473];
  const ang = Math.atan2(L.y - R.y, L.x - R.x);
  const cx = (R.x + L.x) / 2, cy = (R.y + L.y) / 2, c = Math.cos(-ang), s = Math.sin(-ang);
  const P = raw.map(p => ({ x: cx + (p.x - cx) * c - (p.y - cy) * s, y: cy + (p.x - cx) * s + (p.y - cy) * c }));

  const IPD = dist(P, 468, 473);
  const irisR = (dist(P, 469, 471) + dist(P, 470, 472)) / 2;
  const irisL = (dist(P, 474, 476) + dist(P, 475, 477)) / 2;
  let mmPerPx = 11.7 / ((irisR + irisL) / 2), scaleRef = 'iris 11.7 mm';
  if (!isFinite(mmPerPx) || IPD * mmPerPx < 48 || IPD * mmPerPx > 76) { mmPerPx = 62.5 / IPD; scaleRef = 'avg IPD'; } // fallback: average IPD
  const mm = (px) => px * mmPerPx;

  const FW = dist(P, 234, 454), FH = dist(P, 10, 152), JW = dist(P, 172, 397), FoW = dist(P, 54, 284), CkW = dist(P, 116, 345);
  const eyeWR = dist(P, 33, 133), eyeWL = dist(P, 263, 362);
  const eyeHR = dist(P, 159, 145), eyeHL = dist(P, 386, 374);
  const tiltR = deg(Math.atan2(P[133].y - P[33].y, Math.abs(P[133].x - P[33].x)));
  const tiltL = deg(Math.atan2(P[362].y - P[263].y, Math.abs(P[362].x - P[263].x)));
  const ICD = dist(P, 133, 362);
  const eyeY = (P[468].y + P[473].y) / 2;

  const browPeak = (ids) => ids.reduce((b, i) => (P[i].y < P[b].y ? i : b), ids[0]);
  const pkR = browPeak(IDX.browRUp), pkL = browPeak(IDX.browLUp);
  const browHR = (P[159].y - P[pkR].y) / IPD, browHL = (P[386].y - P[pkL].y) / IPD;
  const archOf = (a, b, pk) => {
    const ax = P[a].x, ay = P[a].y, bx = P[b].x, by = P[b].y;
    const t = Math.abs((by - ay) * P[pk].x - (bx - ax) * P[pk].y + bx * ay - by * ax) / Math.hypot(bx - ax, by - ay);
    return t / Math.hypot(bx - ax, by - ay);
  };
  const archR = archOf(70, 107, pkR), archL = archOf(300, 336, pkL);

  const NW = dist(P, 129, 358), NL = dist(P, 168, 2);
  const MW = dist(P, 61, 291), UL = dist(P, 0, 13), LL = dist(P, 14, 17);
  const mouthY = (P[61].y + P[291].y) / 2;
  const noseBaseY = P[2].y;
  const cheekY = (P[116].y + P[345].y) / 2;
  const gonR = angleAt(P, 172, 234, 152), gonL = angleAt(P, 397, 454, 152);
  const chinH = dist(P, 17, 152), chinW = dist(P, 176, 400);
  const earY = (P[234].y + P[454].y) / 2;
  const earSpan = ((P[93].y - P[127].y) + (P[323].y - P[356].y)) / 2;
  const tTop = P[10].y, tNas = P[168].y, tSub = P[2].y, tChin = P[152].y;
  const tTot = tChin - tTop;

  // symmetry: least-squares midline x = a*y + b, reflect pairs
  const ml = IDX.midline.map(i => P[i]);
  const my = mean(ml.map(p => p.y)), mx = mean(ml.map(p => p.x));
  let sxy = 0, syy = 0; for (const p of ml) { sxy += (p.y - my) * (p.x - mx); syy += (p.y - my) ** 2; }
  const a = syy ? sxy / syy : 0, b = mx - a * my;
  const nlen = Math.hypot(1, a); // line: x - a*y - b = 0, normal (1,-a)/nlen
  const reflect = (p) => { const dd = (p.x - a * p.y - b) / nlen; return { x: p.x - 2 * dd / nlen, y: p.y + 2 * dd * a / nlen }; };
  const devs = PAIRS.map(([r, l]) => { const q = reflect(P[l]); return Math.hypot(q.x - P[r].x, q.y - P[r].y) / IPD; });
  const symDev = mean(devs);
  const symmetry = Math.max(55, Math.min(99.4, 100 - symDev * 260));

  const yawRatio = ((P[1].x - P[234].x) - (P[454].x - P[1].x)) / ((P[454].x - P[234].x) || 1);

  return {
    P, ang: deg(ang), mmPerPx, scaleRef, yawRatio,
    // raw sizes (mm, ≈) for display
    mmIPD: mm(IPD), mmFW: mm(FW), mmFH: mm(FH), mmJW: mm(JW), mmNW: mm(NW), mmNL: mm(NL), mmMW: mm(MW),
    mmEyeW: mm((eyeWR + eyeWL) / 2), mmEyeH: mm((eyeHR + eyeHL) / 2), mmICD: mm(ICD), mmUL: mm(UL), mmLL: mm(LL), mmChinH: mm(chinH), mmCkW: mm(CkW),
    // dimensionless metrics used for comparison
    faceRatio: FH / FW, jawRatio: JW / FW, foreheadRatio: FoW / FW,
    eyeAspect: (eyeHR / eyeWR + eyeHL / eyeWL) / 2, canthalTilt: (tiltR + tiltL) / 2,
    eyeSpacing: ICD / ((eyeWR + eyeWL) / 2), ipdRatio: IPD / FW,
    browHeight: (browHR + browHL) / 2, browArch: (archR + archL) / 2,
    nasalIndex: NW / NL * 100, noseLength: NL / FH,
    mouthWidth: MW / IPD, lipFullness: (UL + LL) / MW, lipBalance: UL / Math.max(LL, 1e-3),
    cheekWidth: CkW / FW, cheekHeight: (cheekY - eyeY) / Math.max(mouthY - eyeY, 1e-3),
    gonialAngle: (gonR + gonL) / 2, chinHeight: chinH / FH, chinWidth: chinW / JW,
    earLine: (earY - eyeY) / Math.max(noseBaseY - eyeY, 1e-3), earSpan: earSpan / FH,
    thirdUpper: (tNas - tTop) / tTot, thirdMid: (tSub - tNas) / tTot, thirdLower: (tChin - tSub) / tTot,
    symmetry, symDev,
    peaks: [pkR, pkL],
  };
}

// ---------- face shape (heuristic, for display) ----------
export function faceShape(m) {
  // thresholds fit this landmark set: height = forehead point 10 to chin, width = 234-454
  const r = m.faceRatio, jaw = m.jawRatio, fore = m.foreheadRatio, ck = m.cheekWidth;
  if (r > 1.42) return 'Oblong';
  if (fore - jaw > 0.12) return 'Heart';
  if (ck > fore + 0.06 && ck > jaw + 0.16) return 'Diamond';
  if (r < 1.3 && jaw > 0.83) return 'Square';
  if (r < 1.22) return 'Round';
  return 'Oval';
}

// ---------- comparison ----------
// σ = typical spread of the metric between different people (calibration constants).
const SPEC = {
  faceRatio: 0.06, foreheadRatio: 0.04, jawRatio: 0.04,
  eyeAspect: 0.045, canthalTilt: 3.0,
  eyeSpacing: 0.09, ipdRatio: 0.025,
  browHeight: 0.045, browArch: 0.03,
  nasalIndex: 8, noseLength: 0.02,
  mouthWidth: 0.07, lipFullness: 0.05, lipBalance: 0.15,
  cheekWidth: 0.03, cheekHeight: 0.06,
  gonialAngle: 5, chinHeight: 0.015, chinWidth: 0.05,
  earLine: 0.08, earSpan: 0.03,
  thirdUpper: 0.02, thirdMid: 0.02, thirdLower: 0.02,
  symmetry: 3.5,
};
const sub = (a, b, s) => 100 * Math.exp(-Math.abs(a - b) / (2.2 * s));

const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2), sgn = (v) => (v >= 0 ? '+' : '') + v.toFixed(1);
export const mmf = (v) => (v >= 15 ? String(Math.round(v)) : v.toFixed(1)); // approximate sizes: no false precision
export const GROUPS = [
  { id: 'shape', w: 1.2, keys: ['faceRatio', 'foreheadRatio'], fmt: (m) => t('sh_' + faceShape(m)) + ' · ' + f2(m.faceRatio) },
  { id: 'eyes', w: 1.3, keys: ['eyeAspect', 'canthalTilt'], fmt: (m) => t('f_tilt') + ' ' + sgn(m.canthalTilt) + '°' },
  { id: 'spacing', w: 1.0, keys: ['eyeSpacing', 'ipdRatio'], fmt: (m) => t('l_ipd') + ' ' + mmf(m.mmIPD) + ' ' + t('mm') },
  { id: 'brows', w: 0.8, keys: ['browHeight', 'browArch'], fmt: (m) => t('f_arch') + ' ' + f1(m.browArch * 100) + '%' },
  { id: 'nose', w: 1.2, keys: ['nasalIndex', 'noseLength'], fmt: (m) => t('f_index') + ' ' + Math.round(m.nasalIndex) },
  { id: 'lips', w: 1.1, keys: ['mouthWidth', 'lipFullness', 'lipBalance'], fmt: (m) => mmf(m.mmMW) + ' ' + t('f_wide') },
  { id: 'cheeks', w: 0.9, keys: ['cheekWidth', 'cheekHeight'], fmt: (m) => mmf(m.mmCkW) + ' ' + t('mm') },
  { id: 'jaw', w: 1.0, keys: ['jawRatio', 'gonialAngle'], fmt: (m) => t('f_angle') + ' ' + Math.round(m.gonialAngle) + '°' },
  { id: 'chin', w: 0.7, keys: ['chinHeight', 'chinWidth'], fmt: (m) => mmf(m.mmChinH) + ' ' + t('mm') },
  { id: 'ears', w: 0.6, keys: ['earLine', 'earSpan'], fmt: (m) => t('f_level') + ' ' + f2(m.earLine) },
  { id: 'thirds', w: 1.0, keys: ['thirdUpper', 'thirdMid', 'thirdLower'], fmt: (m) => [m.thirdUpper, m.thirdMid, m.thirdLower].map(v => Math.round(v * 100)).join('/') },
  { id: 'sym', w: 0.6, keys: ['symmetry'], fmt: (m) => f1(m.symmetry) + '%' },
];

export const TYPES = [
  { id: 'mirror', name: 'The Mirror', text: 'Your faces echo each other in almost every proportion. People may ask if you two are related.' },
  { id: 'echo', name: 'The Echo', text: 'Consistently alike across features: a calm, even resemblance with no big contrasts.' },
  { id: 'spark', name: 'The Spark', text: 'Some features are nearly identical while others are total opposites. A striking mix.' },
  { id: 'harmony', name: 'The Harmony', text: 'Different faces with balanced, complementary proportions. Nothing clashes.' },
  { id: 'puzzle', name: 'The Puzzle', text: 'A few strong matches hidden among clear contrasts. You fit like puzzle pieces.' },
  { id: 'magnets', name: 'The Magnets', text: 'Classic opposites: your faces share few proportions. Two very different looks side by side.' },
];

// opts.turned: a photo is turned, so symmetry reflects the camera angle, not the face -> left out of the score.
export function compare(A, B, opts = {}) {
  const groups = GROUPS.map(g => {
    const subs = g.keys.map(k => sub(A[k], B[k], SPEC[k]));
    const na = g.id === 'sym' && opts.turned;
    return { id: g.id, name: t('g_' + g.id), w: na ? 0 : g.w, score: na ? null : mean(subs), na, a: g.fmt(A), b: g.fmt(B) };
  });
  const scored = groups.filter(g => !g.na);
  const wsum = scored.reduce((s, g) => s + g.w, 0);
  const overall = scored.reduce((s, g) => s + g.score * g.w, 0) / wsum;
  const scores = scored.map(g => g.score);
  const sd = Math.sqrt(mean(scores.map(v => (v - mean(scores)) ** 2)));
  let type;
  if (overall >= 80) type = 'mirror';
  else if (overall >= 70) type = sd < 15 ? 'echo' : 'spark';
  else if (overall >= 58) type = sd < 15 ? 'harmony' : 'puzzle';
  else type = 'magnets';
  const sorted = [...scored].filter(g => g.id !== 'sym').sort((x, y) => y.score - x.score);
  return {
    overall, sd, groups, type, top: sorted[0], top3: sorted.slice(0, 3), bottom: sorted[sorted.length - 1],
    symA: A.symmetry, symB: B.symmetry, shapeA: faceShape(A), shapeB: faceShape(B),
    nearIdentical: scored.filter(g => g.score >= 90).length, lead: sorted[0].score - sorted[1].score,
  };
}

// ---------- first impression (how a face tends to come across) ----------
// Based on face-perception research: people form consistent impressions of warmth/trustworthiness and of
// dominance/assertiveness from facial structure within ~100 ms (Willis & Todorov 2006; Oosterhof & Todorov 2008).
// Cues used: eye size & openness, brow height, mouth-corner lift, roundness (baby-face cues -> warmth);
// width-to-height ratio, jaw & chin, lowered brows (-> assertiveness). It describes perception, not personality.
const zf = (v, mu, sd) => (v - mu) / sd;
const to100 = (z) => Math.max(8, Math.min(95, 50 + 18 * z));
export function impression(m) {
  const P = m.P;
  const MW = Math.hypot(P[61].x - P[291].x, P[61].y - P[291].y) || 1;
  const corner = (((P[13].y + P[14].y) / 2) - ((P[61].y + P[291].y) / 2)) / MW; // > 0: corners above the lip line
  const browY = (P[m.peaks[0]].y + P[m.peaks[1]].y) / 2;
  const upperH = Math.max(1, P[0].y - browY);
  const fwhr = Math.hypot(P[234].x - P[454].x, P[234].y - P[454].y) / upperH;
  const eyeSize = m.mmEyeW / m.mmFW;
  const warmZ = (0.30 * zf(eyeSize, IMP.eyeSize[0], IMP.eyeSize[1]) + 0.20 * zf(m.eyeAspect, 0.31, 0.04) - 0.20 * zf(m.faceRatio, 1.31, 0.05)
    + 0.20 * zf(m.browHeight, 0.32, 0.04) + 0.25 * zf(corner, IMP.corner[0], IMP.corner[1]) + 0.15 * zf(m.lipFullness, 0.32, 0.05)
    - 0.15 * zf(m.jawRatio, 0.79, 0.03) - 0.10 * zf(m.noseLength, 0.30, 0.02)) / 0.57;
  const assertZ = (0.35 * zf(fwhr, IMP.fwhr[0], IMP.fwhr[1]) + 0.25 * zf(m.jawRatio, 0.79, 0.03) + 0.15 * zf(m.chinHeight, 0.20, 0.015)
    - 0.25 * zf(m.browHeight, 0.32, 0.04) - 0.15 * zf(m.eyeAspect, 0.31, 0.04)) / 0.54;
  const openZ = (0.5 * zf(m.eyeAspect, 0.31, 0.04) + 0.3 * zf(m.browHeight, 0.32, 0.04) + 0.2 * zf(corner, IMP.corner[0], IMP.corner[1])) / 0.62;
  // cheerfulness: a face that looks friendly even at rest (upturned mouth corners, raised brows, open eyes)
  const cheerZ = (0.50 * zf(corner, IMP.corner[0], IMP.corner[1]) + 0.25 * zf(m.browHeight, 0.32, 0.04) + 0.25 * zf(m.eyeAspect, 0.31, 0.04)) / 0.61;
  const thirdsDev = (Math.abs(m.thirdUpper - 1 / 3) + Math.abs(m.thirdMid - 1 / 3) + Math.abs(m.thirdLower - 1 / 3)) / 3;
  const harmony = Math.max(40, Math.min(99, 0.6 * m.symmetry + 0.4 * (100 - thirdsDev * 600)));
  const warmth = to100(warmZ), assert = to100(assertZ), open = to100(openZ), cheer = to100(cheerZ);
  // charisma: warmth and confidence together, helped by harmony (attention-drawing faces)
  const charisma = Math.max(8, Math.min(95, 0.35 * warmth + 0.35 * assert + 0.30 * harmony));
  return { warmth, assert, open, cheer, harmony, charisma, raw: { corner, fwhr, eyeSize } };
}
// reference means/spreads for the cues (calibration constants)
export const IMP = { eyeSize: [0.212, 0.01], corner: [0.025, 0.015], fwhr: [1.43, 0.06] }; // fitted to this landmark set (test faces + typical spreads)

export function archetype(i) {
  const w = i.warmth, a = i.assert;
  if (w >= 58 && a >= 58) return 'charismatic';
  if (w >= 58) return 'warm';
  if (a >= 58 && w < 50) return 'decisive';
  if (w < 44 && a < 46) return 'mysterious';
  if (i.open >= 62) return 'open';
  return 'balanced';
}

// The pair: dynamics (6 types), duels and a compatibility index (formula shown in the report).
// v3 of 07.12: the old rules gave «captain» to almost every man+woman pair (confidence cues differ by sex, so a
// 15-point gap was the norm) and squeezed every score into 83–88. Now the pair type is the trait that stands out
// most for this pair, and the score is exactly the weighted sum of the four parts shown in the report.
const cl = (a, b, x) => Math.max(a, Math.min(b, x));
export function pairReading(A, B, cmp, opts = {}) {
  const iA = impression(A), iB = impression(B);
  const dA = iA.assert - iB.assert, dW = iA.warmth - iB.warmth, gap = Math.abs(dA);
  // how far each pair type stands out (0 = typical); the strongest wins, nothing standing out -> allies
  const stand = {
    captain: (gap - 28) / 9,
    twocaptains: (Math.min(iA.assert, iB.assert) - 60) / 7,
    sunmoon: (Math.abs(dW) - 22) / 9,
    harbour: (Math.min(iA.warmth, iB.warmth) - 55) / 7,
    mirror: (cmp.overall - 72) / 5,
  };
  let dyn = 'allies', top = 0;
  for (const k of Object.keys(stand)) if (stand[k] > top) { top = stand[k]; dyn = k; }
  const pick = (x, y, eps) => (Math.abs(x - y) < eps ? 'tie' : x > y ? 'a' : 'b');
  // roles fit best when confidence is moderate on average and one leads a little (a gap of about 20)
  const roles = cl(35, 99, 100 - 1.1 * Math.abs((iA.assert + iB.assert) / 2 - 52) - 0.35 * Math.abs(gap - 20));
  const warmthFit = cl(35, 99, (iA.warmth + iB.warmth) / 2 + 34 - 0.35 * Math.abs(dW));
  const harmonyFit = opts.turned ? 80 : cl(35, 99, 100 - 2.2 * Math.abs(iA.harmony - iB.harmony));
  const parts = { roles: Math.round(roles), warmth: Math.round(warmthFit), resemblance: Math.round(cmp.overall), harmony: Math.round(harmonyFit) };
  const compat = cl(50, 98, Math.round(0.3 * parts.roles + 0.25 * parts.warmth + 0.25 * parts.resemblance + 0.2 * parts.harmony));
  const level = compat >= 88 ? 'rare' : compat >= 80 ? 'high' : compat >= 70 ? 'good' : 'opposites';
  const ranked = Object.entries(parts).sort((x, y) => y[1] - x[1]);
  return {
    v: 3, iA, iB, archA: archetype(iA), archB: archetype(iB), dyn, compat, level, parts,
    best: ranked[0][0], worst: ranked[ranked.length - 1][0], spread: ranked[0][1] - ranked[ranked.length - 1][1],
    duels: {
      leader: pick(iA.assert, iB.assert, 4), warmer: pick(iA.warmth, iB.warmth, 4), expressive: pick(iA.open, iB.open, 4),
      cheerful: pick(iA.cheer, iB.cheer, 4), harmonious: opts.turned ? 'na' : pick(iA.harmony, iB.harmony, 1.5), charismatic: pick(iA.charisma, iB.charisma, 3),
    },
  };
}
