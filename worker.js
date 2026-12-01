// Builds the velocity grid off the main thread, so changing the shape or flaps stays smooth.
importScripts("airfoils.js", "aero.js");

onmessage = (e) => {
  const { id, spec, hl, n, nx, ny } = e.data;
  const sec = Aero.makeSection(spec);
  const sol = Aero.solve(Aero.buildBodies(sec, hl, n));
  const G = Aero.buildGrid(sol, nx, ny);
  postMessage({ id, G }, [G.u0.buffer, G.v0.buffer, G.u9.buffer, G.v9.buffer, G.flag.buffer]);
};
