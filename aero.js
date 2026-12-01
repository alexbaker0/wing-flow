// Aerodynamics for a 2D aerofoil.
//
// Inviscid part: a linear-strength vortex panel method (Kuethe & Chow) with the
// Kutta condition at the trailing edge. Everything is in "body" coordinates:
// leading edge at (0,0), trailing edge at (1,0), chord = 1, freestream speed = 1.
// Because potential flow is linear, we solve two cases once per shape
// (freestream along x, and along y) and get any angle of attack as
// cos(a) * case0 + sin(a) * case90. So changing the angle is free.
//
// Viscous part: an empirical model on top (lift-curve slope loss, stall,
// skin friction, form drag, post-stall flat-plate behaviour, finite-wing
// induced drag). The flow picture stays potential flow, with a turbulent
// separated wake drawn in once the wing stalls.

(function (root) {
  "use strict";

  // ---------- geometry ----------

  // NACA 4-digit section. m = max camber (fraction of chord, may be negative),
  // p = position of max camber (fraction), t = thickness (fraction).
  // Returns nodes ordered clockwise: TE -> lower surface -> LE -> upper -> TE.
  function naca4(m, p, t, n) {
    n = n || 60;
    p = Math.min(0.9, Math.max(0.1, p));
    const xs = [], yu = [], yl = [], xu = [], xl = [], yc = [];
    for (let i = 0; i <= n; i++) {
      const x = 0.5 * (1 - Math.cos(Math.PI * i / n));
      const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x +
        0.2843 * x * x * x - 0.1036 * x * x * x * x);
      let c, dc;
      if (x < p) { c = m / (p * p) * (2 * p * x - x * x); dc = 2 * m / (p * p) * (p - x); }
      else { c = m / ((1 - p) * (1 - p)) * ((1 - 2 * p) + 2 * p * x - x * x); dc = 2 * m / ((1 - p) * (1 - p)) * (p - x); }
      const th = Math.atan(dc);
      xs.push(x); yc.push(c);
      xu.push(x - yt * Math.sin(th)); yu.push(c + yt * Math.cos(th));
      xl.push(x + yt * Math.sin(th)); yl.push(c - yt * Math.cos(th));
    }
    const X = [], Y = [];
    for (let i = n; i >= 0; i--) { X.push(xl[i]); Y.push(yl[i]); }
    for (let i = 1; i <= n; i++) { X.push(xu[i]); Y.push(yu[i]); }
    // pin the trailing edge closed exactly
    X[0] = X[X.length - 1] = 1; Y[0] = Y[Y.length - 1] = 0;
    return { X, Y, camber: { x: xs, y: yc }, upper: { x: xu, y: yu }, lower: { x: xl, y: yl }, m, p, t };
  }

  // camber line height at x (for drawing handles)
  function camberAt(m, p, x) {
    p = Math.min(0.9, Math.max(0.1, p));
    if (x < p) return m / (p * p) * (2 * p * x - x * x);
    return m / ((1 - p) * (1 - p)) * ((1 - 2 * p) + 2 * p * x - x * x);
  }

  // ---------- linear algebra ----------

  function luSolve(A, b) {
    const n = b.length;
    const M = A.map(r => r.slice());
    const x = b.slice();
    for (let k = 0; k < n; k++) {
      let piv = k, best = Math.abs(M[k][k]);
      for (let i = k + 1; i < n; i++) { const v = Math.abs(M[i][k]); if (v > best) { best = v; piv = i; } }
      if (piv !== k) { [M[k], M[piv]] = [M[piv], M[k]]; [x[k], x[piv]] = [x[piv], x[k]]; }
      const d = M[k][k];
      for (let i = k + 1; i < n; i++) {
        const f = M[i][k] / d;
        if (f === 0) continue;
        const Ri = M[i], Rk = M[k];
        for (let j = k; j < n; j++) Ri[j] -= f * Rk[j];
        x[i] -= f * x[k];
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = x[i];
      for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
    }
    return x;
  }

  // ---------- panel method ----------

  // Influence of panel j (nodes X[j],Y[j] -> X[j+1],Y[j+1]) at point (x,y),
  // measured along a direction at angle thi (tangential) and its normal.
  // Writes [CN1, CN2, CT1, CT2] into out.
  function influence(x, y, Xj, Yj, cj, sj, Sj, thi, thj, out) {
    const dx = x - Xj, dy = y - Yj;
    const A = -dx * cj - dy * sj;
    const B = Math.max(dx * dx + dy * dy, 1e-14);
    const C = Math.sin(thi - thj);
    const D = Math.cos(thi - thj);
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

  function solve(geom) {
    const X = geom.X, Y = geom.Y, N = X.length - 1;
    const xc = new Float64Array(N), yc = new Float64Array(N), S = new Float64Array(N),
      th = new Float64Array(N), cs = new Float64Array(N), sn = new Float64Array(N);
    for (let j = 0; j < N; j++) {
      xc[j] = 0.5 * (X[j] + X[j + 1]); yc[j] = 0.5 * (Y[j] + Y[j + 1]);
      const dx = X[j + 1] - X[j], dy = Y[j + 1] - Y[j];
      S[j] = Math.hypot(dx, dy); th[j] = Math.atan2(dy, dx);
      cs[j] = Math.cos(th[j]); sn[j] = Math.sin(th[j]);
    }
    const An = [], At = [];
    const o = [0, 0, 0, 0];
    for (let i = 0; i < N; i++) {
      const rn = new Float64Array(N + 1), rt = new Float64Array(N + 1);
      for (let j = 0; j < N; j++) {
        let CN1, CN2, CT1, CT2;
        if (i === j) { CN1 = -1; CN2 = 1; CT1 = Math.PI / 2; CT2 = Math.PI / 2; }
        else {
          influence(xc[i], yc[i], X[j], Y[j], cs[j], sn[j], S[j], th[i], th[j], o);
          CN1 = o[0]; CN2 = o[1]; CT1 = o[2]; CT2 = o[3];
        }
        rn[j] += CN1; rn[j + 1] += CN2;
        rt[j] += CT1; rt[j + 1] += CT2;
      }
      An.push(Array.from(rn)); At.push(rt);
    }
    const kutta = new Array(N + 1).fill(0); kutta[0] = 1; kutta[N] = 1;
    An.push(kutta);
    const b0 = [], b90 = [];
    for (let i = 0; i < N; i++) { b0.push(sn[i]); b90.push(-cs[i]); }
    b0.push(0); b90.push(0);
    const g0 = luSolve(An, b0), g90 = luSolve(An, b90);
    const Vt0 = new Float64Array(N), Vt90 = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let s0 = cs[i], s9 = sn[i];
      const r = At[i];
      for (let j = 0; j <= N; j++) { s0 += r[j] * g0[j]; s9 += r[j] * g90[j]; }
      Vt0[i] = s0; Vt90[i] = s9;
    }
    return {
      geom, N, X: Float64Array.from(X), Y: Float64Array.from(Y), xc, yc, S, th, cs, sn,
      g0: Float64Array.from(g0), g90: Float64Array.from(g90), Vt0, Vt90,
    };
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
      // outward normal = (-sin th, cos th); force = -Cp n S
      const fx = Cp * sol.sn[i] * sol.S[i];
      const fy = -Cp * sol.cs[i] * sol.S[i];
      Cx += fx; Cy += fy;
      Cm -= (sol.xc[i] - 0.25) * fy - sol.yc[i] * fx;
    }
    return { Cl: Cy * ca - Cx * sa, Cd: Cx * ca + Cy * sa, Cm, cp };
  }

  // Velocity at body-frame point (x,y) for angle alpha. Exact (sums all panels).
  function velocityAt(sol, x, y, alpha) {
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    const N = sol.N, X = sol.X, Y = sol.Y;
    let u = ca, v = sa;
    for (let j = 0; j < N; j++) {
      const r = panelUV(x, y, X[j], Y[j], sol.cs[j], sol.sn[j], sol.S[j]);
      const gj = ca * sol.g0[j] + sa * sol.g90[j];
      const gk = ca * sol.g0[j + 1] + sa * sol.g90[j + 1];
      u += r[2] * gj + r[3] * gk;
      v += r[0] * gj + r[1] * gk;
    }
    return [u, v];
  }

  // Panel influence specialised to the x/y directions (thi = 0).
  const _o = [0, 0, 0, 0];
  function panelUV(x, y, Xj, Yj, cj, sj, Sj) {
    const dx = x - Xj, dy = y - Yj;
    const A = -dx * cj - dy * sj;
    const B = Math.max(dx * dx + dy * dy, 1e-14);
    const C = -sj, D = cj;
    const E = dx * sj - dy * cj;
    const F = Math.log(Math.max(1 + Sj * (Sj + 2 * A) / B, 1e-14));
    const G = Math.atan2(E * Sj, B + A * Sj);
    const s2 = 2 * sj * cj, c2 = cj * cj - sj * sj; // sin/cos(2 thj)
    const P = -dx * s2 + dy * c2;
    const Q = dx * c2 + dy * s2;
    const CN2 = D + 0.5 * Q * F / Sj - (A * C + D * E) * G / Sj;
    const CN1 = 0.5 * D * F + C * G - CN2;
    const CT2 = C + 0.5 * P * F / Sj + (A * D - C * E) * G / Sj;
    const CT1 = 0.5 * C * F - D * G - CT2;
    _o[0] = CN1; _o[1] = CN2; _o[2] = CT1; _o[3] = CT2;
    return _o;
  }

  function pointInPoly(X, Y, x, y) {
    let inside = false;
    for (let i = 0, j = X.length - 1; i < X.length; j = i++) {
      if (((Y[i] > y) !== (Y[j] > y)) && (x < (X[j] - X[i]) * (y - Y[i]) / (Y[j] - Y[i]) + X[i])) inside = !inside;
    }
    return inside;
  }

  // Squared distance from point to the aerofoil outline.
  function distToPoly(X, Y, x, y) {
    let best = Infinity;
    for (let i = 0; i < X.length - 1; i++) {
      const ax = X[i], ay = Y[i], bx = X[i + 1], by = Y[i + 1];
      const vx = bx - ax, vy = by - ay;
      let t = ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + t * vx - x, ey = ay + t * vy - y;
      const d = ex * ex + ey * ey;
      if (d < best) best = d;
    }
    return best;
  }

  // ---------- velocity field grid (body frame, stretched for resolution near the wing) ----------
  // x = XC + AX*sinh(xi),  y = AY*sinh(eta)
  const GRID = { XC: 0.5, AX: 0.55, AY: 0.14, XMAX: 2.9, YMAX: 2.6 };

  function buildGrid(sol, nx, ny) {
    const { XC, AX, AY, XMAX, YMAX } = GRID;
    const xi0 = Math.asinh(-XMAX / AX), xi1 = Math.asinh(XMAX / AX);
    const et0 = Math.asinh(-YMAX / AY), et1 = Math.asinh(YMAX / AY);
    const n = nx * ny;
    const u0 = new Float32Array(n), v0 = new Float32Array(n), u9 = new Float32Array(n), v9 = new Float32Array(n);
    const flag = new Uint8Array(n); // 1 = near surface, 2 = inside
    const N = sol.N, X = sol.X, Y = sol.Y, g0 = sol.g0, g90 = sol.g90;
    for (let j = 0; j < ny; j++) {
      const y = AY * Math.sinh(et0 + (et1 - et0) * j / (ny - 1));
      for (let i = 0; i < nx; i++) {
        const x = XC + AX * Math.sinh(xi0 + (xi1 - xi0) * i / (nx - 1));
        const k = j * nx + i;
        let a = 1, b = 0, c = 0, d = 1; // freestream for each case
        if (x > -0.2 && x < 1.2 && y > -0.4 && y < 0.4) {
          if (pointInPoly(X, Y, x, y)) { flag[k] = 2; u0[k] = v0[k] = u9[k] = v9[k] = 0; continue; }
          if (distToPoly(X, Y, x, y) < 0.06 * 0.06) flag[k] = 1;
        }
        for (let p = 0; p < N; p++) {
          const r = panelUV(x, y, X[p], Y[p], sol.cs[p], sol.sn[p], sol.S[p]);
          const ga = g0[p], gb = g0[p + 1], ha = g90[p], hb = g90[p + 1];
          a += r[2] * ga + r[3] * gb; b += r[0] * ga + r[1] * gb;
          c += r[2] * ha + r[3] * hb; d += r[0] * ha + r[1] * hb;
        }
        u0[k] = a; v0[k] = b; u9[k] = c; v9[k] = d;
      }
    }
    return { nx, ny, xi0, xi1, et0, et1, u0, v0, u9, v9, flag };
  }

  // Sample the grid. Returns null if outside it. out = [u, v, flag]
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

  const DEG = Math.PI / 180;

  // Builds a function alpha(rad) -> coefficients for a given section and flow.
  function makeModel(sol, opts) {
    const t = sol.geom.t, m = sol.geom.m;
    const Re = opts.Re;
    // inviscid lift line: Cl = Cl0 * cos a + Cl90 * sin a (exact for potential flow)
    const i0 = inviscid(sol, 0), i90 = inviscid(sol, Math.PI / 2);
    const ClInv = a => i0.Cl * Math.cos(a) + i90.Cl * Math.sin(a);
    const alpha0 = -Math.atan2(i0.Cl, i90.Cl); // zero-lift angle
    // boundary-layer loss of lift slope
    const kSlope = 0.9;
    // max lift: thickness and camber help, low Reynolds number hurts
    const reF = Math.min(1, Math.max(0.55, 0.55 + 0.45 * (Math.log10(Re) - 4.7) / 1.8));
    let clMax = (0.55 + 8.5 * t - 14 * t * t + 6 * Math.max(0, m)) * reF;
    let clMin = -(0.55 + 8.5 * t - 14 * t * t + 6 * Math.max(0, -m)) * reF;
    clMax = Math.max(0.6, Math.min(2.0, clMax));
    clMin = Math.min(-0.6, Math.max(-2.0, clMin));
    // where the straight attached-flow line would reach clMax / clMin
    const amp = kSlope * Math.hypot(i0.Cl, i90.Cl);
    const aStall = alpha0 + Math.asin(Math.min(0.99, clMax / amp));
    const aStallN = alpha0 - Math.asin(Math.min(0.99, -clMin / amp));
    const width = (1.4 + 20 * Math.max(0, t - 0.06)) * DEG; // thicker sections stall more gently
    const cf = 0.074 / Math.pow(Math.max(Re, 1e4), 0.2);
    const cd0 = 2 * cf * (1 + 2 * t + 60 * Math.pow(t, 4));
    const clIdeal = 10 * m;
    const AR = opts.AR, e = 0.9;

    // rounds the top of the lift curve: linear up to 85% of the limit, then eases into it
    function soften(cl, lim) {
      const x = cl / lim;
      return x <= 0.85 ? cl : lim * (1 - 0.15 * Math.exp(-(x - 0.85) / 0.15));
    }

    function section(a) {
      const clLin = kSlope * ClInv(a);
      const clA = clLin >= 0 ? soften(clLin, clMax) : -soften(-clLin, -clMin);
      // fully separated flow behaves like a flat plate
      const clS = Math.sin(2 * a) * 0.95;
      const sp = 1 / (1 + Math.exp(-(a - aStall - 3 * width) / width));
      const sn = 1 / (1 + Math.exp((a - aStallN + 3 * width) / width));
      const sig = Math.min(1, sp + sn);
      const cl = (1 - sig) * clA + sig * clS;
      const cdA = cd0 + 0.007 * (clA - clIdeal) * (clA - clIdeal) / (1 + 0.4 * Math.abs(clA - clIdeal));
      const cdS = 1.9 * Math.sin(a) * Math.sin(a) + cd0;
      const cd = (1 - sig) * cdA + sig * Math.max(cdA, cdS);
      const cmInv = inviscid(sol, a).Cm;
      // separated: normal force acts near 40% chord, so it pitches the nose down
      const cn = cl * Math.cos(a) + cd * Math.sin(a);
      const cmS = -cn * (0.15 + 0.1 * Math.abs(Math.sin(a)));
      const cm = (1 - sig) * cmInv + sig * cmS;
      return { cl, cd, cm, sig, sigP: sp, sigN: sn };
    }

    function wing(a) {
      if (!AR) {
        const s = section(a);
        return { CL: s.cl, CD: s.cd, CDi: 0, CM: s.cm, sig: s.sig, sigP: s.sigP, sigN: s.sigN, aEff: a, cl2d: s.cl };
      }
      // lifting-line correction: effective angle reduced by downwash
      let ae = a, s;
      for (let it = 0; it < 30; it++) {
        s = section(ae);
        const target = a - s.cl / (Math.PI * e * AR);
        ae += 0.5 * (target - ae);
      }
      s = section(ae);
      const CDi = s.cl * s.cl / (Math.PI * e * AR);
      return { CL: s.cl, CD: s.cd + CDi, CDi, CM: s.cm, sig: s.sig, sigP: s.sigP, sigN: s.sigN, aEff: ae, cl2d: s.cl };
    }

    return { section, wing, ClInv, alpha0, clMax, clMin, aStall, aStallN, cd0 };
  }

  const api = { naca4, camberAt, solve, inviscid, velocityAt, buildGrid, sampleGrid, pointInPoly, distToPoly, makeModel, GRID, DEG };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Aero = api;
})(this);
