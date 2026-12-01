// Wing Flow Lab: UI, flow animation and charts. Physics lives in aero.js.
(function () {
  "use strict";
  const A = window.Aero, DEG = Math.PI / 180, G0 = 9.80665;
  const AC = window.AIRCRAFT || [];
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const smooth = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

  // ---------------- state ----------------
  const S = {
    alpha: 6, sect: "naca", m: 0.04, p: 0.4, t: 0.12,
    V: 50, h: 0, area: 16, c: 1.5, finite: true, weight: 1.5,
    slat: 0, slatGap: true, flap: 0, flapType: "slotted", cs: 0.14, cf: 0.28, fowler: 0.3,
    sweep: 0, flapSpan: 1, slatSpan: 1,
    ac: "", detent: "",
    mode: "particles", forces: true, surf: true, field: false, camber: true,
    speed: 1, dens: 1, paused: false, chart: "cl",
  };
  const PANELS = 55;

  (function readHash() {
    const q = new URLSearchParams(location.hash.slice(1));
    const num = (k, f) => { if (q.has(k) && isFinite(+q.get(k))) S[k] = f(+q.get(k)); };
    num("alpha", x => clamp(x, -20, 30)); num("m", x => clamp(x, -0.09, 0.09)); num("p", x => clamp(x, 0.1, 0.9));
    num("t", x => clamp(x, 0.01, 0.3)); num("V", x => clamp(x, 5, 260)); num("h", x => clamp(x, 0, 13000));
    num("area", x => clamp(x, 1, 1000)); num("c", x => clamp(x, 0.2, 15)); num("weight", x => clamp(x, 0.2, 700));
    num("slat", x => clamp(x, 0, 30)); num("flap", x => clamp(x, 0, 45));
    num("sweep", x => clamp(x, 0, 45)); num("fspan", x => clamp(x, 0.2, 1)); num("sspan", x => clamp(x, 0, 1));
    if (q.has("fspan")) S.flapSpan = clamp(+q.get("fspan") || 1, 0.2, 1);
    if (q.has("sspan")) S.slatSpan = clamp(+q.get("sspan") || 0, 0, 1);
    num("cs", x => clamp(x, 0.08, 0.2)); num("cf", x => clamp(x, 0.15, 0.4)); num("fowler", x => clamp(x, 0, 0.5));
    if (q.has("finite")) S.finite = q.get("finite") !== "0";
    if (q.has("gap")) S.slatGap = q.get("gap") !== "0";
    if (q.get("ftype") === "plain") S.flapType = "plain";
    if (q.has("sect")) { const v = q.get("sect"); if (v === "naca" || (window.AIRFOIL_DATA || {})[v]) S.sect = v; }
    if (q.has("ac") && AC.find(a => a.id === q.get("ac"))) S.ac = q.get("ac");
    if (q.has("det")) S.detent = q.get("det");
  })();
  let hashTimer = 0;
  function writeHash() {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(() => {
      const o = {
        alpha: S.alpha.toFixed(1), sect: S.sect, m: S.m.toFixed(4), p: S.p.toFixed(2), t: S.t.toFixed(4),
        V: S.V, h: S.h, area: +S.area.toFixed(2), c: +S.c.toFixed(3), weight: +S.weight.toPrecision(4), finite: S.finite ? 1 : 0,
        slat: S.slat, gap: S.slatGap ? 1 : 0, flap: S.flap, ftype: S.flapType, cs: S.cs, cf: S.cf, fowler: S.fowler,
        sweep: S.sweep, fspan: S.flapSpan, sspan: S.slatSpan,
      };
      if (S.ac) o.ac = S.ac;
      if (S.detent) o.det = S.detent;
      history.replaceState(null, "", "#" + new URLSearchParams(o).toString());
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
  let sec, sol, clean, model, curves = null, grid = null;
  let W = {};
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

  const spec = () => S.sect === "naca" ? { kind: "naca", m: S.m, p: S.p, t: S.t } : { kind: "data", id: S.sect, m: S.m, t: S.t };
  const hl = () => ({ slat: S.slat, slatGap: S.slatGap, flap: S.flap, flapType: S.flapType, cs: S.cs, cf: S.cf, fowler: S.fowler });
  const hlActive = () => S.slat > 0.05 || S.flap > 0.05;
  // share of the ideal-flow flap increment that real boundary layers deliver
  function flapEta() {
    if (S.flapType === "slotted") return S.flap <= 30 ? 0.75 : Math.max(0.6, 0.75 - 0.01 * (S.flap - 30));
    return S.flap <= 10 ? 0.9 : Math.max(0.4, 0.9 - 0.0143 * (S.flap - 10));
  }

  // velocity grid, built in a worker (falls back to the main thread)
  let worker = null, gridSeq = 0, gridWant = 0, gridBusy = false;
  try {
    worker = new Worker("worker.js");
    worker.onmessage = (e) => {
      gridBusy = false;
      if (e.data.id === gridWant) { grid = e.data.G; fieldDirty = linesDirty = true; }
      else requestGrid(true);
    };
    worker.onerror = () => { worker = null; gridBusy = false; requestGrid(true); };
  } catch (err) { worker = null; }
  const GNX = 140, GNY = 120;
  let syncTimer = 0;
  function requestGrid(resend) {
    if (!resend) gridWant = ++gridSeq;
    if (worker) {
      if (gridBusy) return;
      gridBusy = true;
      worker.postMessage({ id: gridWant, spec: spec(), hl: hl(), n: PANELS, nx: GNX, ny: GNY });
    } else {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => { grid = A.buildGrid(sol, GNX, GNY); fieldDirty = linesDirty = true; }, grid ? 150 : 0);
    }
  }

  function rebuildShape() {
    sec = A.makeSection(spec());
    sol = A.solve(A.buildBodies(sec, hl(), PANELS));
    clean = hlActive() ? A.solve([A.cleanBody(sec, PANELS)]) : sol;
    requestGrid();
    rebuildModel();
    drawShapeThumb();
    $("hint").innerHTML = hlActive()
      ? "Drag anywhere on the wing to set the angle of attack α. The shape handles hide while the flaps or slats are out."
      : 'Drag anywhere on the wing to set the angle of attack α. Dots: <b style="color:var(--hot)">●</b> camber, <b>○</b> thickness.';
  }
  function rebuildModel() {
    const at = atmosphere(S.h);
    const Re = at.rho * S.V * S.c / at.mu;
    model = A.makeModel(sol, {
      Re, AR: S.finite ? S.area / (S.c * S.c) : 0, mach: S.V / at.a,
      t: sec.t, m: sec.m, clean, eta: flapEta(), hl: hl(),
      sweep: S.sweep, flapSpan: S.flapSpan, slatSpan: S.slatSpan,
    });
    curves = null;
    update();
  }

  function update() {
    const a = S.alpha * DEG;
    const at = atmosphere(S.h);
    const w = model.wing(a);
    const inv = A.inviscid(sol, a);
    const q = 0.5 * at.rho * S.V * S.V;
    const weightN = S.weight * 1000 * G0;
    W = {
      a, w, inv, at, q, AR: S.area / (S.c * S.c), span: S.area / S.c,
      Re: at.rho * S.V * S.c / at.mu, Mach: S.V / at.a,
      L: q * S.area * w.CL, D: q * S.area * w.CD, M: q * S.area * S.c * w.CM,
      clInv: model.ClInv(a), weightN, CLreq: weightN / (q * S.area),
    };
    W.LW = W.L / weightN;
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
  let ca = 1, sa = 0;
  function setFrame() { ca = Math.cos(S.alpha * DEG); sa = Math.sin(S.alpha * DEG); }
  function toWorld(bx, by) { const x = bx - 0.25, y = by; return [x * ca + y * sa, -x * sa + y * ca]; }
  function toBody(wx, wy) { return [wx * ca - wy * sa + 0.25, wx * sa + wy * ca]; }
  const surfY = (side, x) => side > 0 ? sec.U(x) : sec.L(x);
  const mainIndex = () => sol.bodies.findIndex(b => b.kind === "main");
  const lastTE = () => { const b = sol.bodies[sol.bodies.length - 1]; return [b.X[0], b.Y[0]]; };

  // separated, turbulent region (stall)
  let sepS = [0, 0], sepT = [0, 0];
  function prepSep() {
    sepS = toWorld(W.xs, surfY(W.sepSide, W.xs));
    const te = lastTE();
    sepT = toWorld(te[0], te[1]);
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
        if (A.insideAny(sol, bx, by)) { out[0] = out[1] = 0; out[2] = 1; return out; }
        const e = A.velocityAt(sol, bx, by, S.alpha * DEG);
        ub = e[0]; vb = e[1];
      }
      out[0] = ub * ca + vb * sa; out[1] = -ub * sa + vb * ca;
    } else {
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
    const span = narrow ? 2.2 : 3.2;
    view.scale = Math.min(CW / span, CH / (narrow ? 1.6 : 1.7));
    view.cx = narrow ? 0.32 : 0.52; view.cy = -0.03;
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
  const K = 10;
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
      if (!A.insideAny(sol, bx, by)) break;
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
  let lastDt = 1 / 60;
  function drawParticles() {
    const paths = new Array(NBIN * 3).fill(null);
    for (let i = 0; i < NP; i++) {
      const fade = Math.min(1, age[i] / 0.4, (life[i] - age[i]) / 0.6);
      if (fade <= 0.05) continue;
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

  // ---------------- streamlines ----------------
  let lines = [], linesAge = 0;
  function buildLines() {
    if (!grid) return;
    const b = bounds();
    const n = Math.round(clamp((b.y1 - b.y0) / 0.06, 14, 44));
    lines = [];
    const h = 0.011;
    for (let s = 0; s < n; s++) {
      let x = b.x0 - 0.02, y = b.y0 + (s + 0.5) / n * (b.y1 - b.y0);
      const pts = [x, y, 0, 1];
      let tau = 0;
      for (let k = 0; k < 1800; k++) {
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
      ctx.lineWidth = 1.1;
      for (let i = 0; i + 4 < pts.length; i += 4) {
        const bin = Math.min(NBIN - 1, (pts[i + 7] / VMAX * NBIN) | 0), c = binColors[bin];
        ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.35)`;
        ctx.beginPath(); ctx.moveTo(sx(pts[i]), sy(pts[i + 1])); ctx.lineTo(sx(pts[i + 4]), sy(pts[i + 5])); ctx.stroke();
      }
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
        if (A.insideAny(sol, bx, by)) { d[k + 3] = 0; continue; }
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
  function bodyPath(b) {
    const p = new Path2D();
    for (let i = 0; i < b.X.length; i++) {
      const [wx, wy] = toWorld(b.X[i], b.Y[i]);
      if (i === 0) p.moveTo(sx(wx), sy(wy)); else p.lineTo(sx(wx), sy(wy));
    }
    p.closePath();
    return p;
  }
  function handlePos() {
    const px = S.sect === "naca" ? S.p : sec.p;
    return { camber: toWorld(px, sec.C(px)), thick: toWorld(0.3, sec.U(0.3)) };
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

    const le = toWorld(0, 0), te = toWorld(1, 0);
    if (S.camber) {
      ctx.setLineDash([6, 5]); ctx.lineWidth = 1.2; ctx.strokeStyle = C["ink-faint"];
      ctx.beginPath(); ctx.moveTo(sx(le[0] - 0.75), sy(le[1])); ctx.lineTo(sx(le[0]), sy(le[1])); ctx.stroke();
      const ext = toWorld(-0.7, 0);
      ctx.beginPath(); ctx.moveTo(sx(ext[0]), sy(ext[1])); ctx.lineTo(sx(te[0]), sy(te[1])); ctx.stroke();
      ctx.setLineDash([]);
      const r = 0.55, a1 = S.alpha * DEG;
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let k = 0; k <= 24; k++) {
        const a = a1 * k / 24, X = le[0] - r * Math.cos(a), Y = le[1] + r * Math.sin(a);
        if (k === 0) ctx.moveTo(sx(X), sy(Y)); else ctx.lineTo(sx(X), sy(Y));
      }
      ctx.stroke();
      const am = a1 / 2, lx = le[0] - (r + 0.12) * Math.cos(am), ly = le[1] + (r + 0.12) * Math.sin(am);
      label(`α = ${S.alpha.toFixed(1)}°`, Math.max(40, sx(lx)), sy(ly) + (S.alpha >= 0 ? -6 : 6), C.ink, "center", 13);
    }

    // the wing: slat, main and flap
    const g = ctx.createLinearGradient(0, sy(le[1]) - 30, 0, sy(le[1]) + 30);
    g.addColorStop(0, C.dark ? "#60a5fa" : "#3b82f6"); g.addColorStop(1, C.dark ? "#1d4ed8" : "#1e40af");
    for (const b of sol.bodies) {
      const p = bodyPath(b);
      ctx.fillStyle = b.kind === "main" ? g : (C.dark ? "#93c5fd" : "#2563eb");
      ctx.fill(p);
      ctx.lineWidth = 1.5; ctx.strokeStyle = C["wing-edge"]; ctx.stroke(p);
    }
    if (S.camber && !hlActive()) {
      ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let k = 0; k <= 40; k++) {
        const p = toWorld(k / 40, sec.C(k / 40));
        if (k === 0) ctx.moveTo(sx(p[0]), sy(p[1])); else ctx.lineTo(sx(p[0]), sy(p[1]));
      }
      ctx.stroke(); ctx.setLineDash([]);
    }

    if (S.surf) drawSurfacePressure();
    if (S.forces) drawForces();
    drawHandles();
    drawLegend();

    const b = bounds();
    const ay = b.y0 + 0.2 * (b.y1 - b.y0);
    arrow(sx(b.x0) + 14, sy(ay), sx(b.x0) + 74, sy(ay), C.lift, 3, 12);
    italicLabel("V", "∞", sx(b.x0) + 22, sy(ay) - 16, C.ink);
  }

  // Cp the picture uses: in stall, the separated part of the upper surface loses its suction
  function cpVis(i) {
    let c = W.inv.cp[i];
    const upper = sol.cs[i] > 0;
    if (W.sep > 0.03 && sol.pb[i] === mainIndex() && (upper ? 1 : -1) === W.sepSide && sol.xc[i] > W.xs) c = c * (1 - 0.7 * W.sep) - 0.2 * W.sep;
    return c;
  }
  function drawSurfacePressure() {
    const sc = hlActive() ? 0.045 : 0.09, cap = hlActive() ? 0.16 : 0.28;
    const neg = C.dark ? "rgba(96,165,250,.95)" : "rgba(37,99,235,.9)";
    const pos = C.dark ? "rgba(248,113,113,.95)" : "rgba(220,38,38,.9)";
    const step = sol.N > 200 ? 3 : 2;
    for (let i = 1; i < sol.N; i += step) {
      const c = cpVis(i);
      const L = Math.min(cap, Math.abs(c) * sc);
      if (L < 0.004) continue;
      const nxb = -sol.sn[i], nyb = sol.cs[i];
      const nx = nxb * ca + nyb * sa, ny = -nxb * sa + nyb * ca;
      const [X, Y] = toWorld(sol.xc[i], sol.yc[i]);
      if (c < 0) arrow(sx(X), sy(Y), sx(X + nx * L), sy(Y + ny * L), neg, 1.3, 5);
      else arrow(sx(X + nx * L), sy(Y + ny * L), sx(X), sy(Y), pos, 1.3, 5);
    }
  }

  function drawForces() {
    const k = hlActive() || W.w.CL > 1.6 ? 0.3 : 0.42, w = W.w;
    const ox = sx(0), oy = sy(0);
    const Ly = w.CL * k, Dx = w.CD * k;
    arrow(ox, oy, sx(Dx), sy(0), C.drag, 3, 11);
    arrow(ox, oy, sx(0), sy(Ly), C.lift, 3.2, 13);
    arrow(ox, oy, sx(Dx), sy(Ly), C.res, 2.4, 12);
    // weight, for comparison
    const Wy = -W.CLreq * k;
    if (isFinite(Wy) && Math.abs(Wy) < 2) {
      ctx.setLineDash([5, 4]);
      arrow(ox, oy, ox, sy(Wy), C["ink-faint"], 2, 11);
      ctx.setLineDash([]);
      italicLabel("W", "", ox + 8, sy(Wy) - 4, C["ink-faint"]);
    }
    ctx.setLineDash([3, 4]); ctx.lineWidth = 1; ctx.strokeStyle = C["ink-faint"];
    ctx.beginPath(); ctx.moveTo(sx(0), sy(Ly)); ctx.lineTo(sx(Dx), sy(Ly)); ctx.lineTo(sx(Dx), sy(0)); ctx.stroke();
    ctx.setLineDash([]);
    const up = Ly >= 0 ? 1 : -1;
    italicLabel("L", "", sx(0) - 18, sy(Ly) + up * -2, C.lift);
    italicLabel("R", "", sx(Dx) + 6, sy(Ly) - up * 10, C.res);
    if (Math.abs(Dx) * view.scale > 14) italicLabel("D", "", sx(Dx) + 6, oy + 12, C.drag);
    const cm = w.CM, span = Math.min(5.2, Math.abs(cm) * 18);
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
    if (hlActive()) return;
    const h = handlePos();
    const ring = (p, fill, r, on) => {
      ctx.beginPath(); ctx.arc(sx(p[0]), sy(p[1]), r + (on ? 2 : 0), 0, 7);
      ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = C.dark ? "#0b0f17" : "#1f2937"; ctx.stroke();
    };
    ring(h.camber, C.hot, 6, hover === "camber" || dragging === "camber");
    ring(h.thick, "#ffffff", 5.5, hover === "thick" || dragging === "thick");
    if (dragging === "camber") label(`camber ${(S.m * 100).toFixed(1)}%` + (S.sect === "naca" ? ` at ${(S.p * 100).toFixed(0)}%` : ""), sx(h.camber[0]) + 12, sy(h.camber[1]) - 16, C.ink);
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

  // ---------------- interaction on the flow canvas ----------------
  function pointer(e) { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function hitHandle(mx, my) {
    if (hlActive()) return null;
    const h = handlePos();
    let best = null, bd = 16 * 16;
    for (const k of ["camber", "thick"]) {
      const dx = sx(h[k][0]) - mx, dy = sy(h[k][1]) - my, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  let dragStartAngle = 0, dragStartAlpha = 0;
  cv.addEventListener("pointerdown", (e) => {
    const [mx, my] = pointer(e);
    dragging = hitHandle(mx, my) || "rotate";
    if (dragging === "rotate") { dragStartAngle = Math.atan2(wyOf(my), wxOf(mx)); dragStartAlpha = S.alpha; }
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
    } else {
      setFrame();
      const [bx, by] = toBody(wx, wy);
      if (dragging === "camber") {
        if (S.sect === "naca") { S.p = clamp(Math.round(bx * 100) / 100, 0.1, 0.9); S.m = clamp(Math.round(by * 1000) / 1000, -0.09, 0.09); }
        else S.m = clamp(Math.round((S.m + by - sec.C(sec.p)) * 1000) / 1000, -0.09, 0.09);
      } else {
        const c0 = sec.C(0.3), h0 = sec.U(0.3) - c0;
        S.t = clamp(Math.round(S.t * (by - c0) / h0 * 1000) / 1000, 0.01, 0.3);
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
  const lin = { to: v => v, from: v => v };
  const logMap = (lo, hi) => ({ to: v => Math.log(v / lo) / Math.log(hi / lo) * 1000, from: s => lo * Math.pow(hi / lo, s / 1000) });
  const shows = {};
  function bindRange(id, key, map, fmt, onChange) {
    const el = $(id), out = $("o-" + id);
    const show = () => { el.value = map.to(S[key]); if (out) out.textContent = fmt(S[key]); };
    show();
    el.addEventListener("input", () => { S[key] = map.from(+el.value); if (out) out.textContent = fmt(S[key]); onChange(); });
    shows[id] = show;
    return show;
  }
  const pct = { to: v => v * 100, from: v => v / 100 };
  bindRange("a", "alpha", lin, v => v.toFixed(1) + "°", () => update());
  bindRange("m", "m", pct, v => (v * 100).toFixed(1) + "%", () => { syncShapeInputs(); scheduleShape(); });
  bindRange("p", "p", pct, v => (v * 100).toFixed(0) + "%", () => { syncShapeInputs(); scheduleShape(); });
  bindRange("t", "t", pct, v => (v * 100).toFixed(1) + "%", () => { syncShapeInputs(); scheduleShape(); });
  bindRange("v", "V", lin, v => `${v.toFixed(0)} m/s · ${(v * 1.94384).toFixed(0)} kt`, () => rebuildModel());
  bindRange("h", "h", lin, v => `${v.toFixed(0)} m · ${(v * 3.28084).toFixed(0)} ft`, () => rebuildModel());
  bindRange("w", "weight", logMap(0.2, 700), v => v < 10 ? v.toFixed(2) + " t" : v.toFixed(0) + " t", () => update());
  bindRange("s", "area", logMap(1, 1000), v => (v < 100 ? v.toFixed(1) : v.toFixed(0)) + " m²", () => rebuildModel());
  bindRange("c", "c", lin, v => v.toFixed(2) + " m", () => rebuildModel());
  bindRange("speed", "speed", lin, v => v.toFixed(2) + "×", () => { });
  bindRange("dens", "dens", lin, v => v.toFixed(2) + "×", () => initParticles());
  bindRange("slat", "slat", lin, v => v.toFixed(1) + "°", () => { S.detent = ""; renderDetents(); scheduleShape(); });
  bindRange("flap", "flap", lin, v => v.toFixed(1) + "°", () => { S.detent = ""; renderDetents(); scheduleShape(); });
  $("gap").checked = S.slatGap;
  $("gap").addEventListener("change", (e) => { S.slatGap = e.target.checked; S.detent = ""; renderDetents(); rebuildShape(); });
  $("ftype").value = S.flapType;
  $("ftype").addEventListener("change", (e) => { S.flapType = e.target.value; rebuildShape(); });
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

  // wing section
  function setSection(value) {
    if (value.startsWith("naca:")) {
      const [m, p, t] = value.slice(5).split(",").map(Number);
      S.sect = "naca"; S.m = m / 100; S.p = p / 100; S.t = t / 100;
    } else {
      S.sect = value.slice(5);
      const s0 = A.makeSection({ kind: "data", id: S.sect });
      S.m = s0.m; S.t = s0.t; S.p = s0.p;
    }
  }
  $("sect").addEventListener("change", (e) => {
    if (e.target.value === "custom") return;
    setSection(e.target.value);
    syncShapeInputs(); rebuildShape(); renderAcNote();
  });
  function syncShapeInputs() {
    shows.m(); shows.p(); shows.t();
    $("pRow").hidden = S.sect !== "naca";
    const sel = $("sect");
    let key;
    if (S.sect === "naca") key = `naca:${+(S.m * 100).toFixed(1)},${+(S.p * 100).toFixed(0)},${+(S.t * 100).toFixed(1)}`;
    else key = `data:${S.sect}`;
    sel.value = [...sel.options].some(o => o.value === key) ? key : "custom";
  }
  function sectionModified() {
    if (S.sect === "naca") return false;
    const b = sec && sec.base;
    return b && (Math.abs(b.t0 - S.t) > 0.0006 || Math.abs(b.m0 - S.m) > 0.0006);
  }
  function sectionName() {
    if (S.sect !== "naca") {
      const opt = [...$("sect").options].find(o => o.value === "data:" + S.sect);
      const n = opt ? opt.textContent.trim() : S.sect;
      return sectionModified() ? n + " (modified)" : n;
    }
    const m = Math.round(Math.abs(S.m) * 1000) / 10, p = Math.round(S.p * 100), t = Math.round(S.t * 1000) / 10;
    if (Number.isInteger(m) && m <= 9 && p % 10 === 0 && Number.isInteger(t)) {
      if (S.t <= 0.011 && m === 0) return "Flat plate";
      const name = `NACA ${m}${m === 0 ? 0 : p / 10}${String(t).padStart(2, "0")}`;
      return S.m < 0 ? name + " (inverted)" : name;
    }
    return `Custom: ${(S.m * 100).toFixed(1)}% camber, ${t}% thick`;
  }

  // aircraft
  const acSel = $("ac");
  acSel.innerHTML = `<option value="">None: design your own</option>` + AC.map(a => `<option value="${a.id}">${a.name}</option>`).join("");
  acSel.value = S.ac;
  const curAc = () => AC.find(a => a.id === S.ac);
  function renderAcNote() {
    const a = curAc();
    $("phaseRow").hidden = !a; $("detentRow").hidden = !a;
    if (!a) { $("acNote").textContent = "Or pick an aircraft to load its wing, weight and flap settings."; return; }
    const bits = [`Section: ${a.sectionNote}${sectionModified() || S.sect !== a.section.replace(/^data:/, "").replace(/^naca:.*/, "naca") ? " (changed)" : ""}.`,
      `Wing ${a.area} m², span ${a.span} m, sweep ${a.sweep}°, max take-off ${a.mtow} t. Flaps cover ~${Math.round(a.flapSpan * 100)}% of the span.`];
    if (a.flapNote) bits.push(a.flapNote + ".");
    $("acNote").textContent = bits.join(" ");
    renderDetents();
  }
  function renderDetents() {
    const a = curAc();
    if (!a) return;
    $("detents").innerHTML = a.detents.map(d => `<button data-k="${d[0]}" class="${d[0] === S.detent ? "on" : ""}">${d[0]}</button>`).join("");
    const d = a.detents.find(x => x[0] === S.detent);
    $("o-det").textContent = d ? `slats ${d[1]}°${d[1] ? (d[2] ? " gapped" : " sealed") : ""} · flaps ${d[3]}°` : "custom";
  }
  function setDetent(label) {
    const a = curAc(); if (!a) return;
    const d = a.detents.find(x => x[0] === label); if (!d) return;
    S.detent = label; S.slat = d[1]; S.slatGap = d[2]; S.flap = d[3];
    $("gap").checked = S.slatGap; shows.slat(); shows.flap();
    renderDetents();
  }
  $("detents").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    setDetent(b.dataset.k); rebuildShape(); setPhase("");
  });
  function setAircraft(id, phase) {
    S.ac = id;
    const a = curAc();
    if (!a) { Object.assign(S, { sweep: 0, flapSpan: 1, slatSpan: 1, detent: "" }); renderAcNote(); rebuildModel(); return; }
    setSection(a.section);
    Object.assign(S, { cs: a.hl.cs, cf: a.hl.cf, fowler: a.hl.fowler, flapType: a.hl.flapType, area: a.area, c: a.area / a.span, finite: true,
      sweep: a.sweep, flapSpan: a.flapSpan, slatSpan: a.slatSpan });
    $("ftype").value = S.flapType; $("finite").checked = true;
    syncShapeInputs(); shows.s(); shows.c();
    applyPhase(phase || "landing");
  }
  acSel.addEventListener("change", () => setAircraft(acSel.value));
  function setPhase(k) { for (const b of $("phase").children) b.classList.toggle("on", b.dataset.k === k); }
  function applyPhase(k) {
    const a = curAc(); if (!a) return;
    setPhase(k);
    if (k === "cruise") {
      S.h = a.cruise.h;
      S.V = a.cruise.M ? Math.round(a.cruise.M * atmosphere(S.h).a) : a.cruise.V;
      S.weight = +(0.85 * a.mtow).toPrecision(4);
      setDetent(a.detents[0][0]);
    } else {
      const ph = a[k];
      S.h = 0; S.V = ph.V; S.weight = k === "landing" ? a.mlw : a.mtow;
      setDetent(ph.flap);
    }
    shows.v(); shows.h(); shows.w();
    renderAcNote();
    rebuildShape();
    trim(true);
  }
  $("phase").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) applyPhase(b.dataset.k); });

  // trim: find the angle where lift = weight
  function trim(quiet) {
    const need = W.CLreq, note = $("trimNote");
    const c = getCurves();
    let iMax = 0;
    c.cl.forEach((v, i) => { if (v > c.cl[iMax]) iMax = i; });
    if (need > c.cl[iMax]) {
      note.className = "note bad";
      note.textContent = `Not enough lift: level flight needs CL ${need.toFixed(2)} but this wing gives at most ${c.cl[iMax].toFixed(2)}. Fly faster, or lower the flaps.`;
      if (!quiet) setAlpha(c.a[iMax]);
      return;
    }
    let lo = -20 * DEG, hi = c.a[iMax] * DEG;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (model.wing(mid).CL < need) lo = mid; else hi = mid; }
    setAlpha(hi / DEG);
    note.className = "note";
    note.textContent = `Level flight at α = ${S.alpha.toFixed(1)}°: CL ${need.toFixed(2)}, ${(c.cl[iMax] / need).toFixed(2)}× below the max.`;
  }
  $("trim").addEventListener("click", () => trim(false));

  function togglePause() { S.paused = !S.paused; $("pause").textContent = S.paused ? "▶" : "❚❚"; }
  $("pause").addEventListener("click", togglePause);

  // ---------------- numbers ----------------
  function fmtN(x, unit) {
    const a = Math.abs(x);
    if (a >= 1e6) return (x / 1e6).toFixed(2) + " M" + unit;
    if (a >= 1e4) return (x / 1e3).toFixed(1) + " k" + unit;
    if (a >= 1e3) return (x / 1e3).toFixed(2) + " k" + unit;
    return x.toFixed(a < 10 ? 2 : 0) + " " + unit;
  }
  const fmtArea = (v) => +v.toFixed(v < 100 ? 1 : 0);
  function renderNumbers() {
    const w = W.w;
    $("cl").textContent = w.CL.toFixed(3);
    $("cd").textContent = w.CD.toFixed(4);
    $("cm").textContent = w.CM.toFixed(3);
    $("eqL").innerHTML = `${fmtN(W.L, "N")} = ${fmtN(W.q, "Pa")} × ${fmtArea(S.area)} m² × <span class="c-l">${w.CL.toFixed(3)}</span>`;
    $("eqD").innerHTML = `${fmtN(W.D, "N")} = ${fmtN(W.q, "Pa")} × ${fmtArea(S.area)} m² × <span class="c-d">${w.CD.toFixed(4)}</span>`;
    $("eqM").innerHTML = `${fmtN(W.M, "N·m")} = ${fmtN(W.q, "Pa")} × ${fmtArea(S.area)} m² × ${S.c.toFixed(2)} m × <span class="c-m">${w.CM.toFixed(3)}</span>`;
    $("eqQ").innerHTML = `${fmtN(W.q, "Pa")} = ½ × ${W.at.rho.toFixed(3)} kg/m³ × (${S.V} m/s)²`;
    $("n-rho").textContent = `Air density ρ = ${W.at.rho.toFixed(3)} kg/m³, ${(W.at.T - 273.15).toFixed(0)} °C`;
    $("n-span").textContent = `Span ${W.span.toFixed(1)} m, aspect ratio ${W.AR.toFixed(1)}`;
    const LD = w.CL / w.CD, lw = W.LW;
    const st = [
      ["Lift ÷ weight", `<span style="color:${Math.abs(lw - 1) < 0.03 ? "var(--accent-2, #0f766e)" : lw < 1 ? "var(--warn)" : "inherit"}">${(lw * 100).toFixed(0)}%</span>`],
      ["C<sub>L</sub> to fly level", W.CLreq.toFixed(2)],
      ["L / D", isFinite(LD) ? LD.toFixed(1) : "—"],
      ["Stalls at", `${(stallAngle() ?? 0).toFixed(1)}° · C<sub>L</sub> ${maxCL().toFixed(2)}`],
      ["Reynolds no.", W.Re >= 1e6 ? (W.Re / 1e6).toFixed(1) + " M" : (W.Re / 1e3).toFixed(0) + " k"],
      ["Mach no.", W.Mach.toFixed(2)],
      ["Zero lift at", (model.alpha0 / DEG).toFixed(1) + "°"],
    ];
    if (S.finite) st.push(["Effective α", (w.aEff / DEG).toFixed(1) + "°"], ["Induced drag", (w.CDi / Math.max(w.CD, 1e-9) * 100).toFixed(0) + "% of D"]);
    $("stats").innerHTML = st.map(([k, n]) => `<div class="card stat"><div class="k">${k}</div><div class="n">${n}</div></div>`).join("");
    const a = curAc();
    const pills = [];
    if (a) pills.push(`<span class="pill">${a.name}${S.detent ? ` · flaps ${S.detent}` : ""}</span>`);
    pills.push(`<span class="pill">${sectionName()}</span>`);
    if (w.sig > 0.5) pills.push(`<span class="pill stall">Stalled: flow has separated</span>`);
    else if (W.sep > 0.06) pills.push(`<span class="pill stall">Near stall</span>`);
    if (W.Mach > 0.7) pills.push(`<span class="pill">Mach ${W.Mach.toFixed(2)}: shock waves not modelled</span>`);
    else if (W.Mach > 0.3) pills.push(`<span class="pill">Mach ${W.Mach.toFixed(2)}: compressibility correction on</span>`);
    $("hud").innerHTML = pills.join("");
  }

  // ---------------- charts ----------------
  function getCurves() {
    if (curves) return curves;
    const a = [], cl = [], cd = [], cm = [], inv = [], ld = [];
    for (let d = -20; d <= 30.001; d += 0.25) {
      const w = model.wing(d * DEG);
      a.push(d); cl.push(w.CL); cd.push(w.CD); cm.push(w.CM); inv.push(0.9 * model.ClInv(d * DEG) * model.pg); ld.push(w.CL / w.CD);
    }
    curves = { a, cl, cd, cm, inv, ld };
    return curves;
  }
  function stallAngle() { const c = getCurves(); let b = 0; c.cl.forEach((v, i) => { if (v > c.cl[b]) b = i; }); return c.a[b]; }
  function maxCL() { return Math.max(...getCurves().cl); }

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
    let series = [], xLabel = "α (degrees)", yLabel, curX, curY, xr, yr, note = "", hline = null;
    const wcur = W.w;
    if (k === "cp") {
      xLabel = "x / c"; yLabel = "−Cp";
      // contiguous runs of panels on the same body and the same side
      let run = null, all = [];
      for (let i = 0; i < sol.N; i++) {
        const upper = sol.cs[i] > 0, v = -cpVis(i);
        all.push(v);
        if (!run || run.body !== sol.pb[i] || run.upper !== upper) {
          run = { body: sol.pb[i], upper, pts: [] };
          series.push({ pts: run.pts, color: upper ? C.lift : C.drag, w: 2, run });
        }
        run.pts.push([sol.xc[i], v]);
      }
      const bb = sol.bbox;
      xr = [Math.min(0, bb[0]) - 0.02, Math.max(1, bb[1]) + 0.02];
      yr = [Math.min(-1, Math.min(...all)), Math.max(1, Math.max(...all))];
      note = "Pressure along each element. Up is suction. The area between the curves is the lift." + (sol.bodies.length > 1 ? " Each element has its own suction peak: the slots let every element start a fresh boundary layer." : "");
    } else if (k === "polar") {
      xLabel = "C_D"; yLabel = "C_L";
      series = [{ pts: c.cd.map((d, i) => [d, c.cl[i]]), color: C.lift, w: 2.2 }];
      xr = [0, Math.min(0.6, Math.max(...c.cd) * 1.05)]; yr = rangeOf(c.cl, 0.15);
      curX = wcur.CD; curY = wcur.CL;
      let bi = 0; c.ld.forEach((v, i) => { if (v > c.ld[bi]) bi = i; });
      series.push({ pts: [[0, 0], [c.cd[bi] * 2, c.cl[bi] * 2]], color: C["ink-faint"], w: 1, dash: [4, 4] });
      note = `Each point is one angle of attack. The dashed line touches the curve at the best L/D (${c.ld[bi].toFixed(0)} at ${c.a[bi].toFixed(1)}°).`;
    } else {
      xr = [-20, 30];
      const pick = { cl: [c.cl, C.lift, "C_L"], cd: [c.cd, C.drag, "C_D"], cm: [c.cm, C.moment, "C_M"], ld: [c.ld, C.ink, "L / D"] }[k];
      yLabel = pick[2];
      series = [{ pts: c.a.map((x, i) => [x, pick[0][i]]), color: pick[1], w: 2.4 }];
      yr = rangeOf(pick[0], 0.12);
      if (k === "cl") {
        series.unshift({ pts: c.a.map((x, i) => [x, c.inv[i]]), color: C["ink-faint"], w: 1.2, dash: [5, 4] });
        hline = { y: W.CLreq, label: "needed to hold the weight" };
        yr[1] = Math.max(yr[1], W.CLreq + 0.2);
        note = "Dashed: ideal (frictionless) flow, which never stalls. Solid: with the boundary layer and stall. Orange line: the C_L needed for level flight.";
      }
      if (k === "cd") { yr[0] = 0; note = "Drag = skin friction + pressure drag" + (hlActive() ? " + flap and slat drag" : "") + (S.finite ? " + induced drag from the wingtips." : "."); }
      if (k === "cm") note = "Pitching moment about the quarter chord. Camber and flaps pitch the nose down (negative).";
      if (k === "ld") { yr = rangeOf(pick[0].map(v => clamp(v, -200, 200)), 0.1); note = "Lift per unit of drag. Gliders fly near the peak. Flaps lower it: good for steep approaches."; }
      curX = S.alpha; curY = { cl: wcur.CL, cd: wcur.CD, cm: wcur.CM, ld: wcur.CL / wcur.CD }[k];
      note += " Drag the chart to change α.";
    }
    $("chartnote").textContent = note.replace(/C_L/g, "CL");
    const X = (x) => pad.l + (x - xr[0]) / (xr[1] - xr[0]) * (w - pad.l - pad.r);
    const Y = (y) => h - pad.b - (y - yr[0]) / (yr[1] - yr[0]) * (h - pad.t - pad.b);
    chartMap = { X, Y, xr, pad, w, h, k };
    g.font = "11px Inter, system-ui, sans-serif"; g.fillStyle = C["ink-faint"]; g.strokeStyle = C.edge; g.lineWidth = 1;
    const tx = ticks(xr[0], xr[1], 8), ty = ticks(yr[0], yr[1], 6);
    g.textAlign = "center"; g.textBaseline = "top";
    for (const t of tx) { g.beginPath(); g.moveTo(X(t), pad.t); g.lineTo(X(t), h - pad.b); g.stroke(); g.fillText(fmtTick(t), X(t), h - pad.b + 5); }
    g.textAlign = "right"; g.textBaseline = "middle";
    for (const t of ty) { g.beginPath(); g.moveTo(pad.l, Y(t)); g.lineTo(w - pad.r, Y(t)); g.stroke(); g.fillText(fmtTick(t), pad.l - 6, Y(t)); }
    g.strokeStyle = C["ink-faint"]; g.lineWidth = 1.2;
    if (yr[0] < 0 && yr[1] > 0) { g.beginPath(); g.moveTo(pad.l, Y(0)); g.lineTo(w - pad.r, Y(0)); g.stroke(); }
    if (xr[0] < 0 && xr[1] > 0) { g.beginPath(); g.moveTo(X(0), pad.t); g.lineTo(X(0), h - pad.b); g.stroke(); }
    g.fillStyle = C["ink-dim"]; g.textAlign = "center"; g.textBaseline = "bottom"; g.font = "12px Inter, system-ui, sans-serif";
    g.fillText(xLabel.replace("_", ""), (pad.l + w - pad.r) / 2, h - 1);
    g.save(); g.translate(13, (pad.t + h - pad.b) / 2); g.rotate(-Math.PI / 2); g.textBaseline = "middle"; g.fillText(yLabel.replace("_", ""), 0, 0); g.restore();
    g.save(); g.beginPath(); g.rect(pad.l, pad.t, w - pad.l - pad.r, h - pad.t - pad.b); g.clip();
    if (hline && isFinite(hline.y)) {
      g.strokeStyle = C.hot; g.setLineDash([6, 4]); g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(pad.l, Y(hline.y)); g.lineTo(w - pad.r, Y(hline.y)); g.stroke(); g.setLineDash([]);
      g.fillStyle = C.hot; g.font = "11px Inter, system-ui, sans-serif"; g.textAlign = "left"; g.textBaseline = "bottom";
      g.fillText(hline.label, pad.l + 6, Y(hline.y) - 3);
    }
    for (const s of series) {
      g.strokeStyle = s.color; g.lineWidth = s.w; g.setLineDash(s.dash || []); g.lineJoin = "round";
      g.beginPath();
      s.pts.forEach(([x, y], i) => { if (i === 0) g.moveTo(X(x), Y(y)); else g.lineTo(X(x), Y(y)); });
      g.stroke();
    }
    g.setLineDash([]);
    if (k === "cp") {
      g.font = "12px Inter, system-ui, sans-serif"; g.textAlign = "right"; g.textBaseline = "top";
      g.fillStyle = C.lift; g.fillText("upper surfaces", w - pad.r - 6, pad.t + 4);
      g.fillStyle = C.drag; g.fillText("lower surfaces", w - pad.r - 6, pad.t + 20);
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
    if (!r.width || !sol) return;
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const bb = sol.bbox, x0 = Math.min(0, bb[0]), x1 = Math.max(1, bb[1]);
    const s = Math.min((r.width - 16) / (x1 - x0), (r.height - 8) / Math.max(0.2, bb[3] - bb[2]));
    const X = x => 8 + (x - x0) * s, Y = y => r.height / 2 - (y - (bb[2] + bb[3]) / 2) * s;
    for (const b of sol.bodies) {
      g.beginPath();
      b.X.forEach((x, i) => { if (i === 0) g.moveTo(X(x), Y(b.Y[i])); else g.lineTo(X(x), Y(b.Y[i])); });
      g.closePath(); g.fillStyle = C.wing; g.fill(); g.strokeStyle = C["wing-edge"]; g.lineWidth = 1; g.stroke();
    }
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
  shows.a();
  $("gap").checked = S.slatGap; $("ftype").value = S.flapType;
  sec = A.makeSection(spec());
  syncShapeInputs();
  sol = A.solve(A.buildBodies(sec, hl(), PANELS));
  clean = hlActive() ? A.solve([A.cleanBody(sec, PANELS)]) : sol;
  rebuildModel();
  renderAcNote();
  if (hlActive()) $("hint").textContent = "Drag anywhere on the wing to set the angle of attack α. The shape handles hide while the flaps or slats are out.";
  setFrame();
  new ResizeObserver(() => { resize(); drawShapeThumb(); }).observe(cv);
  resize();
  drawShapeThumb();
  requestGrid();
  requestAnimationFrame(frame);
})();
