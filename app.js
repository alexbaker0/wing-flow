// Wing Flow Lab: UI, flow animation and charts. Physics lives in aero.js.
(function () {
  "use strict";
  const A = window.Aero, DEG = Math.PI / 180;
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const smooth = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

  // ---------------- state ----------------
  const S = {
    alpha: 6, m: 0.04, p: 0.4, t: 0.12,
    V: 50, h: 0, area: 16, c: 1.5, finite: true,
    mode: "particles", forces: true, surf: true, field: false, camber: true,
    speed: 1, dens: 1, paused: false, chart: "cl",
  };
  const PANELS = 55; // per side -> 110 panels

  // read state from the URL hash
  (function readHash() {
    const q = new URLSearchParams(location.hash.slice(1));
    const num = (k, f) => { if (q.has(k) && isFinite(+q.get(k))) S[k] = f(+q.get(k)); };
    num("alpha", x => clamp(x, -20, 30)); num("m", x => clamp(x, -0.09, 0.09)); num("p", x => clamp(x, 0.1, 0.9));
    num("t", x => clamp(x, 0.01, 0.3)); num("V", x => clamp(x, 5, 120)); num("h", x => clamp(x, 0, 12000));
    num("area", x => clamp(x, 1, 120)); num("c", x => clamp(x, 0.2, 6));
    if (q.has("finite")) S.finite = q.get("finite") !== "0";
  })();
  let hashTimer = 0;
  function writeHash() {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(() => {
      const q = new URLSearchParams({
        alpha: S.alpha.toFixed(1), m: S.m.toFixed(3), p: S.p.toFixed(2), t: S.t.toFixed(3),
        V: S.V, h: S.h, area: S.area, c: S.c, finite: S.finite ? 1 : 0,
      });
      history.replaceState(null, "", "#" + q.toString());
    }, 300);
  }

  // ---------------- theme ----------------
  let C = {};
  const DARK_RAMP = [[0, "#3b4cc0"], [0.55, "#2f8fd8"], [0.85, "#2cc3b0"], [1.05, "#7ad151"], [1.3, "#f4c13a"], [1.55, "#f47a2a"], [1.9, "#e33b3b"]];
  const LIGHT_RAMP = [[0, "#2b3a99"], [0.55, "#1672b8"], [0.85, "#0f8f84"], [1.05, "#3f8f1f"], [1.3, "#c08a06"], [1.55, "#d9591b"], [1.9, "#c42727"]];
  const NBIN = 20, VMAX = 2;
  let binColors = [];
  function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function rampAt(ramp, x) {
    if (x <= ramp[0][0]) return hexRgb(ramp[0][1]);
    for (let i = 1; i < ramp.length; i++) {
      if (x <= ramp[i][0]) {
        const t = (x - ramp[i - 1][0]) / (ramp[i][0] - ramp[i - 1][0]);
        const a = hexRgb(ramp[i - 1][1]), b = hexRgb(ramp[i][1]);
        return a.map((v, k) => Math.round(v + (b[k] - v) * t));
      }
    }
    return hexRgb(ramp[ramp.length - 1][1]);
  }
  function readTheme() {
    const cs = getComputedStyle(document.documentElement);
    for (const k of ["bg", "card", "edge", "ink", "ink-dim", "ink-faint", "lift", "drag", "moment", "res", "hot", "tunnel", "wing", "wing-edge", "track"])
      C[k] = cs.getPropertyValue("--" + k).trim();
    C.dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const ramp = C.dark ? DARK_RAMP : LIGHT_RAMP;
    binColors = [];
    for (let i = 0; i < NBIN; i++) binColors.push(rampAt(ramp, (i + 0.5) / NBIN * VMAX));
    C.ramp = ramp;
  }
  readTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { readTheme(); fieldDirty = true; drawShapeThumb(); drawChart(); });

  // ---------------- physics state ----------------
  let geom, sol, model, curves = null, grid = null;
  let W = {}; // current results
  let fieldDirty = true, linesDirty = true;

  function atmosphere(h) {
    const T = 288.15 - 0.0065 * Math.min(h, 11000);
    let p = 101325 * Math.pow(T / 288.15, 5.2559);
    if (h > 11000) p *= Math.exp(-9.80665 * (h - 11000) / (287.05 * T));
    const rho = p / (287.05 * T);
    const mu = 1.458e-6 * Math.pow(T, 1.5) / (T + 110.4);
    const a = Math.sqrt(1.4 * 287.05 * T);
    return { T, p, rho, mu, a };
  }

  // grid built in a worker (falls back to the main thread)
  let worker = null, gridSeq = 0, gridWant = 0, gridBusy = false;
  try {
    worker = new Worker("worker.js");
    worker.onmessage = (e) => {
      gridBusy = false;
      if (e.data.id === gridWant) { grid = e.data.G; fieldDirty = linesDirty = true; }
      else requestGrid(true);
    };
    worker.onerror = () => { worker = null; requestGrid(true); };
  } catch (err) { worker = null; }
  const GNX = 150, GNY = 130;
  let syncTimer = 0;
  function requestGrid(resend) {
    if (!resend) gridWant = ++gridSeq;
    if (worker) {
      if (gridBusy) return; // the reply handler will resend the latest
      gridBusy = true;
      worker.postMessage({ id: gridWant, m: S.m, p: S.p, t: S.t, n: PANELS, nx: GNX, ny: GNY });
    } else {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => { grid = A.buildGrid(sol, GNX, GNY); fieldDirty = linesDirty = true; }, grid ? 120 : 0);
    }
  }

  function rebuildShape() {
    geom = A.naca4(S.m, S.p, S.t, PANELS);
    sol = A.solve(geom);
    requestGrid();
    rebuildModel();
    drawShapeThumb();
  }
  function rebuildModel() {
    const at = atmosphere(S.h);
    const Re = at.rho * S.V * S.c / at.mu;
    model = A.makeModel(sol, { Re, AR: S.finite ? S.area / (S.c * S.c) : 0 });
    curves = null;
    update();
  }

  // results at the current angle
  function update() {
    const a = S.alpha * DEG;
    const at = atmosphere(S.h);
    const w = model.wing(a);
    const inv = A.inviscid(sol, a);
    const q = 0.5 * at.rho * S.V * S.V;
    const AR = S.area / (S.c * S.c);
    W = {
      a, w, inv, at, q, AR, span: S.area / S.c,
      Re: at.rho * S.V * S.c / at.mu, Mach: S.V / at.a,
      L: q * S.area * w.CL, D: q * S.area * w.CD, M: q * S.area * S.c * w.CM,
      clInv: model.ClInv(a),
    };
    // separated-flow picture
    const sepP = clamp(1.25 * w.sigP, 0, 1), sepN = clamp(1.25 * w.sigN, 0, 1);
    W.sepSide = sepP >= sepN ? 1 : -1;
    W.sep = Math.max(sepP, sepN);
    W.xs = 1 - 0.92 * Math.pow(W.sep, 0.6);
    fieldDirty = linesDirty = true;
    renderNumbers();
    drawChart();
    writeHash();
  }

  // ---------------- frames ----------------
  // body frame: LE (0,0), TE (1,0). world: pivot (quarter chord) at origin, freestream along +x.
  let ca = 1, sa = 0;
  function setFrame() { ca = Math.cos(S.alpha * DEG); sa = Math.sin(S.alpha * DEG); }
  function toWorld(bx, by) { const x = bx - 0.25, y = by; return [x * ca + y * sa, -x * sa + y * ca]; }
  function toBody(wx, wy) { return [wx * ca - wy * sa + 0.25, wx * sa + wy * ca]; }

  function surfY(side, x) {
    const s = side > 0 ? geom.upper : geom.lower;
    const xs = s.x, ys = s.y;
    if (x <= xs[0]) return ys[0];
    let lo = 0, hi = xs.length - 1;
    if (x >= xs[hi]) return ys[hi];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] > x) hi = mid; else lo = mid; }
    const t = (x - xs[lo]) / (xs[hi] - xs[lo]);
    return ys[lo] + t * (ys[hi] - ys[lo]);
  }

  // weight (0..1) of the separated, turbulent region at a world point
  let sepS = [0, 0], sepT = [0, 0];
  function prepSep() {
    sepS = toWorld(W.xs, surfY(W.sepSide, W.xs));
    sepT = toWorld(1, 0);
  }
  function sepWeight(wx, wy, bx, by) {
    const amt = W.sep;
    if (amt < 0.03 || wx < sepS[0] - 0.05) return 0;
    const side = W.sepSide;
    const spread = 0.08 + 0.22 * amt;
    const yU = sepS[1] + side * spread * (wx - sepS[0]);
    const d1 = side * (yU - wy);
    if (d1 < 0) return 0;
    let d2;
    if (bx <= 1 && bx >= 0) d2 = side * (by - surfY(side, bx));
    else { const yL = sepT[1] - side * 0.07 * (wx - sepT[0]); d2 = side * (wy - yL); }
    if (d2 < -0.01) return 0;
    return smooth(d1 / 0.08) * smooth((d2 + 0.01) / 0.05) * smooth((wx - sepS[0] + 0.05) / 0.2) *
      Math.exp(-Math.max(0, wx - sepT[0]) / 2.5) * Math.sqrt(amt);
  }
  const MODES = [
    { kx: 7, ky: 9, a: 0.034, p: 0.3, q: 1.1, c: 0.35 },
    { kx: 13, ky: 7, a: 0.018, p: 2.1, q: 0.4, c: 0.45 },
    { kx: 21, ky: 17, a: 0.009, p: 4.0, q: 2.7, c: 0.4 },
    { kx: 4, ky: 13, a: 0.02, p: 5.2, q: 3.3, c: 0.3 },
  ];
  function turb(x, y, t, out) {
    let u = 0, v = 0;
    for (const m of MODES) {
      const X = m.kx * (x - m.c * t) + m.p, Y = m.ky * y + m.q;
      u += m.a * m.ky * Math.sin(X) * Math.cos(Y);
      v -= m.a * m.kx * Math.cos(X) * Math.sin(Y);
    }
    out[0] = u; out[1] = v;
  }

  // world-frame velocity. out = [u, v, inside(0/1)]
  const tmp = [0, 0, 0], tb = [0, 0];
  let simTime = 0;
  function vel(wx, wy, out, noTurb, exactNear) {
    const bx = wx * ca - wy * sa + 0.25, by = wx * sa + wy * ca;
    let ub, vb;
    out[2] = 0;
    const s = grid && A.sampleGrid(grid, bx, by, ca, sa, tmp);
    if (s) {
      ub = s[0]; vb = s[1];
      if (s[2] && exactNear !== false) {
        if (A.pointInPoly(sol.X, sol.Y, bx, by)) { out[0] = out[1] = 0; out[2] = 1; return out; }
        const e = A.velocityAt(sol, bx, by, S.alpha * DEG);
        ub = e[0]; vb = e[1];
      }
      out[0] = ub * ca + vb * sa; out[1] = -ub * sa + vb * ca;
    } else {
      // far field: freestream plus a point vortex carrying the circulation
      const r2 = wx * wx + wy * wy + 1e-6, g = W.clInv / 2 / (2 * Math.PI * r2);
      out[0] = 1 + g * wy; out[1] = -g * wx;
    }
    if (!noTurb && W.sep > 0.03) {
      const w = sepWeight(wx, wy, bx, by);
      if (w > 0) {
        turb(wx, wy, simTime, tb);
        const k = 1 - 0.85 * w;
        out[0] = out[0] * k + w * (0.28 + tb[0]);
        out[1] = out[1] * k + w * tb[1];
      }
    }
    return out;
  }

  // ---------------- canvas / view ----------------
  const cv = $("flow"), ctx = cv.getContext("2d");
  let dpr = 1, CW = 0, CH = 0, view = { cx: 0.55, cy: 0, scale: 200 };
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = cv.getBoundingClientRect();
    CW = Math.max(200, r.width); CH = Math.max(200, r.height);
    cv.width = Math.round(CW * dpr); cv.height = Math.round(CH * dpr);
    const narrow = CW < 600;
    const span = narrow ? 2.1 : 3.1;
    view.scale = Math.min(CW / span, CH / (narrow ? 1.6 : 1.7));
    view.cx = narrow ? 0.3 : 0.5; view.cy = 0;
    fieldDirty = linesDirty = true;
    initParticles();
    drawChart();
  }
  const sx = (wx) => CW / 2 + (wx - view.cx) * view.scale;
  const sy = (wy) => CH / 2 - (wy - view.cy) * view.scale;
  const wxOf = (px) => (px - CW / 2) / view.scale + view.cx;
  const wyOf = (py) => -(py - CH / 2) / view.scale + view.cy;
  function bounds() { return { x0: wxOf(0), x1: wxOf(CW), y0: wyOf(CH), y1: wyOf(0) }; }

  // ---------------- particles ----------------
  const K = 10; // trail length in frames
  let NP = 0, px, py, age, life, hx, hy, head = 0;
  function initParticles() {
    NP = Math.round(clamp(CW * CH / 230 * S.dens, 300, 5000));
    px = new Float32Array(NP); py = new Float32Array(NP); age = new Float32Array(NP); life = new Float32Array(NP);
    hx = new Float32Array(NP * K); hy = new Float32Array(NP * K);
    for (let i = 0; i < NP; i++) spawn(i, true);
  }
  function spawn(i, anyAge) {
    const b = bounds();
    let x, y, tries = 0;
    do {
      x = b.x0 - 0.05 + Math.random() * (b.x1 - b.x0 + 0.1);
      y = b.y0 + Math.random() * (b.y1 - b.y0);
      const [bx, by] = toBody(x, y);
      if (!(bx > -0.02 && bx < 1.02 && Math.abs(by) < 0.35 && A.pointInPoly(sol.X, sol.Y, bx, by))) break;
    } while (++tries < 10);
    px[i] = x; py[i] = y;
    life[i] = 2.5 + Math.random() * 4;
    age[i] = anyAge ? Math.random() * life[i] : 0;
    for (let k = 0; k < K; k++) { hx[i * K + k] = x; hy[i * K + k] = y; }
  }
  const v1 = [0, 0, 0], v2 = [0, 0, 0];
  function stepParticles(dt) {
    if (!grid) return;
    const b = bounds(), m = 0.08;
    head = (head + 1) % K;
    for (let i = 0; i < NP; i++) {
      let x = px[i], y = py[i];
      vel(x, y, v1);
      if (v1[2]) { spawn(i); continue; }
      vel(x + v1[0] * dt * 0.5, y + v1[1] * dt * 0.5, v2);
      x += v2[0] * dt; y += v2[1] * dt;
      age[i] += dt;
      if (v2[2] || age[i] > life[i] || x > b.x1 + m || x < b.x0 - m - 0.1 || y < b.y0 - m || y > b.y1 + m) { spawn(i); continue; }
      px[i] = x; py[i] = y;
      hx[i * K + head] = x; hy[i * K + head] = y;
    }
  }
  const sp = [0, 0, 0];
  function drawParticles() {
    const paths = [];
    for (let i = 0; i < NBIN * 3; i++) paths.push(null);
    for (let i = 0; i < NP; i++) {
      const fade = Math.min(1, age[i] / 0.4, (life[i] - age[i]) / 0.6);
      if (fade <= 0.05) continue;
      // speed from the last trail step
      const k0 = i * K + head, k1 = i * K + (head + K - 1) % K;
      const dx = hx[k0] - hx[k1], dy = hy[k0] - hy[k1];
      const spd = Math.sqrt(dx * dx + dy * dy) / lastDt;
      const bin = Math.min(NBIN - 1, Math.max(0, (spd / VMAX * NBIN) | 0));
      const al = fade > 0.66 ? 2 : fade > 0.33 ? 1 : 0;
      const idx = bin * 3 + al;
      let p = paths[idx]; if (!p) p = paths[idx] = new Path2D();
      let k = (head + 1) % K;
      p.moveTo(sx(hx[i * K + k]), sy(hy[i * K + k]));
      for (let j = 1; j < K; j++) { k = (k + 1) % K; p.lineTo(sx(hx[i * K + k]), sy(hy[i * K + k])); }
    }
    ctx.lineWidth = 1.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (let i = 0; i < paths.length; i++) {
      if (!paths[i]) continue;
      const c = binColors[(i / 3) | 0], al = [0.3, 0.6, 0.95][i % 3];
      ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${al})`;
      ctx.stroke(paths[i]);
    }
  }
  let lastDt = 1 / 60;

  // ---------------- streamlines ----------------
  let lines = [], linesAge = 0;
  function buildLines() {
    if (!grid) return;
    const b = bounds();
    const n = Math.round(clamp((b.y1 - b.y0) / 0.07, 14, 40));
    lines = [];
    const h = 0.012;
    for (let s = 0; s < n; s++) {
      let x = b.x0 - 0.02, y = b.y0 + (s + 0.5) / n * (b.y1 - b.y0);
      const pts = [x, y, 0, 1]; // x, y, time, speed
      let tau = 0;
      for (let k = 0; k < 1600; k++) {
        vel(x, y, v1);
        const s1 = Math.hypot(v1[0], v1[1]);
        if (v1[2] || s1 < 0.015) break;
        const mx = x + v1[0] / s1 * h * 0.5, my = y + v1[1] / s1 * h * 0.5;
        vel(mx, my, v2);
        const s2 = Math.hypot(v2[0], v2[1]);
        if (v2[2] || s2 < 0.015) break;
        x += v2[0] / s2 * h; y += v2[1] / s2 * h;
        tau += h / s2;
        pts.push(x, y, tau, s2);
        if (x > b.x1 + 0.05 || y < b.y0 - 0.3 || y > b.y1 + 0.3 || tau > 40) break;
      }
      lines.push(pts);
    }
  }
  function drawLines() {
    const period = 0.32;
    ctx.lineCap = "round";
    for (const pts of lines) {
      // faint line, coloured by speed
      ctx.lineWidth = 1.1;
      for (let i = 0; i + 4 < pts.length; i += 4) {
        const bin = Math.min(NBIN - 1, (pts[i + 7] / VMAX * NBIN) | 0), c = binColors[bin];
        ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.35)`;
        ctx.beginPath(); ctx.moveTo(sx(pts[i]), sy(pts[i + 1])); ctx.lineTo(sx(pts[i + 4]), sy(pts[i + 5])); ctx.stroke();
      }
      // moving puffs of smoke: equal time apart, so they stretch where the air is fast
      ctx.lineWidth = 2.6;
      for (let i = 0; i + 4 < pts.length; i += 4) {
        const ph = ((pts[i + 2] - simTime) / period) % 1;
        const f = ph < 0 ? ph + 1 : ph;
        if (f > 0.4) continue;
        const bin = Math.min(NBIN - 1, (pts[i + 7] / VMAX * NBIN) | 0), c = binColors[bin];
        ctx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
        ctx.beginPath(); ctx.moveTo(sx(pts[i]), sy(pts[i + 1])); ctx.lineTo(sx(pts[i + 4]), sy(pts[i + 5])); ctx.stroke();
      }
    }
  }

  // ---------------- pressure field ----------------
  const fcv = document.createElement("canvas"), fctx = fcv.getContext("2d");
  function buildField() {
    const fw = Math.max(40, Math.round(CW / 5)), fh = Math.max(30, Math.round(CH / 5));
    fcv.width = fw; fcv.height = fh;
    const img = fctx.createImageData(fw, fh), d = img.data;
    const o = [0, 0, 0];
    const pos = hexRgb(C.dark ? "#ef4444" : "#dc2626"), neg = hexRgb(C.dark ? "#3b82f6" : "#2563eb");
    for (let j = 0; j < fh; j++) {
      const wy = wyOf((j + 0.5) / fh * CH);
      for (let i = 0; i < fw; i++) {
        const wx = wxOf((i + 0.5) / fw * CW);
        vel(wx, wy, o, true, false);
        const k = (j * fw + i) * 4;
        const [bx, by] = toBody(wx, wy);
        if (bx > -0.01 && bx < 1.01 && Math.abs(by) < 0.35 && A.pointInPoly(sol.X, sol.Y, bx, by)) { d[k + 3] = 0; continue; }
        let cp = 1 - (o[0] * o[0] + o[1] * o[1]);
        const w = W.sep > 0.03 ? sepWeight(wx, wy, bx, by) : 0;
        cp = cp * (1 - w) + w * (-0.3 * W.sep);
        const col = cp >= 0 ? pos : neg;
        const a = Math.min(1, Math.abs(cp) / (cp >= 0 ? 1 : 1.6));
        d[k] = col[0]; d[k + 1] = col[1]; d[k + 2] = col[2]; d[k + 3] = Math.round(Math.pow(a, 0.8) * 150);
      }
    }
    fctx.putImageData(img, 0, 0);
  }

  // ---------------- drawing helpers ----------------
  function arrow(x0, y0, x1, y1, color, width, head) {
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
    if (L < 0.5) return;
    head = Math.min(head || 10, L * 0.6);
    const ux = dx / L, uy = dy / L;
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 - ux * head * 0.7, y1 - uy * head * 0.7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - ux * head - uy * head * 0.45, y1 - uy * head + ux * head * 0.45);
    ctx.lineTo(x1 - ux * head + uy * head * 0.45, y1 - uy * head - ux * head * 0.45);
    ctx.closePath(); ctx.fill();
  }
  function label(text, x, y, color, align, size) {
    ctx.font = `600 ${size || 14}px Inter, system-ui, sans-serif`;
    ctx.textAlign = align || "left"; ctx.textBaseline = "middle";
    ctx.lineWidth = 3.5; ctx.strokeStyle = C.tunnel; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }
  function italicLabel(main, sub, x, y, color) {
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    ctx.font = `italic 700 16px "Times New Roman", serif`;
    const w = ctx.measureText(main).width;
    ctx.lineWidth = 3.5; ctx.strokeStyle = C.tunnel;
    ctx.strokeText(main, x, y); ctx.fillStyle = color; ctx.fillText(main, x, y);
    if (sub) {
      ctx.font = `italic 600 11px "Times New Roman", serif`;
      ctx.strokeText(sub, x + w + 1, y + 5); ctx.fillText(sub, x + w + 1, y + 5);
    }
  }

  function wingPath() {
    const p = new Path2D();
    for (let i = 0; i < sol.X.length; i++) {
      const [wx, wy] = toWorld(sol.X[i], sol.Y[i]);
      if (i === 0) p.moveTo(sx(wx), sy(wy)); else p.lineTo(sx(wx), sy(wy));
    }
    p.closePath();
    return p;
  }

  function handlePos() {
    const cx = S.p, cy = A.camberAt(S.m, S.p, S.p);
    const tx = 0.3, ty = surfY(1, tx);
    return {
      camber: toWorld(cx, cy),
      thick: toWorld(tx, ty),
      tail: toWorld(1, 0),
    };
  }

  // ---------------- main draw ----------------
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.tunnel; ctx.fillRect(0, 0, CW, CH);
    setFrame(); prepSep();

    if (S.field) {
      if (fieldDirty && grid) { buildField(); fieldDirty = false; }
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(fcv, 0, 0, CW, CH);
    }
    if (S.mode === "particles") drawParticles();
    else if (S.mode === "lines") {
      if ((linesDirty || (W.sep > 0.03 && ++linesAge % 5 === 0)) && grid) { buildLines(); linesDirty = false; }
      drawLines();
    }

    // reference line (freestream direction) and chord line
    const le = toWorld(0, 0), te = toWorld(1, 0);
    if (S.camber) {
      ctx.setLineDash([6, 5]); ctx.lineWidth = 1.2; ctx.strokeStyle = C["ink-faint"];
      ctx.beginPath(); ctx.moveTo(sx(le[0] - 0.75), sy(le[1])); ctx.lineTo(sx(le[0]), sy(le[1])); ctx.stroke();
      const ext = toWorld(-0.7, 0);
      ctx.beginPath(); ctx.moveTo(sx(ext[0]), sy(ext[1])); ctx.lineTo(sx(te[0] + 0.0), sy(te[1])); ctx.stroke();
      ctx.setLineDash([]);
      // alpha arc at the leading edge
      const r = 0.55, a0 = 0, a1 = S.alpha * DEG; // world angles measured from -x direction
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let k = 0; k <= 24; k++) {
        const a = a0 + (a1 - a0) * k / 24;
        const X = le[0] - r * Math.cos(a), Y = le[1] + r * Math.sin(a);
        if (k === 0) ctx.moveTo(sx(X), sy(Y)); else ctx.lineTo(sx(X), sy(Y));
      }
      ctx.stroke();
      const am = a1 / 2, lx = le[0] - (r + 0.12) * Math.cos(am), ly = le[1] + (r + 0.12) * Math.sin(am);
      label(`α = ${S.alpha.toFixed(1)}°`, sx(lx), sy(ly) + (S.alpha >= 0 ? -6 : 6), C.ink, "center", 13);
    }

    // the wing
    const wp = wingPath();
    const g = ctx.createLinearGradient(sx(le[0]), sy(le[1]) - 30, sx(le[0]), sy(le[1]) + 30);
    g.addColorStop(0, C.dark ? "#60a5fa" : "#3b82f6"); g.addColorStop(1, C.dark ? "#1d4ed8" : "#1e40af");
    ctx.fillStyle = g; ctx.fill(wp);
    ctx.lineWidth = 1.5; ctx.strokeStyle = C["wing-edge"]; ctx.stroke(wp);

    if (S.camber) {
      // camber line on the wing
      ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let k = 0; k <= 40; k++) {
        const bx = k / 40, p = toWorld(bx, A.camberAt(S.m, S.p, bx));
        if (k === 0) ctx.moveTo(sx(p[0]), sy(p[1])); else ctx.lineTo(sx(p[0]), sy(p[1]));
      }
      ctx.stroke(); ctx.setLineDash([]);
    }

    if (S.surf) drawSurfacePressure();
    if (S.forces) drawForces();
    drawHandles();
    drawLegend();

    // freestream arrow
    const b = bounds();
    const ay = b.y0 + 0.22 * (b.y1 - b.y0);
    arrow(sx(b.x0) + 14, sy(ay), sx(b.x0) + 74, sy(ay), C.lift, 3, 12);
    italicLabel("V", "∞", sx(b.x0) + 22, sy(ay) - 16, C.ink);
  }

  function drawSurfacePressure() {
    const a = S.alpha * DEG, cp = W.inv.cp;
    const sc = 0.09;
    const neg = C.dark ? "rgba(96,165,250,.95)" : "rgba(37,99,235,.9)";
    const pos = C.dark ? "rgba(248,113,113,.95)" : "rgba(220,38,38,.9)";
    for (let i = 1; i < sol.N; i += 2) {
      let c = cp[i];
      const xb = sol.xc[i];
      // separated part of the surface loses its suction
      const upper = i >= sol.N / 2;
      if (W.sep > 0.03 && (upper ? 1 : -1) === W.sepSide && xb > W.xs) c = c * (1 - 0.7 * W.sep) - 0.2 * W.sep;
      const L = Math.min(0.28, Math.abs(c) * sc);
      if (L < 0.004) continue;
      const nxb = -sol.sn[i], nyb = sol.cs[i];
      const nx = nxb * ca + nyb * sa, ny = -nxb * sa + nyb * ca;
      const [X, Y] = toWorld(sol.xc[i], sol.yc[i]);
      if (c < 0) arrow(sx(X), sy(Y), sx(X + nx * L), sy(Y + ny * L), neg, 1.3, 5);
      else arrow(sx(X + nx * L), sy(Y + ny * L), sx(X), sy(Y), pos, 1.3, 5);
    }
  }

  function drawForces() {
    const k = 0.42, w = W.w;
    const ox = sx(0), oy = sy(0);
    const Lx = 0, Ly = w.CL * k, Dx = w.CD * k, Dy = 0;
    arrow(ox, oy, sx(Dx), sy(0), C.drag, 3, 11);
    arrow(ox, oy, sx(0), sy(Ly), C.lift, 3.2, 13);
    arrow(ox, oy, sx(Dx), sy(Ly), C.res, 2.4, 12);
    // dashed construction lines
    ctx.setLineDash([3, 4]); ctx.lineWidth = 1; ctx.strokeStyle = C["ink-faint"];
    ctx.beginPath(); ctx.moveTo(sx(0), sy(Ly)); ctx.lineTo(sx(Dx), sy(Ly)); ctx.lineTo(sx(Dx), sy(0)); ctx.stroke();
    ctx.setLineDash([]);
    const up = Ly >= 0 ? 1 : -1;
    italicLabel("L", "", sx(0) - 18, sy(Ly) + up * -2, C.lift);
    italicLabel("R", "", sx(Dx) + 6, sy(Ly) - up * 10, C.res);
    if (Math.abs(Dx) * view.scale > 14) italicLabel("D", "", sx(Dx) + 6, oy + 12, C.drag);
    // pitching moment about the quarter chord
    const cm = w.CM, span = Math.min(5.2, Math.abs(cm) * 22);
    if (span > 0.15) {
      const r = 0.1, dir = cm < 0 ? 1 : -1, th0 = Math.PI * 0.75;
      ctx.strokeStyle = C.moment; ctx.lineWidth = 2.2; ctx.beginPath();
      let lx = 0, ly = 0;
      for (let i = 0; i <= 40; i++) {
        const th = th0 + dir * span * i / 40;
        lx = r * Math.cos(th); ly = r * Math.sin(th);
        if (i === 0) ctx.moveTo(sx(lx), sy(ly)); else ctx.lineTo(sx(lx), sy(ly));
      }
      ctx.stroke();
      const thE = th0 + dir * span, tx = -Math.sin(thE) * dir, ty = Math.cos(thE) * dir;
      arrow(sx(lx - tx * 0.02), sy(ly - ty * 0.02), sx(lx + tx * 0.01), sy(ly + ty * 0.01), C.moment, 2, 9);
      italicLabel("M", "c/4", sx(-r * 0.7) - 30, sy(r * 0.7) - 10, C.moment);
    }
    ctx.fillStyle = C.hot; ctx.strokeStyle = "#7c2d12"; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(ox, oy, 4.5, 0, 7); ctx.fill(); ctx.stroke();
  }

  let hover = null, dragging = null;
  function drawHandles() {
    const h = handlePos();
    const ring = (p, fill, r, on) => {
      ctx.beginPath(); ctx.arc(sx(p[0]), sy(p[1]), r + (on ? 2 : 0), 0, 7);
      ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = C.dark ? "#0b0f17" : "#1f2937"; ctx.stroke();
    };
    ring(h.camber, C.hot, 6, hover === "camber" || dragging === "camber");
    ring(h.thick, "#ffffff", 5.5, hover === "thick" || dragging === "thick");
    ring(h.tail, C.dark ? "#93c5fd" : "#1e3a8a", 4.5, hover === "tail" || dragging === "tail");
    if (dragging === "camber") label(`camber ${(S.m * 100).toFixed(1)}% at ${(S.p * 100).toFixed(0)}%`, sx(h.camber[0]) + 12, sy(h.camber[1]) - 16, C.ink);
    if (dragging === "thick") label(`thickness ${(S.t * 100).toFixed(1)}%`, sx(h.thick[0]) + 12, sy(h.thick[1]) - 16, C.ink);
  }

  function drawLegend() {
    if (S.mode === "none" && !S.field) return;
    const w = Math.min(180, CW * 0.35), h = 8, x = CW - w - 14, y = CH - 30;
    if (S.mode !== "none") {
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      for (const [v, c] of C.ramp) g.addColorStop(Math.min(1, v / VMAX), c);
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
      ctx.font = "11px Inter, system-ui, sans-serif"; ctx.fillStyle = C["ink-dim"]; ctx.textBaseline = "top";
      ctx.textAlign = "left"; ctx.fillText("slow", x, y + 11);
      ctx.textAlign = "center"; ctx.fillText("V∞", x + w / 2, y + 11);
      ctx.textAlign = "right"; ctx.fillText(`${VMAX}×V∞`, x + w, y + 11);
    }
    if (S.field) {
      ctx.font = "11px Inter, system-ui, sans-serif"; ctx.textBaseline = "top"; ctx.textAlign = "right";
      ctx.fillStyle = C.dark ? "#93c5fd" : "#1d4ed8";
      ctx.fillText("blue: low pressure", x + w, y - 30);
      ctx.fillStyle = C.dark ? "#fca5a5" : "#b91c1c";
      ctx.fillText("red: high pressure", x + w, y - 16);
    }
  }

  // ---------------- interaction ----------------
  function pointer(e) { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function hitHandle(mx, my) {
    const h = handlePos();
    let best = null, bd = 16 * 16;
    for (const k of ["camber", "thick", "tail"]) {
      const dx = sx(h[k][0]) - mx, dy = sy(h[k][1]) - my, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  let dragStartAngle = 0, dragStartAlpha = 0;
  cv.addEventListener("pointerdown", (e) => {
    const [mx, my] = pointer(e);
    dragging = hitHandle(mx, my) || "rotate";
    if (dragging === "rotate") {
      dragStartAngle = Math.atan2(wyOf(my), wxOf(mx)); dragStartAlpha = S.alpha;
    }
    cv.setPointerCapture(e.pointerId); cv.classList.add("dragging");
    e.preventDefault();
  });
  cv.addEventListener("pointermove", (e) => {
    const [mx, my] = pointer(e);
    if (!dragging) {
      const h = hitHandle(mx, my);
      if (h !== hover) { hover = h; cv.style.cursor = h ? "pointer" : ""; }
      return;
    }
    const wx = wxOf(mx), wy = wyOf(my);
    if (dragging === "rotate") {
      let d = Math.atan2(wy, wx) - dragStartAngle;
      if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
      setAlpha(dragStartAlpha - d / DEG);
    } else if (dragging === "tail") {
      setAlpha(-Math.atan2(wy, wx) / DEG);
    } else {
      setFrame();
      const [bx, by] = toBody(wx, wy);
      if (dragging === "camber") {
        S.p = clamp(Math.round(bx * 100) / 100, 0.1, 0.9);
        S.m = clamp(Math.round(by * 1000) / 1000, -0.09, 0.09);
      } else {
        const yc = A.camberAt(S.m, S.p, 0.3);
        S.t = clamp(Math.round(2 * (by - yc) * 1000) / 1000, 0.01, 0.3);
      }
      syncShapeInputs(); scheduleShape();
    }
  });
  const endDrag = () => { dragging = null; cv.classList.remove("dragging"); };
  cv.addEventListener("pointerup", endDrag);
  cv.addEventListener("pointercancel", endDrag);
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (e.code === "Space") { e.preventDefault(); togglePause(); }
    if (e.key === "ArrowUp") { setAlpha(S.alpha + 0.5); e.preventDefault(); }
    if (e.key === "ArrowDown") { setAlpha(S.alpha - 0.5); e.preventDefault(); }
  });

  let shapeQueued = false;
  function scheduleShape() {
    if (shapeQueued) return;
    shapeQueued = true;
    requestAnimationFrame(() => { shapeQueued = false; rebuildShape(); });
  }
  function setAlpha(a) {
    S.alpha = clamp(Math.round(a * 10) / 10, -20, 30);
    $("a").value = S.alpha; $("o-a").textContent = S.alpha.toFixed(1) + "°";
    update();
  }

  // ---------------- controls ----------------
  function bindRange(id, key, scale, fmt, onChange) {
    const el = $(id), out = $("o-" + id);
    el.value = S[key] / scale;
    const show = () => { if (out) out.textContent = fmt(S[key]); };
    show();
    el.addEventListener("input", () => { S[key] = +el.value * scale; show(); onChange(); });
    return show;
  }
  bindRange("a", "alpha", 1, v => v.toFixed(1) + "°", () => update());
  const showM = bindRange("m", "m", 0.01, v => (v * 100).toFixed(1) + "%", () => { syncShapeInputs(); scheduleShape(); });
  const showP = bindRange("p", "p", 0.01, v => (v * 100).toFixed(0) + "%", () => { syncShapeInputs(); scheduleShape(); });
  const showT = bindRange("t", "t", 0.01, v => (v * 100).toFixed(1) + "%", () => { syncShapeInputs(); scheduleShape(); });
  bindRange("v", "V", 1, v => v.toFixed(0) + " m/s", () => rebuildModel());
  bindRange("h", "h", 1, v => v.toFixed(0) + " m", () => rebuildModel());
  bindRange("s", "area", 1, v => v.toFixed(1) + " m²", () => rebuildModel());
  bindRange("c", "c", 1, v => v.toFixed(2) + " m", () => rebuildModel());
  bindRange("speed", "speed", 1, v => v.toFixed(2) + "×", () => { });
  bindRange("dens", "dens", 1, v => v.toFixed(2) + "×", () => initParticles());
  $("finite").checked = S.finite;
  $("finite").addEventListener("change", (e) => { S.finite = e.target.checked; rebuildModel(); });
  for (const [id, key] of [["sh-forces", "forces"], ["sh-surf", "surf"], ["sh-field", "field"], ["sh-camber", "camber"]]) {
    $(id).checked = S[key];
    $(id).addEventListener("change", (e) => { S[key] = e.target.checked; fieldDirty = true; });
  }
  $("mode").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    S.mode = b.dataset.k; linesDirty = true;
    for (const x of $("mode").children) x.classList.toggle("on", x === b);
  });
  $("preset").addEventListener("change", (e) => {
    if (e.target.value === "custom") return;
    const [m, p, t] = e.target.value.split(",").map(Number);
    S.m = m / 100; S.p = p / 100; S.t = t / 100;
    $("m").value = m; $("p").value = p; $("t").value = t;
    showM(); showP(); showT();
    rebuildShape();
  });
  function syncShapeInputs() {
    $("m").value = S.m * 100; $("p").value = S.p * 100; $("t").value = S.t * 100;
    showM(); showP(); showT();
    const key = `${+(S.m * 100).toFixed(1)},${+(S.p * 100).toFixed(0)},${+(S.t * 100).toFixed(1)}`;
    const sel = $("preset");
    const match = [...sel.options].find(o => o.value === key);
    sel.value = match ? key : "custom";
  }
  function togglePause() { S.paused = !S.paused; $("pause").textContent = S.paused ? "▶" : "❚❚"; }
  $("pause").addEventListener("click", togglePause);

  function nacaName() {
    const m = Math.round(Math.abs(S.m) * 100 * 10) / 10, p = Math.round(S.p * 100), t = Math.round(S.t * 1000) / 10;
    if (Number.isInteger(m) && m <= 9 && p % 10 === 0 && Number.isInteger(t)) {
      if (S.t <= 0.011 && m === 0) return "Flat plate";
      const name = `NACA ${m}${m === 0 ? 0 : p / 10}${String(t).padStart(2, "0")}`;
      return S.m < 0 ? name + " (inverted)" : name;
    }
    return `Custom: ${(S.m * 100).toFixed(1)}% camber, ${t}% thick`;
  }

  // ---------------- numbers ----------------
  function fmtN(x, unit) {
    const a = Math.abs(x);
    if (a >= 1e6) return (x / 1e6).toFixed(2) + " M" + unit;
    if (a >= 1e4) return (x / 1e3).toFixed(1) + " k" + unit;
    if (a >= 1e3) return (x / 1e3).toFixed(2) + " k" + unit;
    return x.toFixed(a < 10 ? 2 : 0) + " " + unit;
  }
  function renderNumbers() {
    const w = W.w;
    $("cl").textContent = w.CL.toFixed(3);
    $("cd").textContent = w.CD.toFixed(4);
    $("cm").textContent = w.CM.toFixed(3);
    $("eqL").innerHTML = `${fmtN(W.L, "N")} = ${fmtN(W.q, "Pa")} × ${S.area} m² × <span class="c-l">${w.CL.toFixed(3)}</span>`;
    $("eqD").innerHTML = `${fmtN(W.D, "N")} = ${fmtN(W.q, "Pa")} × ${S.area} m² × <span class="c-d">${w.CD.toFixed(4)}</span>`;
    $("eqM").innerHTML = `${fmtN(W.M, "N·m")} = ${fmtN(W.q, "Pa")} × ${S.area} m² × ${S.c} m × <span class="c-m">${w.CM.toFixed(3)}</span>`;
    $("eqQ").innerHTML = `${fmtN(W.q, "Pa")} = ½ × ${W.at.rho.toFixed(3)} kg/m³ × (${S.V} m/s)²`;
    $("n-rho").textContent = `Air density ρ = ${W.at.rho.toFixed(3)} kg/m³, ${(W.at.T - 273.15).toFixed(0)} °C`;
    $("n-span").textContent = `Span ${W.span.toFixed(1)} m, aspect ratio ${W.AR.toFixed(1)}`;
    const LD = w.CL / w.CD;
    const st = [
      ["L / D", isFinite(LD) ? LD.toFixed(1) : "—"],
      ["Lift holds up", fmtN(W.L / 9.80665, "kg").replace(" kN", " t").replace("kkg", "t")],
      ["Reynolds no.", W.Re >= 1e6 ? (W.Re / 1e6).toFixed(2) + " M" : (W.Re / 1e3).toFixed(0) + " k"],
      ["Mach no.", W.Mach.toFixed(2)],
      ["Stalls at", (stallAngle() ?? 0).toFixed(1) + "°"],
      ["Zero lift at", (model.alpha0 / DEG).toFixed(1) + "°"],
    ];
    if (S.finite) st.push(["Effective α", (w.aEff / DEG).toFixed(1) + "°"], ["Induced drag", (w.CDi / Math.max(w.CD, 1e-9) * 100).toFixed(0) + "% of D"]);
    $("stats").innerHTML = st.map(([k, n]) => `<div class="card stat"><div class="k">${k}</div><div class="n">${n}</div></div>`).join("");
    // HUD
    const pills = [`<span class="pill">${nacaName()}</span>`];
    if (w.sig > 0.5) pills.push(`<span class="pill stall">Stalled: flow has separated</span>`);
    else if (W.sep > 0.06) pills.push(`<span class="pill stall">Near stall</span>`);
    if (W.Mach > 0.3) pills.push(`<span class="pill">Mach ${W.Mach.toFixed(2)}: compressibility ignored</span>`);
    $("hud").innerHTML = pills.join("");
  }

  // ---------------- charts ----------------
  function getCurves() {
    if (curves) return curves;
    const a = [], cl = [], cd = [], cm = [], inv = [], ld = [];
    for (let d = -20; d <= 30.001; d += 0.25) {
      const w = model.wing(d * DEG);
      a.push(d); cl.push(w.CL); cd.push(w.CD); cm.push(w.CM); inv.push(0.9 * model.ClInv(d * DEG)); ld.push(w.CL / w.CD);
    }
    curves = { a, cl, cd, cm, inv, ld };
    return curves;
  }
  function stallAngle() {
    const c = getCurves();
    let best = -1e9, at = null;
    for (let i = 0; i < c.a.length; i++) if (c.cl[i] > best) { best = c.cl[i]; at = c.a[i]; }
    return at;
  }

  const ch = $("chart"), cx2 = ch.getContext("2d");
  let chartMap = null;
  function drawChart() {
    if (!model) return;
    const r = ch.getBoundingClientRect();
    const w = Math.max(200, r.width), h = Math.max(150, r.height);
    ch.width = Math.round(w * dpr); ch.height = Math.round(h * dpr);
    const g = cx2; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const c = getCurves(), k = S.chart;
    const pad = { l: 52, r: 14, t: 10, b: 34 };
    let xs, series = [], xLabel = "α (degrees)", yLabel, curX, curY, xr, yr, note = "";
    const wcur = W.w;
    if (k === "cp") {
      xLabel = "x / c"; yLabel = "−Cp";
      const cp = W.inv.cp, up = [], lo = [];
      for (let i = 0; i < sol.N; i++) {
        let v = cp[i];
        const upper = i >= sol.N / 2;
        if (W.sep > 0.03 && (upper ? 1 : -1) === W.sepSide && sol.xc[i] > W.xs) v = v * (1 - 0.7 * W.sep) - 0.2 * W.sep;
        (upper ? up : lo).push([sol.xc[i], -v]);
      }
      lo.reverse();
      series = [{ pts: up, color: C.lift, w: 2.2, name: "upper surface" }, { pts: lo, color: C.drag, w: 2.2, name: "lower surface" }];
      xr = [0, 1];
      const all = up.concat(lo).map(p => p[1]);
      yr = [Math.min(-1, Math.min(...all)), Math.max(1, Math.max(...all))];
      note = "Pressure along the wing. Up is suction. The area between the two curves is the lift.";
    } else if (k === "polar") {
      xLabel = "C_D"; yLabel = "C_L";
      const pts = c.cd.map((d, i) => [d, c.cl[i]]);
      series = [{ pts, color: C.lift, w: 2.2 }];
      xr = [0, Math.min(0.6, Math.max(...c.cd) * 1.05)]; yr = rangeOf(c.cl, 0.15);
      curX = wcur.CD; curY = wcur.CL;
      // best L/D tangent
      let bi = 0; c.ld.forEach((v, i) => { if (v > c.ld[bi]) bi = i; });
      series.push({ pts: [[0, 0], [c.cd[bi] * 2, c.cl[bi] * 2]], color: C["ink-faint"], w: 1, dash: [4, 4] });
      note = `Each point is one angle of attack. The dashed line touches the curve at the best L/D (${c.ld[bi].toFixed(0)} at ${c.a[bi].toFixed(1)}°).`;
    } else {
      xs = c.a; xr = [-20, 30];
      const pick = { cl: [c.cl, C.lift, "C_L"], cd: [c.cd, C.drag, "C_D"], cm: [c.cm, C.moment, "C_M"], ld: [c.ld, C.ink, "L / D"] }[k];
      yLabel = pick[2];
      series = [{ pts: xs.map((x, i) => [x, pick[0][i]]), color: pick[1], w: 2.4 }];
      yr = rangeOf(pick[0], 0.12);
      if (k === "cl") {
        series.unshift({ pts: xs.map((x, i) => [x, c.inv[i]]), color: C["ink-faint"], w: 1.2, dash: [5, 4], clip: true });
        note = "Dashed: ideal (frictionless) flow, which never stalls. Solid: with the boundary layer and stall.";
        if (S.finite) note += " Finite wing: the slope is shallower than the 2D section's.";
      }
      if (k === "cd") { yr[0] = 0; note = S.finite ? "Drag = skin friction + pressure drag + induced drag from the wingtips. It soars after stall." : "Drag = skin friction + pressure drag. It soars after stall."; }
      if (k === "cm") note = "Pitching moment about the quarter chord. Cambered wings pitch nose-down (negative).";
      if (k === "ld") { yr = rangeOf(pick[0].map(v => clamp(v, -200, 200)), 0.1); note = "Lift per unit of drag. Gliders fly near the peak."; }
      curX = S.alpha; curY = { cl: wcur.CL, cd: wcur.CD, cm: wcur.CM, ld: wcur.CL / wcur.CD }[k];
      if (k === "cl" || k === "cd" || k === "cm" || k === "ld") note += " Drag the chart to change α.";
    }
    $("chartnote").textContent = note;
    const X = (x) => pad.l + (x - xr[0]) / (xr[1] - xr[0]) * (w - pad.l - pad.r);
    const Y = (y) => h - pad.b - (y - yr[0]) / (yr[1] - yr[0]) * (h - pad.t - pad.b);
    chartMap = { X, Y, xr, pad, w, h, k };
    // grid
    g.font = "11px Inter, system-ui, sans-serif"; g.fillStyle = C["ink-faint"]; g.strokeStyle = C.edge; g.lineWidth = 1;
    const tx = ticks(xr[0], xr[1], 8), ty = ticks(yr[0], yr[1], 6);
    g.textAlign = "center"; g.textBaseline = "top";
    for (const t of tx) { g.beginPath(); g.moveTo(X(t), pad.t); g.lineTo(X(t), h - pad.b); g.stroke(); g.fillText(fmtTick(t), X(t), h - pad.b + 5); }
    g.textAlign = "right"; g.textBaseline = "middle";
    for (const t of ty) { g.beginPath(); g.moveTo(pad.l, Y(t)); g.lineTo(w - pad.r, Y(t)); g.stroke(); g.fillText(fmtTick(t), pad.l - 6, Y(t)); }
    // axes through zero
    g.strokeStyle = C["ink-faint"]; g.lineWidth = 1.2;
    if (yr[0] < 0 && yr[1] > 0) { g.beginPath(); g.moveTo(pad.l, Y(0)); g.lineTo(w - pad.r, Y(0)); g.stroke(); }
    if (xr[0] < 0 && xr[1] > 0) { g.beginPath(); g.moveTo(X(0), pad.t); g.lineTo(X(0), h - pad.b); g.stroke(); }
    g.fillStyle = C["ink-dim"]; g.textAlign = "center"; g.textBaseline = "bottom"; g.font = "12px Inter, system-ui, sans-serif";
    g.fillText(xLabel.replace("_", ""), (pad.l + w - pad.r) / 2, h - 1);
    g.save(); g.translate(13, (pad.t + h - pad.b) / 2); g.rotate(-Math.PI / 2); g.textBaseline = "middle"; g.fillText(yLabel.replace("_", ""), 0, 0); g.restore();
    // series
    g.save(); g.beginPath(); g.rect(pad.l, pad.t, w - pad.l - pad.r, h - pad.t - pad.b); g.clip();
    for (const s of series) {
      g.strokeStyle = s.color; g.lineWidth = s.w; g.setLineDash(s.dash || []); g.lineJoin = "round";
      g.beginPath();
      s.pts.forEach(([x, y], i) => { if (i === 0) g.moveTo(X(x), Y(y)); else g.lineTo(X(x), Y(y)); });
      g.stroke();
    }
    g.setLineDash([]);
    if (k === "cp") {
      // legend
      g.font = "12px Inter, system-ui, sans-serif"; g.textAlign = "right"; g.textBaseline = "top";
      g.fillStyle = C.lift; g.fillText("upper surface", w - pad.r - 6, pad.t + 4);
      g.fillStyle = C.drag; g.fillText("lower surface", w - pad.r - 6, pad.t + 20);
    }
    if (curX !== undefined && isFinite(curY)) {
      g.strokeStyle = C["ink-faint"]; g.setLineDash([3, 3]); g.lineWidth = 1;
      g.beginPath(); g.moveTo(X(curX), Y(curY)); g.lineTo(X(curX), h - pad.b); g.stroke(); g.setLineDash([]);
      g.fillStyle = C.hot; g.strokeStyle = C.dark ? "#0b0f17" : "#7c2d12"; g.lineWidth = 1.5;
      g.beginPath(); g.arc(X(curX), Y(clamp(curY, yr[0], yr[1])), 6, 0, 7); g.fill(); g.stroke();
    }
    g.restore();
  }
  function rangeOf(arr, padFrac) {
    let lo = Infinity, hi = -Infinity;
    for (const v of arr) { if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
    const p = (hi - lo) * padFrac || 0.1;
    return [lo - p, hi + p];
  }
  function ticks(a, b, n) {
    const span = b - a, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => s >= step0) || step0;
    const out = [];
    for (let t = Math.ceil(a / step) * step; t <= b + 1e-9; t += step) out.push(Math.abs(t) < 1e-12 ? 0 : t);
    return out;
  }
  function fmtTick(t) { return Math.abs(t) >= 10 || Number.isInteger(t) ? t.toFixed(0) : +t.toPrecision(3) + ""; }
  $("tabs").addEventListener("click", (e) => {
    const b = e.target.closest(".tab"); if (!b) return;
    S.chart = b.dataset.k;
    for (const x of $("tabs").children) x.classList.toggle("on", x === b);
    drawChart();
  });
  let chartDrag = false;
  function chartPick(e) {
    if (!chartMap || !["cl", "cd", "cm", "ld"].includes(chartMap.k)) return;
    const r = ch.getBoundingClientRect(), mx = e.clientX - r.left;
    const { xr, pad, w } = chartMap;
    setAlpha(xr[0] + (mx - pad.l) / (w - pad.l - pad.r) * (xr[1] - xr[0]));
  }
  ch.addEventListener("pointerdown", (e) => { chartDrag = true; ch.setPointerCapture(e.pointerId); chartPick(e); });
  ch.addEventListener("pointermove", (e) => { if (chartDrag) chartPick(e); });
  ch.addEventListener("pointerup", () => chartDrag = false);

  // ---------------- shape thumbnail ----------------
  function drawShapeThumb() {
    const c = $("shape"), r = c.getBoundingClientRect();
    if (!r.width || !geom) return;
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const s = (r.width - 16), X = x => 8 + x * s, Y = y => r.height / 2 - y * s;
    g.beginPath();
    geom.X.forEach((x, i) => { if (i === 0) g.moveTo(X(x), Y(geom.Y[i])); else g.lineTo(X(x), Y(geom.Y[i])); });
    g.closePath(); g.fillStyle = C.wing; g.fill(); g.strokeStyle = C["wing-edge"]; g.lineWidth = 1; g.stroke();
    g.setLineDash([3, 3]); g.strokeStyle = C["ink-faint"]; g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(1), Y(0)); g.stroke();
    g.setLineDash([]);
  }

  // ---------------- loop ----------------
  let last = performance.now();
  function frame(now) {
    const fdt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!S.paused) {
      const dt = fdt * 0.6 * S.speed;
      simTime += dt;
      setFrame(); prepSep();
      if (S.mode === "particles") { stepParticles(dt); lastDt = dt || lastDt; }
    }
    draw();
    requestAnimationFrame(frame);
  }

  // ---------------- start ----------------
  $("a").value = S.alpha; $("o-a").textContent = S.alpha.toFixed(1) + "°";
  syncShapeInputs();
  geom = A.naca4(S.m, S.p, S.t, PANELS);
  sol = A.solve(geom);
  rebuildModel();
  setFrame();
  new ResizeObserver(() => { resize(); drawShapeThumb(); }).observe(cv);
  resize();
  drawShapeThumb();
  requestGrid();
  requestAnimationFrame(frame);
})();
