// Aircraft presets. Planform, weights and speeds are published figures (rounded).
// Wing sections of modern airliners are proprietary, so each uses the closest
// public section: a NASA SC(2) supercritical aerofoil (the family modern airliner
// wings descend from) of similar thickness, or the real section where published.
// Slat/flap angles per detent are approximate. sweep = quarter-chord sweep (deg);
// flapSpan / slatSpan = rough share of the span covered by flaps / slats.
//
// detents: [label, slat deg, slat gapped?, flap deg]
// speeds in m/s, altitudes in m, weights in tonnes.
window.AIRCRAFT = [
  {
    id: "c172", sweep: 0, flapSpan: 0.5, slatSpan: 0, name: "Cessna 172", section: "naca:2,40,12", sectionNote: "NACA 2412, the 172's real section",
    area: 16.2, span: 11.0, mtow: 1.157, mlw: 1.157,
    cruise: { V: 62, h: 2400 }, takeoff: { V: 31, flap: "10" }, landing: { V: 33, flap: "30" },
    hl: { flapType: "slotted", cf: 0.3, cs: 0.14, fowler: 0.2 },
    detents: [["UP", 0, false, 0], ["10", 0, false, 10], ["20", 0, false, 20], ["30", 0, false, 30]],
  },
  {
    id: "dc3", sweep: 5, flapSpan: 0.6, slatSpan: 0, name: "Douglas DC-3", section: "naca:2,20,15", sectionNote: "NACA 2215, the DC-3's root section",
    area: 91.7, span: 29.0, mtow: 11.4, mlw: 11.0,
    cruise: { V: 92, h: 2500 }, takeoff: { V: 42, flap: "15" }, landing: { V: 40, flap: "45" },
    hl: { flapType: "plain", cf: 0.2, cs: 0.14, fowler: 0 },
    detents: [["UP", 0, false, 0], ["15", 0, false, 15], ["30", 0, false, 30], ["45", 0, false, 45]],
    flapNote: "Split flaps, modelled as plain flaps",
  },
  {
    id: "b738", sweep: 25, flapSpan: 0.65, slatSpan: 0.85, name: "Boeing 737-800", section: "data:b737b", sectionNote: "Boeing 737 midspan section (original 737; the -800's is not public)",
    area: 124.6, span: 34.3, mtow: 79.0, mlw: 66.4,
    cruise: { M: 0.785, h: 10670 }, takeoff: { V: 78, flap: "5" }, landing: { V: 75, flap: "30" },
    hl: { flapType: "slotted", cf: 0.3, cs: 0.14, fowler: 0.35 },
    detents: [["UP", 0, false, 0], ["1", 18, false, 1], ["2", 18, false, 2], ["5", 18, false, 5], ["10", 25, true, 10],
      ["15", 25, true, 15], ["25", 25, true, 25], ["30", 25, true, 30], ["40", 25, true, 40]],
    flapNote: "Double-slotted flaps, modelled as one slotted Fowler flap. Slats sealed for flaps 1-5, gapped beyond",
  },
  {
    id: "a320", sweep: 25, flapSpan: 0.7, slatSpan: 0.85, name: "Airbus A320", section: "data:sc20612", sectionNote: "NASA SC(2)-0612, representative (the A320's is not public)",
    area: 122.6, span: 34.1, mtow: 78.0, mlw: 66.0,
    cruise: { M: 0.78, h: 11280 }, takeoff: { V: 75, flap: "1+F" }, landing: { V: 69, flap: "FULL" },
    hl: { flapType: "slotted", cf: 0.3, cs: 0.13, fowler: 0.35 },
    detents: [["0", 0, true, 0], ["1", 18, true, 0], ["1+F", 18, true, 10], ["2", 22, true, 15], ["3", 22, true, 20], ["FULL", 27, true, 35]],
  },
  {
    id: "b744", sweep: 37.5, flapSpan: 0.65, slatSpan: 0.9, name: "Boeing 747-400", section: "data:sc20712", sectionNote: "NASA SC(2)-0712, representative (the 747's is not public)",
    area: 525, span: 64.4, mtow: 396.9, mlw: 295.7,
    cruise: { M: 0.85, h: 10670 }, takeoff: { V: 85, flap: "20" }, landing: { V: 80, flap: "30" },
    hl: { flapType: "slotted", cf: 0.3, cs: 0.13, fowler: 0.4 },
    detents: [["UP", 0, false, 0], ["1", 20, true, 1], ["5", 20, true, 5], ["10", 20, true, 10], ["20", 20, true, 20], ["25", 20, true, 25], ["30", 20, true, 30]],
    flapNote: "Triple-slotted flaps and Krueger flaps, modelled as one slotted flap and a slat",
  },
  {
    id: "b77w", sweep: 31.6, flapSpan: 0.7, slatSpan: 0.85, name: "Boeing 777-300ER", section: "data:sc20712", sectionNote: "NASA SC(2)-0712, representative (the 777's is not public)",
    area: 436.8, span: 64.8, mtow: 351.5, mlw: 251.3,
    cruise: { M: 0.84, h: 10670 }, takeoff: { V: 87, flap: "15" }, landing: { V: 77, flap: "30" },
    hl: { flapType: "slotted", cf: 0.28, cs: 0.13, fowler: 0.35 },
    detents: [["UP", 0, false, 0], ["1", 20, false, 0], ["5", 20, false, 5], ["15", 20, false, 15], ["20", 20, false, 20], ["25", 27, true, 25], ["30", 27, true, 30]],
    flapNote: "Slats sealed up to flaps 20, gapped for landing",
  },
  {
    id: "b789", sweep: 32.2, flapSpan: 0.7, slatSpan: 0.85, name: "Boeing 787-9", section: "data:sc20610", sectionNote: "NASA SC(2)-0610, representative (the 787's is not public)",
    area: 360.5, span: 60.1, mtow: 254.0, mlw: 192.8,
    cruise: { M: 0.85, h: 11890 }, takeoff: { V: 82, flap: "15" }, landing: { V: 75, flap: "30" },
    hl: { flapType: "slotted", cf: 0.26, cs: 0.13, fowler: 0.3 },
    detents: [["UP", 0, false, 0], ["1", 20, false, 0], ["5", 20, false, 5], ["15", 20, false, 15], ["20", 20, false, 20], ["25", 27, true, 25], ["30", 27, true, 30]],
    flapNote: "Slats sealed up to flaps 20, gapped for landing",
  },
  {
    id: "a359", sweep: 31.9, flapSpan: 0.7, slatSpan: 0.85, name: "Airbus A350-900", section: "data:sc20612", sectionNote: "NASA SC(2)-0612, representative (the A350's is not public)",
    area: 442, span: 64.75, mtow: 283, mlw: 207,
    cruise: { M: 0.85, h: 11890 }, takeoff: { V: 80, flap: "1+F" }, landing: { V: 72, flap: "FULL" },
    hl: { flapType: "slotted", cf: 0.28, cs: 0.13, fowler: 0.35 },
    detents: [["0", 0, true, 0], ["1", 20, true, 0], ["1+F", 20, true, 8], ["2", 23, true, 14], ["3", 23, true, 22], ["FULL", 23, true, 32]],
    flapNote: "Droop-nose devices inboard, modelled as slats",
  },
  {
    id: "a388", sweep: 33.5, flapSpan: 0.7, slatSpan: 0.85, name: "Airbus A380", section: "data:sc20714", sectionNote: "NASA SC(2)-0714, representative (the A380's is not public)",
    area: 845, span: 79.75, mtow: 575, mlw: 394,
    cruise: { M: 0.85, h: 11280 }, takeoff: { V: 82, flap: "2" }, landing: { V: 71, flap: "FULL" },
    hl: { flapType: "slotted", cf: 0.3, cs: 0.13, fowler: 0.35 },
    detents: [["0", 0, true, 0], ["1", 20, true, 0], ["1+F", 20, true, 8], ["2", 20, true, 17], ["3", 23, true, 26], ["FULL", 23, true, 33]],
    flapNote: "Droop-nose devices inboard, modelled as slats",
  },
];
