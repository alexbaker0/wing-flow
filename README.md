# Wing Flow Lab: Lift, Drag and Moment

Air flowing over a wing section, live in the browser. Change the shape of the
aerofoil and its angle of attack and watch the flow, the pressure and the
forces change.

**Live:** https://alexbaker0.github.io/wing-flow/

On the page you can:

- drag the wing (or its tail) to set the angle of attack α, or use the slider or the ↑ ↓ keys
- drag the orange dot to change the camber and where it peaks, and the white dot to change the thickness
- pick a NACA preset (0012, 2412, 4412, 6409, a flat plate, an upside-down wing…)
- watch the air as moving particles or as streamlines with puffs of smoke, coloured by speed
- show the pressure field, the pressure on the surface, and the lift, drag, resultant and pitching-moment arrows
- push past about 15° and watch the wing **stall**: the flow tears off the top and a turbulent wake forms
- set the airspeed, altitude (air density), wing area and chord, and read off the real lift, drag and moment
- see C<sub>L</sub>, C<sub>D</sub>, C<sub>M</sub> and L/D against α, the drag polar, and the pressure distribution (drag on a chart to change α)

## How it works

- **Flow**: a linear-strength vortex panel method (110 panels) with the Kutta
  condition at the trailing edge (`aero.js`). Potential flow is linear, so two
  solutions (freestream along x and along y) give every angle of attack. The
  velocity field is precomputed on a stretched grid in a web worker
  (`worker.js`), and the flow is worked out exactly from the panels close to the surface.
- **Real-air corrections**: lift-slope loss from the boundary layer, C<sub>L,max</sub>
  from thickness, camber and Reynolds number, stall blending into flat-plate
  behaviour, skin-friction and form drag, and for a finite wing (aspect ratio
  S/c²) lifting-line downwash and induced drag C<sub>L</sub>²/(π e AR).
- Compressibility is ignored, so trust the numbers only below about Mach 0.3.

No build step: open `index.html` through any static server.
