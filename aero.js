// Aerodynamics for a 2D wing section, with optional slat and flap.
//
// Inviscid part: a linear-strength vortex panel method (Kuethe & Chow), extended
// to several bodies (slat, main wing, flap), with a Kutta condition at each
// trailing edge. Everything is in "body" coordinates: the clean section's
// leading edge at (0,0), trailing edge at (1,0), chord = 1, freestream speed = 1.
// Potential flow is linear, so two solves (freestream along x, and along y) give
// every angle of attack as cos(a) * case0 + sin(a) * case90.
//
// Viscous part: an empirical model on top (lift-curve slope loss, stall,
// skin friction, form drag, flap and slat increments, post-stall flat-plate
// behaviour, finite-wing induced drag, Prandtl-Glauert compressibility).

(function (root) {
  "use strict";
  const DEG = Math.PI / 180;
  const smooth = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

  // ---------- sections ----------

  // NACA 4-digit (kept for reference / tests). Nodes clockwise TE -> lower -> LE -> upper -> TE.
  function naca4(m, p, t, n) {
    const sec = makeSection({ kind: "naca", m, p, t });
    return Object.assign(cleanBody(sec, n || 60), { m, p, t });
  }

  function nacaCamber(m, p, x) {
    p = Math.min(0.9, Math.max(0.1, p));
    if (x < p) return m / (p * p) * (2 * p * x - x * x);
    return m / ((1 - p) * (1 - p)) * ((1 - 2 * p) + 2 * p * x - x * x);
  }
  function nacaThick(t, x) {
    return 5 * t * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x * x * x * x);
  }

  // natural cubic spline through (xs, ys), xs increasing
  function spline(xs, ys) {
    const n = xs.length, h = [], al = [0], l = [1], mu = [0], z = [0], c = new Array(n).fill(0), b = [], d = [];
    for (let i = 0; i < n - 1; i++) h.push(xs[i + 1] - xs[i]);
    for (let i = 1; i < n - 1; i++) al.push(3 / h[i] * (ys[i + 1] - ys[i]) - 3 / h[i - 1] * (ys[i] - ys[i - 1]));
    for (let i = 1; i < n - 1; i++) {
      l[i] = 2 * (xs[i + 1] - xs[i - 1]) - h[i - 1] * mu[i - 1];
      mu[i] = h[i] / l[i]; z[i] = (al[i] - h[i - 1] * z[i - 1]) / l[i];
    }
    for (let j = n - 2; j >= 0; j--) {
      c[j] = z[j] - mu[j] * c[j + 1];
      b[j] = (ys[j + 1] - ys[j]) / h[j] - h[j] * (c[j + 1] + 2 * c[j]) / 3;
      d[j] = (c[j + 1] - c[j]) / (3 * h[j]);
    }
    return (x) => {
      let lo = 0, hi = n - 2;
      if (x <= xs[0]) lo = 0; else if (x >= xs[n - 1]) lo = n - 2;
      else { while (hi - lo > 0) { const mid = (lo + hi + 1) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid - 1; } }
      const dx = x - xs[lo];
      return ys[lo] + dx * (b[lo] + dx * (c[lo] + dx * d[lo]));
    };
  }

  // Parse Selig-order coordinates into upper/lower functions, normalised so the
  // leading edge is (0,0) and the trailing edge (1,0).
  function parseData(xy) {
    const P = [];
    for (let i = 0; i < xy.length; i += 2) P.push([xy[i], xy[i + 1]]);
    let iLE = 0;
    for (let i = 1; i < P.length; i++) if (P[i][0] < P[iLE][0]) iLE = i;
    let up = P.slice(0, iLE + 1).reverse(), lo = P.slice(iLE);
    const le = P[iLE];
    const teX = Math.max(up[up.length - 1][0], lo[lo.length - 1][0]);
    const teY = 0.5 * (up[up.length - 1][1] + lo[lo.length - 1][1]);
    const ch = teX - le[0], ang = Math.atan2(teY - le[1], ch);
    const norm = (p) => {
      const dx = p[0] - le[0], dy = p[1] - le[1];
      const c = Math.cos(-ang), s = Math.sin(-ang), L = Math.hypot(ch, teY - le[1]);
      return [(dx * c - dy * s) / L, (dx * s + dy * c) / L];
    };
    up = up.map(norm); lo = lo.map(norm);
    // close the trailing edge by shearing each surface
    const fix = (pts) => {
      const yTE = pts[pts.length - 1][1], xTE = pts[pts.length - 1][0];
      return pts.map(([x, y]) => [x / xTE, y - yTE * x / xTE]);
    };
    up = fix(up); lo = fix(lo);
    // spline in u = sqrt(x), which straightens out the round nose
    const mk = (pts) => {
      const us = [], ys = [];
      for (const [x, y] of pts) { const u = Math.sqrt(Math.max(0, x)); if (!us.length || u > us[us.length - 1] + 1e-6) { us.push(u); ys.push(y); } }
      const f = spline(us, ys);
      return (x) => f(Math.sqrt(Math.max(0, Math.min(1, x))));
    };
    return { U: mk(up), L: mk(lo) };
  }

  const NS = 240;
  const XS = (() => { const a = new Float64Array(NS + 1); for (let i = 0; i <= NS; i++) a[i] = 0.5 * (1 - Math.cos(Math.PI * i / NS)); return a; })();
  function interp(ys, x) {
    if (x <= 0) return ys[0];
    if (x >= 1) return ys[NS];
    // invert the cosine spacing
    const f = Math.acos(1 - 2 * x) / Math.PI * NS;
    let i = Math.min(NS - 1, Math.floor(f));
    while (i > 0 && XS[i] > x) i--;
    while (i < NS - 1 && XS[i + 1] < x) i++;
    const t = (x - XS[i]) / (XS[i + 1] - XS[i]);
    return ys[i] + t * (ys[i + 1] - ys[i]);
  }

  // spec: { kind: "naca", m, p, t } or { kind: "data", id, m, t } (m, t = wanted max camber/thickness; omit to keep the original)
  function makeSection(spec) {
    const yu = new Float64Array(NS + 1), yl = new Float64Array(NS + 1);
    let base = null, p = 0.4;
    if (spec.kind === "data") {
      const D = (root.AIRFOIL_DATA || globalThis.AIRFOIL_DATA || {})[spec.id];
      const f = parseData(D.xy);
      for (let i = 0; i <= NS; i++) { yu[i] = f.U(XS[i]); yl[i] = f.L(XS[i]); }
      base = { name: D.name };
    } else {
      p = spec.p;
      for (let i = 0; i <= NS; i++) {
        const c = nacaCamber(spec.m, spec.p, XS[i]), h = nacaThick(spec.t, XS[i]);
        yu[i] = c + h; yl[i] = c - h;
      }
    }
    yu[0] = yl[0] = 0; yu[NS] = yl[NS] = 0;
    // camber & thickness
    const yc = new Float64Array(NS + 1), yt = new Float64Array(NS + 1);
    let tMax = 0, mMax = 0, pAt = 0.4;
    for (let i = 0; i <= NS; i++) {
      yc[i] = 0.5 * (yu[i] + yl[i]); yt[i] = 0.5 * (yu[i] - yl[i]);
      if (2 * yt[i] > tMax) tMax = 2 * yt[i];
      if (Math.abs(yc[i]) > Math.abs(mMax)) { mMax = yc[i]; pAt = XS[i]; }
    }
    if (spec.kind === "data") {
      // let the user re-scale thickness and add camber
      const tWant = spec.t ?? tMax, mWant = spec.m ?? mMax;
      const sc = tWant / tMax, pc = Math.min(0.6, Math.max(0.25, pAt || 0.4)), dm = mWant - mMax;
      for (let i = 0; i <= NS; i++) {
        yt[i] *= sc; yc[i] += dm * nacaCamber(1, pc, XS[i]);
        yu[i] = yc[i] + yt[i]; yl[i] = yc[i] - yt[i];
      }
      base.t0 = tMax; base.m0 = mMax; base.p0 = pAt;
      tMax = tWant; mMax = mWant; p = pAt;
    }
    return {
      spec, name: base ? base.name : null, base,
      t: tMax, m: mMax, p: spec.kind === "naca" ? spec.p : p,
      U: (x) => interp(yu, x), L: (x) => interp(yl, x), C: (x) => interp(yc, x),
      yu, yl, yc, xs: XS,
    };
  }

  // ---------- point helpers ----------

  function cosRange(a, b, n, mode) { // n+1 points from a to b
    const out = [];
    for (let i = 0; i <= n; i++) {
      let f = i / n;
      if (mode === "both") f = 0.5 * (1 - Math.cos(Math.PI * f));
      else if (mode === "start") f = 1 - Math.cos(0.5 * Math.PI * f);
      else if (mode === "end") f = Math.sin(0.5 * Math.PI * f);
      out.push(a + (b - a) * f);
    }
    return out;
  }
  function push(arr, pts) {
    for (const p of pts) {
      const q = arr[arr.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) arr.push(p);
    }
  }
  function rotPts(pts, cx, cy, ang) {
    const c = Math.cos(ang), s = Math.sin(ang);
    return pts.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
  }
  function bezier(P0, P1, P2, P3, n) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push([
        u * u * u * P0[0] + 3 * u * u * t * P1[0] + 3 * u * t * t * P2[0] + t * t * t * P3[0],
        u * u * u * P0[1] + 3 * u * u * t * P1[1] + 3 * u * t * t * P2[1] + t * t * t * P3[1],
      ]);
    }
    return out;
  }
  function polyArrays(pts) { return { X: pts.map(p => p[0]), Y: pts.map(p => p[1]) }; }

  function pointInPoly(X, Y, x, y) {
    let inside = false;
    for (let i = 0, j = X.length - 1; i < X.length; j = i++) {
      if (((Y[i] > y) !== (Y[j] > y)) && (x < (X[j] - X[i]) * (y - Y[i]) / (Y[j] - Y[i]) + X[i])) inside = !inside;
    }
    return inside;
  }
  function distToPoly(X, Y, x, y) { // squared
    let best = Infinity;
    for (let i = 0; i < X.length - 1; i++) {
      const ax = X[i], ay = Y[i], vx = X[i + 1] - ax, vy = Y[i + 1] - ay;
      let t = ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + t * vx - x, ey = ay + t * vy - y, d = ex * ex + ey * ey;
      if (d < best) best = d;
    }
    return best;
  }


  // Redistribute n panels round a closed contour: denser where it curves and at the
  // trailing edge, with panel sizes that change gradually. Linear-vortex panels lose
  // accuracy when neighbouring panels differ a lot in size.
  function refine(pts, n) {
    const s = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const T = s[s.length - 1], M = 1200;
    const at = (t) => {
      let lo = 0, hi = s.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid] > t) hi = mid; else lo = mid; }
      const f = (t - s[lo]) / ((s[lo + 1] - s[lo]) || 1);
      return [pts[lo][0] + f * (pts[lo + 1][0] - pts[lo][0]), pts[lo][1] + f * (pts[lo + 1][1] - pts[lo][1])];
    };
    const D = [];
    for (let k = 0; k <= M; k++) D.push(at(T * k / M));
    const ds = T / M, rho = new Float64Array(M + 1);
    for (let k = 1; k < M; k++) {
      const a1 = Math.atan2(D[k][1] - D[k - 1][1], D[k][0] - D[k - 1][0]);
      const a2 = Math.atan2(D[k + 1][1] - D[k][1], D[k + 1][0] - D[k][0]);
      let da = Math.abs(a2 - a1); if (da > Math.PI) da = 2 * Math.PI - da;
      rho[k] = Math.sqrt(da / ds);
    }
    // smooth the density so panel sizes vary gently
    let r = rho;
    for (let pass = 0; pass < 3; pass++) {
      const o = new Float64Array(M + 1), W = 12;
      for (let k = 0; k <= M; k++) {
        let sum = 0, w = 0;
        for (let j = Math.max(0, k - W); j <= Math.min(M, k + W); j++) { sum += r[j]; w++; }
        o[k] = sum / w;
      }
      r = o;
    }
    const cum = [0];
    for (let k = 0; k <= M; k++) {
      const t = k * ds, te = Math.exp(-t / 0.03) + Math.exp(-(T - t) / 0.03);
      const d = 1 / T + 0.55 * r[k] + 6 * te;
      if (k > 0) cum.push(cum[k - 1] + 0.5 * (d + dPrev) * ds);
      var dPrev = d;
    }
    const tot = cum[M], out = [pts[0]];
    let j = 0;
    for (let i = 1; i < n; i++) {
      const target = tot * i / n;
      while (j < M - 1 && cum[j + 1] < target) j++;
      const f = (target - cum[j]) / ((cum[j + 1] - cum[j]) || 1);
      out.push(at((j + f) * ds));
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  // ---------- bodies (clean, or with slat and flap) ----------

  function cleanBody(sec, n) {
    const pts = [];
    for (const x of cosRange(1, 0, n, "both")) pts.push([x, sec.L(x)]);
    for (const x of cosRange(0, 1, n, "both").slice(1)) pts.push([x, sec.U(x)]);
    pts[0] = [1, 0]; pts[pts.length - 1] = [1, 0];
    return polyArrays(pts);
  }

  // Bend points about a hinge, blending the rotation in over a short distance
  // so the surface stays smooth (a plain flap, or a drooped leading edge).
  function bend(pts, hx, hy, ang, aft) {
    return pts.map(([x, y]) => {
      const bw = aft ? 0.05 : 0.1;
      const w = aft ? smooth((x - (hx - bw / 2)) / bw) : smooth(((hx + bw / 2) - x) / bw);
      if (w <= 0) return [x, y];
      const a = ang * w, c = Math.cos(a), s = Math.sin(a);
      return [hx + (x - hx) * c - (y - hy) * s, hy + (x - hx) * s + (y - hy) * c];
    });
  }

  // hl: { slat (deg), slatGap (bool), flap (deg), flapType ("slotted"|"plain"), cs, cf, fowler }
  function buildBodies(sec, hl, n) {
    n = n || 55;
    hl = hl || {};
    const slat = hl.slat || 0, flap = hl.flap || 0;
    const gappedSlat = slat > 0.05 && hl.slatGap;
    const slottedFlap = flap > 0.05 && (hl.flapType || "slotted") === "slotted";
    if (!gappedSlat && !slottedFlap) {
      let b = cleanBody(sec, n);
      let pts = b.X.map((x, i) => [x, b.Y[i]]);
      if (slat > 0.05) pts = bend(pts, hl.cs || 0.15, sec.C(hl.cs || 0.15), slat * DEG, false);
      if (flap > 0.05) { const hx = 1 - (hl.cf || 0.25); pts = bend(pts, hx, sec.C(hx), -flap * DEG, true); }
      return [Object.assign(polyArrays(pts), { kind: "main" })];
    }
    const U = sec.U, L = sec.L, C = sec.C;
    const cs = hl.cs || 0.14, cf = hl.cf || 0.28;

    // --- flap (in its stowed position) and the cove it sits in ---
    let flapPts = null, cove = null, lip = null, xCoveEnd = 1;
    if (slottedFlap) {
      const xf = 1 - cf, d = U(xf) - L(xf);
      const xfu = xf + 0.08 * cf, xlip = xf + 0.5 * cf;
      const g0 = 0.004, sh0 = 0.36 * (U(xfu) - L(xfu));
      const sh = (x) => x <= xlip ? g0 + sh0 * Math.pow(1 - (x - xfu) / (xlip - xfu), 2) : g0 * (1 - smooth((x - xlip) / 0.06));
      const FU = (x) => U(x) - sh(x);
      const Pu = [xfu, FU(xfu)], Pl = [xf, L(xf)];
      const nose = bezier(Pl, [xf - 0.42 * d, Pl[1] + 0.12 * d], [xf - 0.22 * d, Pu[1]], Pu, 18);
      flapPts = [];
      for (const x of cosRange(1, xf, 26, "both")) flapPts.push([x, L(x)]);
      push(flapPts, nose);
      push(flapPts, cosRange(xfu, 1, 28, "both").map(x => [x, FU(x)]));
      flapPts[0] = [1, 0]; flapPts[flapPts.length - 1] = [1, 0];
      flapPts = refine(flapPts, 80);
      // cove: the flap's nose and upper surface under the shroud, pushed out by g0
      const Cf = [xf + 0.25 * cf, C(xf + 0.25 * cf)];
      const raw = nose.concat(cosRange(xfu, xlip, 16, "none").slice(1).map(x => [x, FU(x)]));
      cove = raw.map(([x, y]) => { const dx = x - Cf[0], dy = y - Cf[1], r = Math.hypot(dx, dy); return [Cf[0] + dx * (1 + g0 / r), Cf[1] + dy * (1 + g0 / r)]; });
      while (cove.length > 2 && cove[0][1] < L(cove[0][0]) + 0.0015) cove.shift();
      lip = [xlip, U(xlip)];
      cove[cove.length - 1] = lip;
      xCoveEnd = cove[0][0];
    }

    // --- slat (stowed) and the main element's new nose ---
    let slatPts = null, mainNose = null, xa = 0;
    if (gappedSlat) {
      xa = 0.025;
      const Cc = [0.5 * cs, C(0.5 * cs)];
      const outer = [];
      for (const x of cosRange(xa, 0, 14, "end")) outer.push([x, L(x)]);
      push(outer, cosRange(0, cs, 24, "start").map(x => [x, U(x)]));
      // arc-length parameter
      const s = [0];
      for (let i = 1; i < outer.length; i++) s.push(s[i - 1] + Math.hypot(outer[i][0] - outer[i - 1][0], outer[i][1] - outer[i - 1][1]));
      const tot = s[s.length - 1], Tr = 0.42, g0 = 0.004;
      const inner = [], mn = [];
      outer.forEach(([x, y], i) => {
        const u = s[i] / tot, tau = Tr * Math.pow(1 - u, 0.75);
        const dx = x - Cc[0], dy = y - Cc[1], r = Math.hypot(dx, dy);
        inner.push([Cc[0] + dx * (1 - tau), Cc[1] + dy * (1 - tau)]);
        mn.push([Cc[0] + dx * (1 - tau - g0 / r), Cc[1] + dy * (1 - tau - g0 / r)]);
      });
      slatPts = [];
      push(slatPts, inner.slice().reverse()); // TE -> along the inner face to the bottom
      push(slatPts, outer);                    // bottom -> round the nose -> TE
      mainNose = mn;
      slatPts = refine(slatPts, 70);
    }

    // --- main element ---
    const main = [];
    const xLow = gappedSlat ? xa : 0;
    if (slottedFlap) {
      push(main, [lip]);
      push(main, cove.slice(0, -1).reverse());
    } else push(main, [[1, 0]]);
    const xStart = slottedFlap ? xCoveEnd : 1;
    push(main, cosRange(xStart, xLow, n, gappedSlat ? "start" : "both").map(x => [x, L(x)]));
    if (gappedSlat) push(main, mainNose);
    const xUp0 = gappedSlat ? cs + 0.015 : 0, xUp1 = slottedFlap ? lip[0] : 1;
    push(main, cosRange(xUp0, xUp1, n, gappedSlat ? "end" : "both").map(x => [x, U(x)]));
    if (slottedFlap) main[main.length - 1] = lip.slice(); else main[main.length - 1] = [1, 0];
    let mainB = refine(main, 2 * n + 40);
    if (!gappedSlat && slat > 0.05) mainB = bend(mainB, cs, C(cs), slat * DEG, false);
    const bodies = [];
    const M = Object.assign(polyArrays(mainB), { kind: "main" });

    // --- deploy: rotate, then slide along the track until there is a clean gap ---
    function deploy(pts, pivot, ang, dir, gap, tMin) {
      const r = rotPts(pts, pivot[0], pivot[1], ang);
      const ok = (t) => {
        const X = r.map(p => p[0] + dir[0] * t), Y = r.map(p => p[1] + dir[1] * t);
        for (let i = 0; i < X.length; i++) {
          if (pointInPoly(M.X, M.Y, X[i], Y[i])) return false;
          if (distToPoly(M.X, M.Y, X[i], Y[i]) < gap * gap) return false;
        }
        for (let i = 0; i < M.X.length; i++) {
          if (pointInPoly(X, Y, M.X[i], M.Y[i])) return false;
          if (distToPoly(X, Y, M.X[i], M.Y[i]) < gap * gap) return false;
        }
        return true;
      };
      let t = tMin;
      while (t < 0.4 && !ok(t)) t += 0.002;
      return r.map(p => [p[0] + dir[0] * t, p[1] + dir[1] * t]);
    }

    if (gappedSlat) {
      // slats run on curved tracks centred below and behind the leading edge
      const d = deploy(slatPts, [cs * 1.15, -0.1], slat * DEG, [-0.93, -0.37], 0.016, 0);
      bodies.push(Object.assign(polyArrays(d), { kind: "slat" }));
    }
    bodies.push(M);
    if (slottedFlap) {
      const Pu = flapPts.find(p => p[0] > 1 - cf + 0.05 * cf && p[1] > sec.C(p[0])) || flapPts[0];
      const a = -10 * DEG, dir = [Math.cos(a), Math.sin(a)], pivot = [1 - cf + 0.1 * cf, Pu[1]];
      // Fowler motion: slide aft until the flap's nose sits just under the shroud lip
      // (a long overlap would leave a narrow channel that over-speeds the flow).
      const r = rotPts(flapPts, pivot[0], pivot[1], -flap * DEG);
      const noseX = Math.min(...r.map(p => p[0]));
      const ovl = 0.015 + 0.01 * (1 - Math.min(1, flap / 30));
      const tLip = Math.max(0, (lip[0] - ovl - noseX) / dir[0]);
      const tMin = Math.max(tLip, (hl.fowler ?? 0.25) * cf * Math.min(1, flap / 30));
      const d = deploy(flapPts, pivot, -flap * DEG, dir, 0.015, tMin);
      bodies.push(Object.assign(polyArrays(d), { kind: "flap" }));
    }
    return bodies;
  }

  // ---------- linear algebra ----------

  function luSolve2(A, b1, b2) {
    const n = b1.length;
    const M = A.map(r => Float64Array.from(r));
    const x1 = b1.slice(), x2 = b2.slice();
    for (let k = 0; k < n; k++) {
      let piv = k, best = Math.abs(M[k][k]);
      for (let i = k + 1; i < n; i++) { const v = Math.abs(M[i][k]); if (v > best) { best = v; piv = i; } }
      if (piv !== k) { [M[k], M[piv]] = [M[piv], M[k]]; [x1[k], x1[piv]] = [x1[piv], x1[k]]; [x2[k], x2[piv]] = [x2[piv], x2[k]]; }
      const d = M[k][k], Rk = M[k];
      for (let i = k + 1; i < n; i++) {
        const Ri = M[i], f = Ri[k] / d;
        if (f === 0) continue;
        for (let j = k; j < n; j++) Ri[j] -= f * Rk[j];
        x1[i] -= f * x1[k]; x2[i] -= f * x2[k];
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      let s1 = x1[i], s2 = x2[i];
      const R = M[i];
      for (let j = i + 1; j < n; j++) { s1 -= R[j] * x1[j]; s2 -= R[j] * x2[j]; }
      x1[i] = s1 / R[i]; x2[i] = s2 / R[i];
    }
    return [x1, x2];
  }

  // ---------- panel method ----------

  function influence(x, y, Xj, Yj, cj, sj, Sj, thi, thj, out) {
    const dx = x - Xj, dy = y - Yj;
    const A = -dx * cj - dy * sj;
    const B = Math.max(dx * dx + dy * dy, 1e-14);
    const C = Math.sin(thi - thj), D = Math.cos(thi - thj);
    const E = dx * sj - dy * cj;
    const F = Math.log(Math.max(1 + Sj * (Sj + 2 * A) / B, 1e-14));
    const G = Math.atan2(E * Sj, B + A * Sj);
    const a2 = thi - 2 * thj;
    const P = dx * Math.sin(a2) + dy * Math.cos(a2);
    const Q = dx * Math.cos(a2) - dy * Math.sin(a2);
    const CN2 = D + 0.5 * Q * F / Sj - (A * C + D * E) * G / Sj;
    const CN1 = 0.5 * D * F + C * G - CN2;
    const CT2 = C + 0.5 * P * F / Sj + (A * D - C * E) * G / Sj;
    const CT1 = 0.5 * C * F - D * G - CT2;
    out[0] = CN1; out[1] = CN2; out[2] = CT1; out[3] = CT2;
  }
  const _o = [0, 0, 0, 0];
  function panelUV(x, y, Xj, Yj, cj, sj, Sj) {
    const dx = x - Xj, dy = y - Yj;
    const A = -dx * cj - dy * sj;
    const B = Math.max(dx * dx + dy * dy, 1e-14);
    const C = -sj, D = cj;
    const E = dx * sj - dy * cj;
    const F = Math.log(Math.max(1 + Sj * (Sj + 2 * A) / B, 1e-14));
    const G = Math.atan2(E * Sj, B + A * Sj);
    const s2 = 2 * sj * cj, c2 = cj * cj - sj * sj;
    const P = -dx * s2 + dy * c2;
    const Q = dx * c2 + dy * s2;
    const CN2 = D + 0.5 * Q * F / Sj - (A * C + D * E) * G / Sj;
    const CN1 = 0.5 * D * F + C * G - CN2;
    const CT2 = C + 0.5 * P * F / Sj + (A * D - C * E) * G / Sj;
    const CT1 = 0.5 * C * F - D * G - CT2;
    _o[0] = CN1; _o[1] = CN2; _o[2] = CT1; _o[3] = CT2;
    return _o;
  }

  // bodies: [{X, Y}] each closed (first node == last node), clockwise.
  function solve(bodiesOrGeom) {
    const bodies = Array.isArray(bodiesOrGeom) ? bodiesOrGeom : [bodiesOrGeom];
    let N = 0, NG = 0;
    for (const b of bodies) { N += b.X.length - 1; NG += b.X.length; }
    const PX = new Float64Array(N), PY = new Float64Array(N), xc = new Float64Array(N), yc = new Float64Array(N),
      S = new Float64Array(N), th = new Float64Array(N), cs = new Float64Array(N), sn = new Float64Array(N),
      ia = new Int32Array(N), ib = new Int32Array(N), pb = new Int32Array(N);
    const kutta = [];
    let p = 0, g = 0;
    bodies.forEach((b, k) => {
      const n = b.X.length - 1;
      kutta.push([g, g + n]);
      for (let j = 0; j < n; j++, p++) {
        PX[p] = b.X[j]; PY[p] = b.Y[j];
        xc[p] = 0.5 * (b.X[j] + b.X[j + 1]); yc[p] = 0.5 * (b.Y[j] + b.Y[j + 1]);
        const dx = b.X[j + 1] - b.X[j], dy = b.Y[j + 1] - b.Y[j];
        S[p] = Math.hypot(dx, dy); th[p] = Math.atan2(dy, dx); cs[p] = Math.cos(th[p]); sn[p] = Math.sin(th[p]);
        ia[p] = g + j; ib[p] = g + j + 1; pb[p] = k;
      }
      g += n + 1;
    });
    const An = [], At = [];
    const o = [0, 0, 0, 0];
    for (let i = 0; i < N; i++) {
      const rn = new Float64Array(NG), rt = new Float64Array(NG);
      for (let j = 0; j < N; j++) {
        let CN1, CN2, CT1, CT2;
        if (i === j) { CN1 = -1; CN2 = 1; CT1 = Math.PI / 2; CT2 = Math.PI / 2; }
        else { influence(xc[i], yc[i], PX[j], PY[j], cs[j], sn[j], S[j], th[i], th[j], o); CN1 = o[0]; CN2 = o[1]; CT1 = o[2]; CT2 = o[3]; }
        rn[ia[j]] += CN1; rn[ib[j]] += CN2; rt[ia[j]] += CT1; rt[ib[j]] += CT2;
      }
      An.push(rn); At.push(rt);
    }
    for (const [a, b] of kutta) { const r = new Float64Array(NG); r[a] = 1; r[b] = 1; An.push(r); }
    const b0 = new Array(NG).fill(0), b90 = new Array(NG).fill(0);
    for (let i = 0; i < N; i++) { b0[i] = sn[i]; b90[i] = -cs[i]; }
    const [g0, g90] = luSolve2(An, b0, b90);
    const Vt0 = new Float64Array(N), Vt90 = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let s0 = cs[i], s9 = sn[i];
      const r = At[i];
      for (let j = 0; j < NG; j++) { s0 += r[j] * g0[j]; s9 += r[j] * g90[j]; }
      Vt0[i] = s0; Vt90[i] = s9;
    }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const b of bodies) for (let i = 0; i < b.X.length; i++) {
      x0 = Math.min(x0, b.X[i]); x1 = Math.max(x1, b.X[i]); y0 = Math.min(y0, b.Y[i]); y1 = Math.max(y1, b.Y[i]);
    }
    const B0 = bodies[0];
    return {
      bodies, geom: B0, X: Float64Array.from(B0.X), Y: Float64Array.from(B0.Y),
      N, PX, PY, xc, yc, S, th, cs, sn, ia, ib, pb,
      g0: Float64Array.from(g0), g90: Float64Array.from(g90), Vt0, Vt90,
      bbox: [x0, x1, y0, y1],
    };
  }

  function insideAny(sol, x, y) {
    const b = sol.bbox;
    if (x < b[0] || x > b[1] || y < b[2] || y > b[3]) return false;
    for (const B of sol.bodies) if (pointInPoly(B.X, B.Y, x, y)) return true;
    return false;
  }
  function distAny(sol, x, y) {
    let d = Infinity;
    for (const B of sol.bodies) d = Math.min(d, distToPoly(B.X, B.Y, x, y));
    return d;
  }

  // Inviscid coefficients at angle alpha (radians). Cm about the quarter chord, nose-up positive.
  function inviscid(sol, alpha) {
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    let Cx = 0, Cy = 0, Cm = 0;
    const N = sol.N, cp = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const vt = ca * sol.Vt0[i] + sa * sol.Vt90[i];
      const Cp = 1 - vt * vt;
      cp[i] = Cp;
      const fx = Cp * sol.sn[i] * sol.S[i], fy = -Cp * sol.cs[i] * sol.S[i];
      Cx += fx; Cy += fy;
      Cm -= (sol.xc[i] - 0.25) * fy - sol.yc[i] * fx;
    }
    return { Cl: Cy * ca - Cx * sa, Cd: Cx * ca + Cy * sa, Cm, cp };
  }

  function velocityAt(sol, x, y, alpha) {
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    let u = ca, v = sa;
    const { N, PX, PY, ia, ib, g0, g90 } = sol;
    for (let j = 0; j < N; j++) {
      const r = panelUV(x, y, PX[j], PY[j], sol.cs[j], sol.sn[j], sol.S[j]);
      const gj = ca * g0[ia[j]] + sa * g90[ia[j]], gk = ca * g0[ib[j]] + sa * g90[ib[j]];
      u += r[2] * gj + r[3] * gk;
      v += r[0] * gj + r[1] * gk;
    }
    return [u, v];
  }

  // ---------- velocity field grid (body frame, stretched for resolution near the wing) ----------
  const GRID = { XC: 0.5, AX: 0.55, AY: 0.14, XMAX: 2.9, YMAX: 2.6 };

  function buildGrid(sol, nx, ny) {
    const { XC, AX, AY, XMAX, YMAX } = GRID;
    const xi0 = Math.asinh(-XMAX / AX), xi1 = Math.asinh(XMAX / AX);
    const et0 = Math.asinh(-YMAX / AY), et1 = Math.asinh(YMAX / AY);
    const n = nx * ny;
    const u0 = new Float32Array(n), v0 = new Float32Array(n), u9 = new Float32Array(n), v9 = new Float32Array(n);
    const flag = new Uint8Array(n); // 1 = near surface, 2 = inside
    const { N, PX, PY, ia, ib, g0, g90 } = sol;
    const bb = sol.bbox, m = 0.08;
    for (let j = 0; j < ny; j++) {
      const y = AY * Math.sinh(et0 + (et1 - et0) * j / (ny - 1));
      for (let i = 0; i < nx; i++) {
        const x = XC + AX * Math.sinh(xi0 + (xi1 - xi0) * i / (nx - 1));
        const k = j * nx + i;
        let a = 1, b = 0, c = 0, d = 1;
        if (x > bb[0] - m && x < bb[1] + m && y > bb[2] - m && y < bb[3] + m) {
          if (insideAny(sol, x, y)) { flag[k] = 2; continue; }
          if (distAny(sol, x, y) < 0.05 * 0.05) flag[k] = 1;
        }
        for (let p = 0; p < N; p++) {
          const r = panelUV(x, y, PX[p], PY[p], sol.cs[p], sol.sn[p], sol.S[p]);
          const ga = g0[ia[p]], gb = g0[ib[p]], ha = g90[ia[p]], hb = g90[ib[p]];
          a += r[2] * ga + r[3] * gb; b += r[0] * ga + r[1] * gb;
          c += r[2] * ha + r[3] * hb; d += r[0] * ha + r[1] * hb;
        }
        u0[k] = a; v0[k] = b; u9[k] = c; v9[k] = d;
      }
    }
    return { nx, ny, xi0, xi1, et0, et1, u0, v0, u9, v9, flag };
  }

  function sampleGrid(G, x, y, ca, sa, out) {
    const { XC, AX, AY } = GRID;
    const fi = (Math.asinh((x - XC) / AX) - G.xi0) / (G.xi1 - G.xi0) * (G.nx - 1);
    const fj = (Math.asinh(y / AY) - G.et0) / (G.et1 - G.et0) * (G.ny - 1);
    if (!(fi >= 0 && fj >= 0 && fi < G.nx - 1 && fj < G.ny - 1)) return null;
    const i = fi | 0, j = fj | 0, tx = fi - i, ty = fj - j;
    const k = j * G.nx + i, nx = G.nx;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    const f = G.flag;
    out[2] = f[k] | f[k + 1] | f[k + nx] | f[k + nx + 1];
    const U = (A) => A[k] * w00 + A[k + 1] * w10 + A[k + nx] * w01 + A[k + nx + 1] * w11;
    out[0] = ca * U(G.u0) + sa * U(G.u9);
    out[1] = ca * U(G.v0) + sa * U(G.v9);
    return out;
  }

  // ---------- viscous / empirical model ----------
  // opts: { Re, AR (0 = 2D), mach, t, m (clean section), dClmax, dCd }
  function makeModel(sol, opts) {
    const t = opts.t, m = opts.m, Re = opts.Re;
    // Lift is linear in (cos a, sin a); Cm is quadratic. Three solves pin both down.
    // With flaps/slats, only a fraction eta of the ideal-flow increment over the clean
    // section is realised (boundary layers on the flap; plain flaps separate early).
    const coefs = (s) => { const a = inviscid(s, 0), b = inviscid(s, Math.PI / 2), c = inviscid(s, Math.PI / 4); return [a.Cl, b.Cl, a.Cm, b.Cm, 2 * c.Cm - a.Cm - b.Cm]; };
    // flapSpan: share of the span that has flaps (they never run the full span on a real wing)
    const H = coefs(sol), Cn = opts.clean && opts.clean !== sol ? coefs(opts.clean) : H;
    const eta = (opts.eta ?? 1) * (opts.flapSpan ?? 1);
    const K = H.map((h, i) => Cn[i] + eta * (h - Cn[i]));
    // swept wings: only the flow across the leading edge counts, so the lift slope drops (≈ √cos(sweep) once
    // combined with the finite-span correction, close to the DATCOM/Helmbold formula)
    const cosL = Math.sqrt(Math.cos((opts.sweep || 0) * DEG));
    const i0 = { Cl: K[0], Cm: K[2] }, i90 = { Cl: K[1], Cm: K[3] }, mX = K[4];
    const ClInv = a => i0.Cl * Math.cos(a) + i90.Cl * Math.sin(a);
    const CmInv = a => { const c = Math.cos(a), s = Math.sin(a); return c * c * i0.Cm + s * s * i90.Cm + c * s * mX; };
    const alpha0 = -Math.atan2(i0.Cl, i90.Cl);
    const kSlope = 0.9;
    // high-lift increments: extra max lift and extra drag from slats and flaps
    const hl = opts.hl || {}, dCl0 = Math.max(0, i0.Cl - Cn[0]);
    const sl = hl.slat || 0, fl = hl.flap || 0, slotted = (hl.flapType || "slotted") === "slotted";
    const slatInc = sl > 0 ? (hl.slatGap ? 0.9 * Math.min(1, sl / 25) : 0.75 * Math.min(1, sl / 18)) * (opts.slatSpan ?? 1) : 0;
    const dClmax = 0.6 * dCl0 + slatInc;
    const dCd = (opts.flapSpan ?? 1) * (slotted ? 0.5 : 0.9) * (hl.cf || 0.25) * Math.pow(Math.sin(fl * DEG), 2) + (sl > 0 ? (hl.slatGap ? 0.006 : 0.003) * Math.min(1, sl / 25) : 0);
    const reF = Math.min(1, Math.max(0.55, 0.55 + 0.45 * (Math.log10(Re) - 4.7) / 1.8));
    let clMax = Math.max(0.6, Math.min(2.0, (0.55 + 8.5 * t - 14 * t * t + 6 * Math.max(0, m)) * reF));
    let clMin = Math.min(-0.6, Math.max(-2.0, -(0.55 + 8.5 * t - 14 * t * t + 6 * Math.max(0, -m)) * reF));
    clMax += dClmax * reF;
    const amp = kSlope * cosL * Math.hypot(i0.Cl, i90.Cl);
    const aStall = alpha0 + Math.asin(Math.min(0.99, clMax / amp));
    const aStallN = alpha0 - Math.asin(Math.min(0.99, -clMin / amp));
    const width = (1.4 + 20 * Math.max(0, t - 0.06)) * DEG;
    const cf = 0.074 / Math.pow(Math.max(Re, 1e4), 0.2);
    const cd0 = 2 * cf * (1 + 2 * t + 60 * Math.pow(t, 4)) + dCd;
    const clIdeal = 10 * m + dCl0;
    const AR = opts.AR, e = 0.9;
    // compressibility (Prandtl-Glauert), capped before the transonic range
    const M = Math.min(opts.mach || 0, 0.7), pg = 1 / Math.sqrt(1 - M * M);

    function soften(cl, lim) {
      const x = cl / lim;
      return x <= 0.85 ? cl : lim * (1 - 0.15 * Math.exp(-(x - 0.85) / 0.15));
    }
    function section(a) {
      const clLin = kSlope * cosL * ClInv(a);
      const clA = clLin >= 0 ? soften(clLin, clMax) : -soften(-clLin, -clMin);
      const clS = Math.sin(2 * a) * 0.95 + 0.35 * dCl0;
      const sp = 1 / (1 + Math.exp(-(a - aStall - 3 * width) / width));
      const sn = 1 / (1 + Math.exp((a - aStallN + 3 * width) / width));
      const sig = Math.min(1, sp + sn);
      const cl = (1 - sig) * clA + sig * clS;
      const cdA = cd0 + 0.007 * (clA - clIdeal) * (clA - clIdeal) / (1 + 0.4 * Math.abs(clA - clIdeal));
      const cdS = 1.9 * Math.sin(a) * Math.sin(a) + cd0;
      const cd = (1 - sig) * cdA + sig * Math.max(cdA, cdS);
      const cn = cl * Math.cos(a) + cd * Math.sin(a);
      const cmS = -cn * (0.15 + 0.1 * Math.abs(Math.sin(a)));
      const cm = (1 - sig) * CmInv(a) + sig * (cmS + 0.6 * i0.Cm);
      return { cl: cl * pg, cd, cm: cm * pg, sig, sigP: sp, sigN: sn };
    }
    function wing(a) {
      if (!AR) {
        const s = section(a);
        return { CL: s.cl, CD: s.cd, CDi: 0, CM: s.cm, sig: s.sig, sigP: s.sigP, sigN: s.sigN, aEff: a, cl2d: s.cl };
      }
      let ae = a, s;
      for (let it = 0; it < 30; it++) {
        s = section(ae);
        ae += 0.5 * ((a - s.cl / (Math.PI * e * AR)) - ae);
      }
      s = section(ae);
      const CDi = s.cl * s.cl / (Math.PI * e * AR);
      return { CL: s.cl, CD: s.cd + CDi, CDi, CM: s.cm, sig: s.sig, sigP: s.sigP, sigN: s.sigN, aEff: ae, cl2d: s.cl };
    }
    return { section, wing, ClInv, CmInv, alpha0, clMax, clMin, aStall, aStallN, cd0, pg, Cl0: i0.Cl, Cl0clean: Cn[0], dClmax };
  }

  function camberAt(m, p, x) { return nacaCamber(m, p, x); }

  const api = {
    naca4, camberAt, makeSection, buildBodies, cleanBody, solve, inviscid, velocityAt, buildGrid, sampleGrid,
    pointInPoly, distToPoly, insideAny, makeModel, GRID, DEG,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Aero = api;
})(typeof window !== "undefined" ? window : typeof self !== "undefined" ? self : this);
