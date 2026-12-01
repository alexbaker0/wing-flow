# Wing Flow Lab: Lift, Drag and Moment

Air flowing over a wing section, live in the browser. Change the shape of the
aerofoil and its angle of attack and watch the flow, the pressure and the
forces change.

**Live:** https://alexbaker0.github.io/wing-flow/

On the page you can:

- drag the wing to set the angle of attack α, or use the slider or the ↑ ↓ keys
- pick an **aircraft** (Cessna 172, DC-3, Boeing 737-800, 747-400, 777-300ER, 787-9, Airbus A320, A350-900, A380) and fly it in cruise, take-off or landing configuration
- move the **flap lever** through each aircraft's real detents (e.g. A320 0 / 1 / 1+F / 2 / 3 / FULL, 737 UP to 40) and watch the slat and Fowler flap slide out, with air flowing through the slots
- press **Trim for level flight** to find the angle where lift equals the weight, and see why a clean airliner can't fly at approach speed
- drag the orange dot to change the camber and where it peaks, and the white dot to change the thickness
- pick a wing section: NACA 4-digit presets, or published coordinates for the NASA SC(2) supercritical family, RAE 2822, Boeing 737 midspan and outboard, P-51D root and Clark Y
- watch the air as moving particles or as streamlines with puffs of smoke, coloured by speed
- show the pressure field, the pressure on the surface, and the lift, drag, resultant and pitching-moment arrows
- push past about 15° and watch the wing **stall**: the flow tears off the top and a turbulent wake forms
- set the airspeed, altitude (air density), wing area and chord, and read off the real lift, drag and moment
- see C<sub>L</sub>, C<sub>D</sub>, C<sub>M</sub> and L/D against α, the drag polar, and the pressure distribution (drag on a chart to change α)

## How it works

- **Flow**: a linear-strength vortex panel method with a Kutta condition at the
  trailing edge of every element (slat, main wing, flap), so the flow through the
  slots is computed properly (`aero.js`). Panels are redistributed by curvature so
  their sizes change gradually, which the method needs to stay accurate. Potential flow is linear, so two
  solutions (freestream along x and along y) give every angle of attack. The
  velocity field is precomputed on a stretched grid in a web worker
  (`worker.js`), and the flow is worked out exactly from the panels close to the surface.
- **Real-air corrections**: lift-slope loss from the boundary layer, C<sub>L,max</sub>
  from thickness, camber and Reynolds number, stall blending into flat-plate
  behaviour, skin-friction and form drag, and for a finite wing (aspect ratio
  S/c²) lifting-line downwash and induced drag C<sub>L</sub>²/(π e AR).
- **High lift**: flap and slat geometry is cut from the section (slat with a
  cove, flap nested under a shroud) and deployed on simple tracks: slats rotate
  forward and down, Fowler flaps rotate and slide aft until the nose sits under the
  shroud lip, then both are pushed out to a set slot gap. Only part of the
  ideal-flow gain is kept (a flap effectiveness factor), scaled by the share of
  span that has flaps. Slats raise C<sub>L,max</sub> and the stall angle.
- **Aircraft** (`aircraft.js`): published wing area, span, sweep, weights and
  speeds. Modern airliner wing sections are proprietary, so they use the closest
  public NASA SC(2) supercritical section; the Cessna 172 (NACA 2412) and DC-3
  (NACA 2215) use their real sections. Flap and slat angles per detent are
  approximate. Lift is for the wing alone.
- **Compressibility**: Prandtl–Glauert scaling up to Mach 0.7; shock waves at
  airliner cruise speeds are not modelled.

Aerofoil coordinates come from the UIUC Airfoil Coordinates Database (`airfoils.js`).

No build step: serve the folder with any static server (the web worker needs http, not file://).
