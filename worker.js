// Builds the velocity grid off the main thread, so dragging the shape stays smooth.
importScripts("aero.js");

onmessage = (e) => {
  const { id, m, p, t, n, nx, ny } = e.data;
  const sol = Aero.solve(Aero.naca4(m, p, t, n));
  const G = Aero.buildGrid(sol, nx, ny);
  postMessage({ id, G }, [G.u0.buffer, G.v0.buffer, G.u9.buffer, G.v9.buffer, G.flag.buffer]);
};
