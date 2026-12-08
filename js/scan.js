// Scan theatre: draws the real landmarks and measurements of each face, zooming feature by feature.
import { IDX, TESS, bbox, mmf } from './face.js?v=202612082246';
import { t as tr } from './i18n.js';
const MM = ' ' + tr('mm');

const COL = { a: '70,224,255', b: '154,134,255', gold: '255,210,122', white: '233,238,248' };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const lerp = (a, b, t) => a + (b - a) * t;

function gradePhoto(src) {
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const g = c.getContext('2d'); g.drawImage(src, 0, 0);
  try {
    const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const l = 0.299 * r + 0.587 * gg + 0.114 * b;
      let nr = lerp(r, l, 0.55), ng = lerp(gg, l, 0.5), nb = lerp(b, l, 0.4);
      nr = (nr - 128) * 1.08 + 128; ng = (ng - 128) * 1.08 + 128; nb = (nb - 128) * 1.08 + 128;
      d[i] = nr * 0.70; d[i + 1] = ng * 0.76; d[i + 2] = nb * 0.86 + 6;
    }
    g.putImageData(id, 0, 0);
  } catch (e) { /* tainted canvas: keep original */ }
  return c;
}

export class Scanner {
  constructor(canvas, ui) {
    this.cv = canvas; this.ctx = canvas.getContext('2d'); this.ui = ui;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cam = { x: 0, y: 0, s: 1 }; this.cam2 = { x: 0, y: 0, s: 1 };
    this.resize = this.resize.bind(this);
  }
  resize() {
    const r = this.cv.getBoundingClientRect();
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.cv.width = Math.round(this.w * this.dpr); this.cv.height = Math.round(this.h * this.dpr);
  }

  // camera that fits a bbox (image px) into a screen rect
  fit(b, pad, rect, F) {
    const w = b.w * (1 + pad), h = b.h * (1 + pad);
    const s = Math.min(rect.w / w, rect.h / h);
    return F ? this.clampCam(F, { x: b.cx, y: b.cy, s }, rect) : { x: b.cx, y: b.cy, s };
  }
  // never show the photo's edge: at least cover scale, centre kept inside the image
  clampCam(F, cam, rect) {
    const iw = F.canvas.width, ih = F.canvas.height;
    const s = Math.max(cam.s, rect.w / iw, rect.h / ih);
    const hx = rect.w / (2 * s), hy = rect.h / (2 * s);
    return { s, x: Math.min(iw - hx, Math.max(hx, cam.x)), y: Math.min(ih - hy, Math.max(hy, cam.y)) };
  }
  coverCam(F, rect) {
    const s = Math.max(rect.w / F.canvas.width, rect.h / F.canvas.height);
    return { x: F.canvas.width / 2, y: F.canvas.height / 2, s };
  }
  region(F, id) {
    const P = F.raw; const ids = {
      face: IDX.oval, eyes: [...IDX.eyeR, ...IDX.eyeL, ...IDX.browR, ...IDX.browL], brows: [...IDX.browR, ...IDX.browL, 159, 386],
      nose: [168, 6, 197, 195, 5, 4, 1, 2, 98, 327, 129, 358, 64, 294], lips: [...IDX.lipsOut, 2, 152],
      cheeks: [116, 345, 234, 454, 50, 280, 33, 263], ears: [127, 234, 93, 356, 454, 323, 33, 263, 2],
      jaw: [...IDX.jaw, 2], full: null,
    }[id];
    const pads = { face: 0.5, eyes: 0.28, brows: 0.55, nose: 0.75, lips: 0.55, cheeks: 0.25, ears: 0.3, jaw: 0.18 };
    if (!ids) return null;
    return { b: bbox(P, ids), pad: pads[id] };
  }

  // ---------- drawing primitives (image coords -> screen) ----------
  S(p, cam, rect) { return { x: (p.x - cam.x) * cam.s + rect.x + rect.w / 2, y: (p.y - cam.y) * cam.s + rect.y + rect.h / 2 }; }
  setDev() { this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); }

  drawPhoto(F, cam, rect) {
    const g = this.ctx;
    g.save(); g.beginPath(); g.rect(rect.x, rect.y, rect.w, rect.h); g.clip();
    g.setTransform(this.dpr * cam.s, 0, 0, this.dpr * cam.s, this.dpr * (rect.x + rect.w / 2 - cam.x * cam.s), this.dpr * (rect.y + rect.h / 2 - cam.y * cam.s));
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'medium';
    g.drawImage(F.graded, 0, 0);
    g.restore(); this.setDev();
  }
  overlay(rect) {
    const g = this.ctx;
    const vg = g.createRadialGradient(rect.x + rect.w / 2, rect.y + rect.h * 0.45, rect.h * 0.2, rect.x + rect.w / 2, rect.y + rect.h * 0.45, rect.h * 0.85);
    vg.addColorStop(0, 'rgba(4,6,11,0)'); vg.addColorStop(1, 'rgba(4,6,11,0.78)');
    g.fillStyle = vg; g.fillRect(rect.x, rect.y, rect.w, rect.h);
    g.strokeStyle = 'rgba(150,180,255,0.05)'; g.lineWidth = 1; g.beginPath();
    for (let x = rect.x + 14; x < rect.x + rect.w; x += 28) { g.moveTo(x + 0.5, rect.y); g.lineTo(x + 0.5, rect.y + rect.h); }
    for (let y = rect.y + 14; y < rect.y + rect.h; y += 28) { g.moveTo(rect.x, y + 0.5); g.lineTo(rect.x + rect.w, y + 0.5); }
    g.stroke();
  }
  points(F, cam, rect, col, alpha, maxY) {
    const g = this.ctx; const P = F.raw;
    g.fillStyle = `rgba(${col},${alpha})`;
    const r = Math.max(0.7, Math.min(1.6, cam.s * 1.1));
    for (let i = 0; i < 468; i++) {
      if (maxY !== undefined && P[i].y > maxY) continue;
      const q = this.S(P[i], cam, rect); g.fillRect(q.x - r / 2, q.y - r / 2, r, r);
    }
  }
  mesh(F, cam, rect, col, alpha, frac = 1) {
    const g = this.ctx; const P = F.raw; const n = Math.floor(F.edges.length * frac);
    g.strokeStyle = `rgba(${col},${alpha})`; g.lineWidth = 0.6; g.beginPath();
    for (let k = 0; k < n; k++) {
      const [a, b] = F.edges[k]; const p = this.S(P[a], cam, rect), q = this.S(P[b], cam, rect);
      g.moveTo(p.x, p.y); g.lineTo(q.x, q.y);
    }
    g.stroke();
  }
  poly(F, ids, cam, rect, col, alpha, close = false, width = 1.4, glow = true) {
    const g = this.ctx; const P = F.raw;
    g.beginPath(); ids.forEach((i, k) => { const q = this.S(P[i], cam, rect); k ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); });
    if (close) g.closePath();
    if (glow) { g.strokeStyle = `rgba(${col},${alpha * 0.25})`; g.lineWidth = width + 4; g.stroke(); }
    g.strokeStyle = `rgba(${col},${alpha})`; g.lineWidth = width; g.stroke();
  }
  dot(p, col, alpha, r = 3) {
    const g = this.ctx;
    g.fillStyle = `rgba(${col},${alpha * 0.25})`; g.beginPath(); g.arc(p.x, p.y, r * 2.4, 0, 7); g.fill();
    g.fillStyle = `rgba(${col},${alpha})`; g.beginPath(); g.arc(p.x, p.y, r, 0, 7); g.fill();
  }
  label(x, y, text, col, alpha = 1, align = 'center') {
    if (this.quiet) return; // finished stages keep their lines but drop labels (less clutter)
    const g = this.ctx; g.font = '600 10.5px ui-monospace,"SF Mono",Menlo,monospace';
    const w = g.measureText(text).width + 12, h = 18;
    let lx = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
    lx = Math.max(4, Math.min(this.w - w - 4, lx)); const ly = Math.max(4, Math.min(this.h - h - 4, y - h / 2));
    g.globalAlpha = alpha;
    g.fillStyle = 'rgba(4,6,11,0.82)'; g.strokeStyle = `rgba(${col},0.55)`; g.lineWidth = 1;
    g.beginPath(); if (g.roundRect) g.roundRect(lx, ly, w, h, 5); else g.rect(lx, ly, w, h); g.fill(); g.stroke();
    g.fillStyle = `rgba(${col},1)`; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(text, lx + 6, ly + h / 2 + 0.5);
    g.globalAlpha = 1;
  }
  mline(F, a, b, cam, rect, col, t, text, side = 1, alpha = 1) {
    const g = this.ctx; const P = F.raw;
    const p = this.S(P[a], cam, rect), q0 = this.S(P[b], cam, rect);
    const q = { x: lerp(p.x, q0.x, t), y: lerp(p.y, q0.y, t) };
    const dx = q0.x - p.x, dy = q0.y - p.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    g.strokeStyle = `rgba(${col},${alpha})`; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y);
    g.moveTo(p.x - nx * 5, p.y - ny * 5); g.lineTo(p.x + nx * 5, p.y + ny * 5);
    if (t > 0.98) { g.moveTo(q0.x - nx * 5, q0.y - ny * 5); g.lineTo(q0.x + nx * 5, q0.y + ny * 5); }
    g.stroke();
    if (text && t > 0.6) this.label((p.x + q0.x) / 2 + nx * 16 * side, (p.y + q0.y) / 2 + ny * 16 * side, text, col, clamp01((t - 0.6) / 0.3) * alpha);
  }
  arcAt(F, o, a, b, cam, rect, col, t, text, alpha = 1) {
    const g = this.ctx; const P = F.raw;
    const O = this.S(P[o], cam, rect), A = this.S(P[a], cam, rect), B = this.S(P[b], cam, rect);
    const a1 = Math.atan2(A.y - O.y, A.x - O.x), a2 = Math.atan2(B.y - O.y, B.x - O.x);
    let d = a2 - a1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const r = 22;
    g.strokeStyle = `rgba(${col},${alpha * 0.5})`; g.lineWidth = 1; g.beginPath();
    g.moveTo(O.x, O.y); g.lineTo(O.x + Math.cos(a1) * r * 1.8, O.y + Math.sin(a1) * r * 1.8);
    g.moveTo(O.x, O.y); g.lineTo(O.x + Math.cos(a2) * r * 1.8, O.y + Math.sin(a2) * r * 1.8); g.stroke();
    g.strokeStyle = `rgba(${col},${alpha})`; g.lineWidth = 1.6; g.beginPath();
    g.arc(O.x, O.y, r, a1, a1 + d * t, d < 0); g.stroke();
    if (text && t > 0.7) { const am = a1 + d / 2; this.label(O.x + Math.cos(am) * (r + 26), O.y + Math.sin(am) * (r + 14), text, col, alpha); }
  }
  hline(F, idA, cam, rect, col, alpha, text, x0id = 234, x1id = 454) {
    const g = this.ctx; const P = F.raw;
    const y = this.S(P[idA], cam, rect).y, xa = this.S(P[x0id], cam, rect).x - 18, xb = this.S(P[x1id], cam, rect).x + 18;
    g.setLineDash([4, 4]); g.strokeStyle = `rgba(${col},${alpha * 0.8})`; g.lineWidth = 1;
    g.beginPath(); g.moveTo(xa, y); g.lineTo(xb, y); g.stroke(); g.setLineDash([]);
    if (text) this.label(xb + 4, y, text, col, alpha, 'left');
  }

  // ---------- stage drawings ----------
  drawStage(id, F, cam, rect, col, t, alpha) {
    const P = F.raw, m = F.m, g = this.ctx;
    const T = (a, b) => clamp01((t - a) / (b - a));
    switch (id) {
      case 'locate': {
        const fb = bbox(P, IDX.oval); const k = ease(T(0, 0.8));
        const tl = this.S({ x: fb.x0, y: fb.y0 }, cam, rect), br = this.S({ x: fb.x1, y: fb.y1 }, cam, rect);
        const x0 = lerp(rect.x + 10, tl.x - 12, k), y0 = lerp(rect.y + 50, tl.y - 16, k), x1 = lerp(rect.x + rect.w - 10, br.x + 12, k), y1 = lerp(rect.y + rect.h - 10, br.y + 12, k);
        const L = 18; g.strokeStyle = `rgba(${col},${alpha})`; g.lineWidth = 2; g.beginPath();
        g.moveTo(x0, y0 + L); g.lineTo(x0, y0); g.lineTo(x0 + L, y0); g.moveTo(x1 - L, y0); g.lineTo(x1, y0); g.lineTo(x1, y0 + L);
        g.moveTo(x0, y1 - L); g.lineTo(x0, y1); g.lineTo(x0 + L, y1); g.moveTo(x1 - L, y1); g.lineTo(x1, y1); g.lineTo(x1, y1 - L); g.stroke();
        if (t > 0.75) this.label(x0, y0 - 14, tr('l_face') + ' · ' + Math.round(fb.w) + '×' + Math.round(fb.h) + ' PX', col, T(0.75, 0.95) * alpha, 'left');
        break;
      }
      case 'points': {
        const fb = bbox(P, IDX.oval); const sy = lerp(fb.y0 - 10, fb.y1 + 10, ease(T(0, 0.92)));
        this.points(F, cam, rect, col, 0.95 * alpha, sy);
        const yy = this.S({ x: 0, y: sy }, cam, rect).y;
        const gr = g.createLinearGradient(0, yy - 46, 0, yy + 2);
        gr.addColorStop(0, `rgba(${col},0)`); gr.addColorStop(1, `rgba(${col},${0.22 * alpha})`);
        if (t < 0.95) { g.fillStyle = gr; g.fillRect(rect.x, yy - 46, rect.w, 48); g.fillStyle = `rgba(${col},${0.9 * alpha})`; g.fillRect(rect.x, yy, rect.w, 1.2); }
        break;
      }
      case 'mesh': this.mesh(F, cam, rect, col, 0.32 * alpha, ease(T(0, 0.9))); break;
      case 'pose': {
        const o = this.S(P[1], cam, rect), L = 46 * ease(T(0, 0.6));
        const yaw = (F.pose.yaw || 0) * Math.PI / 180, pitch = (F.pose.pitch || 0) * Math.PI / 180, roll = (m.ang || 0) * Math.PI / 180;
        const ax = [
          { v: [Math.cos(yaw) * Math.cos(roll), Math.sin(roll)], c: '255,120,120', n: 'X' },
          { v: [-Math.sin(roll), Math.cos(pitch) * Math.cos(roll)], c: '120,255,170', n: 'Y' },
          { v: [Math.sin(yaw) * 0.8, -Math.sin(pitch) * 0.8 - 0.35], c: '120,170,255', n: 'Z' },
        ];
        ax.forEach(a => { g.strokeStyle = `rgba(${a.c},${alpha})`; g.lineWidth = 2; g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(o.x + a.v[0] * L, o.y - a.v[1] * L * (a.n === 'Y' ? 1 : -1)); g.stroke(); });
        this.dot(o, col, alpha, 3);
        if (t > 0.5) this.label(o.x + 40, o.y + 44, tr('l_yaw') + ' ' + (F.pose.yaw || 0).toFixed(1) + '°  ' + tr('l_roll') + ' ' + (m.ang || 0).toFixed(1) + '°', col, T(0.5, 0.8) * alpha);
        break;
      }
      case 'eyes': {
        this.poly(F, IDX.eyeR, cam, rect, col, alpha, true); this.poly(F, IDX.eyeL, cam, rect, col, alpha, true);
        [[468, 469, 471], [473, 474, 476]].forEach(([c, a, b]) => {
          const C = this.S(P[c], cam, rect), A = this.S(P[a], cam, rect), B = this.S(P[b], cam, rect);
          const r = Math.hypot(A.x - B.x, A.y - B.y) / 2;
          g.strokeStyle = `rgba(${col},${alpha})`; g.lineWidth = 1.2; g.beginPath(); g.arc(C.x, C.y, r * ease(T(0.05, 0.35)), 0, 7); g.stroke();
          this.dot(C, col, alpha, 1.6);
        });
        this.mline(F, 468, 473, cam, rect, '255,255,255', ease(T(0.2, 0.55)), tr('l_ipd') + ' ' + mmf(m.mmIPD) + MM, -1, alpha);
        this.mline(F, 33, 133, cam, rect, col, ease(T(0.4, 0.7)), tr('l_w') + ' ' + mmf(m.mmEyeW), 1, alpha);
        this.mline(F, 159, 145, cam, rect, col, ease(T(0.5, 0.75)), null, 1, alpha);
        if (t > 0.65) { const q = this.S(P[263], cam, rect); this.label(q.x + 10, q.y + 22, tr('l_tilt') + ' ' + (m.canthalTilt >= 0 ? '+' : '') + m.canthalTilt.toFixed(1) + '°', col, T(0.65, 0.85) * alpha, 'left'); }
        break;
      }
      case 'brows': {
        this.poly(F, IDX.browRUp, cam, rect, col, alpha); this.poly(F, IDX.browLUp, cam, rect, col, alpha);
        this.mline(F, 70, 107, cam, rect, col, ease(T(0.1, 0.4)), null, 1, alpha * 0.7);
        this.mline(F, 300, 336, cam, rect, col, ease(T(0.1, 0.4)), null, 1, alpha * 0.7);
        const [pr, pl] = m.peaks;
        this.mline(F, 159, pr, cam, rect, col, ease(T(0.35, 0.65)), tr('l_lift') + ' ' + (m.browHeight * 100).toFixed(0), -1, alpha);
        this.mline(F, 386, pl, cam, rect, col, ease(T(0.35, 0.65)), null, 1, alpha);
        if (t > 0.5) { this.dot(this.S(P[pr], cam, rect), col, alpha, 2.6); this.dot(this.S(P[pl], cam, rect), col, alpha, 2.6); }
        if (t > 0.7) { const q = this.S(P[pl], cam, rect); this.label(q.x, q.y - 22, tr('l_arch') + ' ' + (m.browArch * 100).toFixed(1) + '%', col, T(0.7, 0.9) * alpha); }
        break;
      }
      case 'nose': {
        this.poly(F, IDX.noseBridge, cam, rect, col, alpha); this.poly(F, IDX.noseWing, cam, rect, col, alpha);
        this.mline(F, 168, 2, cam, rect, col, ease(T(0.15, 0.5)), tr('l_l') + ' ' + mmf(m.mmNL) + MM, 1, alpha);
        this.mline(F, 129, 358, cam, rect, '255,255,255', ease(T(0.4, 0.7)), tr('l_w') + ' ' + mmf(m.mmNW) + MM, 1, alpha);
        if (t > 0.72) { const q = this.S(P[1], cam, rect); this.label(q.x, q.y - 30, tr('l_ni') + ' ' + Math.round(m.nasalIndex), col, T(0.72, 0.9) * alpha); }
        break;
      }
      case 'lips': {
        this.poly(F, IDX.lipsOut, cam, rect, col, alpha, true); this.poly(F, IDX.lipsIn, cam, rect, col, alpha * 0.6, true, 1, false);
        this.mline(F, 61, 291, cam, rect, '255,255,255', ease(T(0.15, 0.5)), tr('l_w') + ' ' + mmf(m.mmMW) + MM, 1, alpha);
        this.mline(F, 0, 13, cam, rect, col, ease(T(0.45, 0.65)), null, 1, alpha);
        this.mline(F, 14, 17, cam, rect, col, ease(T(0.5, 0.7)), null, 1, alpha);
        if (t > 0.7) { const q = this.S(P[291], cam, rect); this.label(q.x + 12, q.y - 14, tr('l_upper') + ' ' + m.mmUL.toFixed(1), col, T(0.7, 0.85) * alpha, 'left'); this.label(q.x + 12, q.y + 10, tr('l_lower') + ' ' + m.mmLL.toFixed(1), col, T(0.75, 0.9) * alpha, 'left'); }
        break;
      }
      case 'cheeks': {
        this.mline(F, 234, 454, cam, rect, col, ease(T(0.1, 0.45)), tr('l_facew') + ' ' + m.mmFW.toFixed(0) + MM, 1, alpha * 0.8);
        this.mline(F, 116, 345, cam, rect, '255,255,255', ease(T(0.35, 0.7)), tr('l_cheek') + ' ' + m.mmCkW.toFixed(0) + MM, -1, alpha);
        [116, 345, 123, 352].forEach(i => { if (t > 0.4) this.dot(this.S(P[i], cam, rect), col, alpha, 2.4); });
        this.poly(F, [234, 227, 116, 117, 118], cam, rect, col, alpha * 0.7, false, 1.1); this.poly(F, [454, 447, 345, 346, 347], cam, rect, col, alpha * 0.7, false, 1.1);
        break;
      }
      case 'ears': {
        this.poly(F, IDX.earR, cam, rect, col, alpha, false, 2); this.poly(F, IDX.earL, cam, rect, col, alpha, false, 2);
        [...IDX.earR, ...IDX.earL].forEach(i => this.dot(this.S(P[i], cam, rect), col, alpha * ease(T(0.1, 0.4)), 2.4));
        if (t > 0.25) this.hline(F, 468, cam, rect, '255,255,255', T(0.25, 0.45) * alpha, tr('l_eyeline'));
        if (t > 0.4) this.hline(F, 234, cam, rect, col, T(0.4, 0.6) * alpha, tr('l_earline') + ' ' + m.earLine.toFixed(2));
        if (t > 0.55) this.hline(F, 2, cam, rect, '255,255,255', T(0.55, 0.75) * alpha, tr('l_nosebase'));
        break;
      }
      case 'jaw': {
        const n = Math.max(2, Math.round(IDX.jaw.length * ease(T(0, 0.45))));
        this.poly(F, IDX.jaw.slice(0, n), cam, rect, col, alpha, false, 1.8);
        this.arcAt(F, 172, 234, 152, cam, rect, col, ease(T(0.4, 0.7)), Math.round(m.gonialAngle) + '°', alpha);
        this.arcAt(F, 397, 454, 152, cam, rect, col, ease(T(0.45, 0.75)), null, alpha);
        this.mline(F, 172, 397, cam, rect, '255,255,255', ease(T(0.55, 0.8)), tr('l_jaw') + ' ' + m.mmJW.toFixed(0) + MM, -1, alpha);
        this.mline(F, 17, 152, cam, rect, col, ease(T(0.65, 0.9)), tr('l_chin') + ' ' + mmf(m.mmChinH), 1, alpha);
        break;
      }
      case 'thirds': {
        const ids = [10, 168, 2, 152]; const pct = [m.thirdUpper, m.thirdMid, m.thirdLower];
        ids.forEach((i, k) => { if (t > k * 0.15) this.hline(F, i, cam, rect, col, T(k * 0.15, k * 0.15 + 0.2) * alpha, null); });
        if (t > 0.5) {
          const xR = this.S(P[454], cam, rect).x + 24;
          for (let k = 0; k < 3; k++) {
            const y0 = this.S(P[ids[k]], cam, rect).y, y1 = this.S(P[ids[k + 1]], cam, rect).y;
            g.strokeStyle = `rgba(${col},${alpha})`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(xR, y0 + 2); g.lineTo(xR, y1 - 2); g.stroke();
            this.label(xR + 6, (y0 + y1) / 2, Math.round(pct[k] * 100) + '%', col, T(0.5 + k * 0.1, 0.7 + k * 0.1) * alpha, 'left');
          }
        }
        break;
      }
      case 'symmetry': {
        const top = this.S(P[10], cam, rect), bot = this.S(P[152], cam, rect);
        g.setLineDash([6, 5]); g.strokeStyle = `rgba(255,255,255,${0.85 * alpha})`; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(top.x, top.y - 30); g.lineTo(lerp(top.x, bot.x, 1), lerp(top.y - 30, bot.y + 30, ease(T(0, 0.35)))); g.stroke(); g.setLineDash([]);
        const pairs = [[33, 263], [133, 362], [70, 300], [105, 334], [129, 358], [61, 291], [234, 454], [172, 397], [93, 323], [116, 345]];
        const k = Math.floor(pairs.length * ease(T(0.25, 0.8)));
        for (let i = 0; i < k; i++) {
          const [r, l] = pairs[i]; const A = this.S(P[r], cam, rect), B = this.S(P[l], cam, rect);
          g.strokeStyle = `rgba(${col},${0.45 * alpha})`; g.lineWidth = 1; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
          this.dot(A, col, alpha, 2); this.dot(B, col, alpha, 2);
        }
        if (t > 0.75) this.label(bot.x, bot.y + 26, tr('l_sym') + ' ' + m.symmetry.toFixed(1) + '%', col, T(0.75, 0.92) * alpha);
        break;
      }
    }
  }

  stagesFor(F, who) {
    const m = F.m, pose = F.pose;
    const sg = (v, d = 1) => (v >= 0 ? '+' : '') + v.toFixed(d);
    return [
      { id: 'locate', title: tr('s_locate'), dur: 800, cam: 'face', rows: [] },
      { id: 'points', title: tr('s_points'), dur: 1300, cam: 'face', rows: [[tr('r_landmarks'), '478'], [tr('r_scale'), m.scaleRef === 'avg IPD' ? tr('r_avgipd') : tr('r_iris')]] },
      { id: 'mesh', title: tr('s_mesh'), dur: 700, cam: 'face', rows: [[tr('r_tri'), '852']] },
      { id: 'pose', title: tr('s_pose'), dur: 600, cam: 'face', rows: [[tr('r_roll'), sg(m.ang) + '°'], [tr('r_yaw'), sg(pose.yaw || 0) + '°']] },
      { id: 'eyes', title: tr('s_eyes'), dur: 1100, cam: 'eyes', rows: [[tr('r_ipd'), mmf(m.mmIPD) + MM], [tr('r_tilt'), sg(m.canthalTilt) + '°'], [tr('r_aspect'), m.eyeAspect.toFixed(2)], [tr('r_spacing'), m.eyeSpacing.toFixed(2)]] },
      { id: 'brows', title: tr('s_brows'), dur: 800, cam: 'brows', rows: [[tr('r_lift'), (m.browHeight * 100).toFixed(0)], [tr('r_arch'), (m.browArch * 100).toFixed(1) + '%']] },
      { id: 'nose', title: tr('s_nose'), dur: 900, cam: 'nose', rows: [[tr('r_nw'), mmf(m.mmNW) + MM], [tr('r_nl'), mmf(m.mmNL) + MM], [tr('r_ni'), Math.round(m.nasalIndex)]] },
      { id: 'lips', title: tr('s_lips'), dur: 900, cam: 'lips', rows: [[tr('r_mw'), mmf(m.mmMW) + MM], [tr('r_lipr'), m.lipBalance.toFixed(2)]] },
      { id: 'cheeks', title: tr('s_cheeks'), dur: 800, cam: 'cheeks', rows: [[tr('r_cheek'), m.mmCkW.toFixed(0) + MM], [tr('r_fw'), m.mmFW.toFixed(0) + MM]] },
      { id: 'ears', title: tr('s_ears'), dur: 750, cam: 'ears', rows: [[tr('r_earl'), m.earLine.toFixed(2)], [tr('r_ears'), (m.earSpan * 100).toFixed(1) + '%']] },
      { id: 'jaw', title: tr('s_jaw'), dur: 950, cam: 'jaw', rows: [[tr('r_jawa'), Math.round(m.gonialAngle) + '°'], [tr('r_jaww'), m.mmJW.toFixed(0) + MM], [tr('r_chin'), mmf(m.mmChinH) + MM]] },
      { id: 'thirds', title: tr('s_thirds'), dur: 750, cam: 'face', rows: [[tr('r_thirds'), [m.thirdUpper, m.thirdMid, m.thirdLower].map(v => Math.round(v * 100)).join(' / ')]] },
      { id: 'symmetry', title: tr('s_symmetry'), dur: 950, cam: 'face', rows: [[tr('r_sym'), m.symmetry.toFixed(1) + '%']] },
    ].map(s => ({ ...s, who }));
  }

  // Build the timeline once; render(el) is a pure function of elapsed ms (lets tests draw any moment).
  prepare(A, B, cmp) {
    this.resize();
    [A, B].forEach(F => {
      F.graded = gradePhoto(F.canvas);
      const P = F.raw; F.edges = TESS.slice().sort((e1, e2) => (P[e1[0]].y + P[e1[1]].y) - (P[e2[0]].y + P[e2[1]].y));
    });
    const speedB = 0.5;
    const seq = []; let t0 = 0;
    for (const s of this.stagesFor(A, 'a')) { seq.push({ ...s, start: t0 }); t0 += s.dur; }
    seq.push({ id: 'swap', title: tr('s_swap'), dur: 400, who: 'b', cam: 'face', rows: [], start: t0 }); t0 += 400;
    for (const s of this.stagesFor(B, 'b')) { const d = Math.round(s.dur * speedB); seq.push({ ...s, dur: d, start: t0 }); t0 += d; }
    const cmpRows = ['im_warmth', 'im_assert', 'im_open', 'im_harmony', 'p_resem', 'p_roles', 'compat', 'pairType'].map(k => [tr(k), tr('r_done')]);
    seq.push({ id: 'compare', title: tr('s_compare'), dur: 2800, who: 'ab', cam: 'split', rows: cmpRows, start: t0 }); t0 += 2800;
    seq.push({ id: 'final', title: tr('s_final'), dur: 600, who: 'ab', cam: 'split', rows: [], start: t0 }); t0 += 600;
    // camera targets: each stage eases from the previous stage's target
    const full = { x: 0, y: 0, w: this.w, h: this.h };
    const camFor = (F, s) => {
      const r = this.region(F, s.cam); if (!r) return this.coverCam(F, full);
      const c = this.fit(r.b, r.pad, { w: full.w, h: full.h - 60 }); c.y -= 18 / c.s; return this.clampCam(F, c, full);
    };
    let prev = null;
    for (const s of seq) {
      if (s.who === 'ab') continue;
      const F = s.who === 'b' ? B : A;
      if (s.id === 'swap') { s.camFrom = s.camTo = this.coverCam(B, full); prev = s.camTo; continue; }
      s.camTo = camFor(F, s);
      s.camFrom = (s.id === 'locate') ? this.coverCam(F, full) : (prev || s.camTo);
      prev = s.camTo;
    }
    seq.forEach((s, i) => { s.index = i; s.nOf = seq.filter(x => x.who === s.who && x.id !== 'swap'); });
    this.A = A; this.B = B; this.cmp = cmp; this.seq = seq; this.total = t0;
    return t0;
  }

  stageAt(el) { let i = this.seq.findIndex(s => el >= s.start && el < s.start + s.dur); return i < 0 ? this.seq.length - 1 : i; }

  render(el) {
    const { A, B, cmp, seq } = this; const s = seq[this.stageAt(el)];
    const lt = clamp01((el - s.start) / s.dur);
    const g = this.ctx; this.setDev(); g.clearRect(0, 0, this.w, this.h);
    g.fillStyle = '#04060b'; g.fillRect(0, 0, this.w, this.h);
    if (s.who === 'ab') { this.drawCompare(A, B, cmp, s, lt); return s; }
    const F = s.who === 'b' ? B : A; const col = COL[s.who];
    const k = ease(clamp01(lt / 0.5));
    this.cam = { x: lerp(s.camFrom.x, s.camTo.x, k), y: lerp(s.camFrom.y, s.camTo.y, k), s: lerp(s.camFrom.s, s.camTo.s, k) };
    const rect = { x: 0, y: 0, w: this.w, h: this.h };
    this.drawPhoto(F, this.cam, rect); this.overlay(rect);
    const D = new Set(seq.filter(x => x.who === s.who && x.start < s.start).map(x => x.id));
    if (D.has('mesh')) this.mesh(F, this.cam, rect, col, 0.14, 1);
    if (D.has('points')) this.points(F, this.cam, rect, col, 0.6);
    this.quiet = true;
    for (const id of ['eyes', 'brows', 'nose', 'lips', 'cheeks', 'ears', 'jaw']) if (D.has(id) && id !== s.id) this.drawStage(id, F, this.cam, rect, col, 1, 0.2);
    this.quiet = false;
    if (s.id !== 'swap') this.drawStage(s.id, F, this.cam, rect, col, lt, 1);
    return s;
  }

  play(A, B, cmp) {
    const total = this.prepare(A, B, cmp);
    window.addEventListener('resize', this.resize);
    return new Promise((resolve) => {
      let cur = -1, rowsShown = 0; const start = performance.now();
      const frame = (now) => {
        const el = Math.min(now - start, total);
        const i = this.stageAt(el); const s = this.seq[i];
        if (i !== cur) {
          cur = i; rowsShown = 0;
          this.ui.stage(s, s.nOf.indexOf(s), s.nOf.length);
        }
        const lt = clamp01((el - s.start) / s.dur);
        const rows = s.rows || [];
        const want = Math.min(rows.length, Math.floor(lt * (rows.length + 1) * 1.15));
        while (rowsShown < want) { this.ui.row(rows[rowsShown], s.who); rowsShown++; }
        this.ui.progress(el / total);
        this.render(el);
        if (el < total) requestAnimationFrame(frame);
        else { window.removeEventListener('resize', this.resize); resolve(); }
      };
      requestAnimationFrame(frame);
    });
  }

  drawCompare(A, B, cmp, s, lt) {
    const g = this.ctx; const gap = 10, side = 12;
    const top = 54, bottomPad = 18;
    // two portrait cards, centred: tall enough for the whole face, not so tall that cover-scale crops it
    const cw = (this.w - gap - side * 2) / 2, chMax = this.h - top - bottomPad - 30;
    const ch = Math.min(chMax, cw * 1.42), cy0 = top + 34 + Math.max(0, (chMax - ch) / 2);
    const rA = { x: side, y: cy0, w: cw, h: ch };
    const rB = { x: side + cw + gap, y: cy0, w: cw, h: ch };
    const camA = this.fit(bbox(A.raw, IDX.oval), 0.28, rA, A), camB = this.fit(bbox(B.raw, IDX.oval), 0.28, rB, B);
    this.overlay({ x: 0, y: 0, w: this.w, h: this.h });
    this.drawPhoto(A, camA, rA); this.drawPhoto(B, camB, rB);
    [[rA, COL.a], [rB, COL.b]].forEach(([r, c]) => { g.strokeStyle = `rgba(${c},0.55)`; g.lineWidth = 1.2; g.beginPath(); if (g.roundRect) g.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 14); else g.rect(r.x, r.y, r.w, r.h); g.stroke(); });
    const intro = ease(clamp01(lt / 0.25));
    this.mesh(A, camA, rA, COL.a, 0.2 * intro, 1); this.mesh(B, camB, rB, COL.b, 0.2 * intro, 1);
    const feats = [['eyes', 468, 473], ['brows', 105, 334], ['nose', 1, 1], ['lips', 13, 14], ['cheeks', 116, 345], ['ears', 234, 454], ['jaw', 172, 397], ['chin', 152, 152]];
    const mid = (F, a, b, cam, rect) => { const p = this.S(F.raw[a], cam, rect), q = this.S(F.raw[b], cam, rect); return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; };
    const n = s.id === 'final' ? feats.length : Math.floor(feats.length * clamp01((lt - 0.15) / 0.75) + 0.0001);
    for (let i = 0; i < Math.min(n + 1, feats.length); i++) {
      const [, a, b] = feats[i];
      const pa = mid(A, a, b, camA, rA), pb = mid(B, a, b, camB, rB);
      const prog = i < n ? 1 : clamp01(((lt - 0.15) / 0.75) * feats.length - i);
      const gr = g.createLinearGradient(pa.x, 0, pb.x, 0); gr.addColorStop(0, `rgba(${COL.a},0.9)`); gr.addColorStop(1, `rgba(${COL.b},0.9)`);
      g.strokeStyle = gr; g.lineWidth = 1.2; g.beginPath();
      const cx = (pa.x + pb.x) / 2, cy = Math.min(pa.y, pb.y) - 18;
      // draw partial quadratic by sampling
      const steps = 24; for (let k = 0; k <= steps * prog; k++) { const t = k / steps; const x = (1 - t) * (1 - t) * pa.x + 2 * (1 - t) * t * cx + t * t * pb.x; const y = (1 - t) * (1 - t) * pa.y + 2 * (1 - t) * t * cy + t * t * pb.y; k ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke(); this.dot(pa, COL.a, 1, 2.4); if (prog > 0.98) this.dot(pb, COL.b, 1, 2.4);
    }
    // centre counter: how many features have been cross-matched (no fake numbers)
    const cxm = this.w / 2, cym = Math.max(top + 22, rA.y - 30);
    const nDone = s.id === 'final' ? 12 : Math.min(12, Math.round(12 * clamp01((lt - 0.1) / 0.85)));
    const txt = s.id === 'final' ? tr('l_done') : tr('l_matched', { n: nDone });
    g.font = '700 13px ui-monospace,"SF Mono",Menlo,monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = g.measureText(txt).width + 28;
    g.fillStyle = 'rgba(4,6,11,0.85)'; g.beginPath(); if (g.roundRect) g.roundRect(cxm - tw / 2, cym - 17, tw, 34, 11); else g.rect(cxm - tw / 2, cym - 17, tw, 34); g.fill();
    g.strokeStyle = `rgba(${COL.gold},0.6)`; g.lineWidth = 1; g.stroke();
    g.fillStyle = `rgba(${COL.gold},1)`; g.fillText(txt, cxm, cym + 1);
    if (s.id === 'final') { g.fillStyle = `rgba(255,255,255,${0.25 * (1 - lt)})`; g.fillRect(0, 0, this.w, this.h); }
  }
}
