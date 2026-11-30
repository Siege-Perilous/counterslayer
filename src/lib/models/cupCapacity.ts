import type { CounterShape } from '#lib/types/project.js';

/**
 * Share of a cup's volume that loose counters actually occupy when tossed in rather than stacked.
 * Flat chits and discs land at all angles and leave a lot of air; about half is a reasonable
 * middle for cardboard counters. Tune here if printed trays say otherwise.
 */
export const LOOSE_FILL_FRACTION = 0.5;

export interface CupCavity {
  width: number; // Cup interior X in mm
  depth: number; // Cup interior Y in mm
  height: number; // Cavity height in mm
  cornerRadius: number; // Tray corner radius setting in mm
  scoops: boolean; // Rounded floor-to-wall transition
}

export interface CupCapacity {
  fits: boolean; // False when a counter cannot lie flat inside the cup
  loose: number; // Estimated count when dropped in loose (0 when they do not fit)
  stacked: number; // Count when stacked in neat columns side by side
}

/**
 * Interior volume of one cup in mm³, matching the cavity createCupTray cuts: upright corners
 * rounded by the corner radius, and with scoops the floor edge rounded by the same radius.
 */
export function getCupCavityVolume(cavity: CupCavity): number {
  const { width, depth, height, scoops } = cavity;
  if (width <= 0 || depth <= 0 || height <= 0) return 0;

  const radius = Math.max(0, Math.min(cavity.cornerRadius, Math.min(width, depth) / 2));
  const roundedRectArea = (w: number, d: number, r: number) => w * d - (4 - Math.PI) * r * r;

  if (!scoops || radius === 0) {
    return roundedRectArea(width, depth, radius) * height;
  }

  // Below the radius the walls curve in towards the floor, so sum thin slices there
  const scoopHeight = Math.min(height, radius);
  const steps = 64;
  const dz = scoopHeight / steps;
  let volume = 0;
  for (let i = 0; i < steps; i++) {
    const z = (i + 0.5) * dz;
    const inset = radius - Math.sqrt(radius * radius - (radius - z) * (radius - z));
    volume += roundedRectArea(width - 2 * inset, depth - 2 * inset, radius - inset) * dz;
  }

  // Above the radius the cavity is a straight prism
  return volume + roundedRectArea(width, depth, radius) * (height - scoopHeight);
}

/** Face area of one counter in mm². Hex width is flat-to-flat; triangle width is the side. */
export function getCounterFaceArea(shape: CounterShape): number {
  switch (shape.baseShape) {
    case 'circle':
      return Math.PI * (shape.width / 2) * (shape.length / 2);
    case 'hex':
      return (Math.sqrt(3) / 2) * shape.width * shape.width;
    case 'triangle':
      return (Math.sqrt(3) / 4) * shape.width * shape.width;
    default:
      return shape.width * shape.length;
  }
}

/** Smallest rectangle a counter needs to lie flat, as [short side, long side]. */
function getCounterFootprint(shape: CounterShape): [number, number] {
  const a = shape.width;
  let b = shape.length;
  if (shape.baseShape === 'hex') {
    b = (shape.width * 2) / Math.sqrt(3); // point-to-point
  } else if (shape.baseShape === 'triangle') {
    b = (shape.width * Math.sqrt(3)) / 2; // height of the triangle
  }
  return a <= b ? [a, b] : [b, a];
}

/** How far the scoop lifts the floor at a given distance in from the wall. */
function getScoopRise(cavity: CupCavity, distanceFromWall: number): number {
  if (!cavity.scoops) return 0;
  const radius = Math.max(0, Math.min(cavity.cornerRadius, Math.min(cavity.width, cavity.depth) / 2));
  if (distanceFromWall >= radius) return 0;
  const inward = radius - Math.max(0, distanceFromWall);
  return radius - Math.sqrt(radius * radius - inward * inward);
}

/**
 * Counters in a block of neat columns, cellsX by cellsY, centred in the cup. A column near a
 * wall sits on the scoop curve, so it starts higher and holds fewer.
 */
function countStackedGrid(
  cavity: CupCavity,
  thickness: number,
  cellsX: number,
  cellsY: number,
  cellWidth: number,
  cellDepth: number,
  blockWidth: number,
  blockDepth: number
): number {
  if (cellsX < 1 || cellsY < 1) return 0;
  const marginX = (cavity.width - blockWidth) / 2;
  const marginY = (cavity.depth - blockDepth) / 2;
  let total = 0;
  for (let ix = 0; ix < cellsX; ix++) {
    for (let iy = 0; iy < cellsY; iy++) {
      const fromWallX = marginX + Math.min(ix, cellsX - 1 - ix) * cellWidth;
      const fromWallY = marginY + Math.min(iy, cellsY - 1 - iy) * cellDepth;
      const rise = getScoopRise(cavity, Math.min(fromWallX, fromWallY));
      total += Math.max(0, Math.floor((cavity.height - rise) / thickness));
    }
  }
  return total;
}

/** Counters that fit stacked flat in neat columns, trying the counter turned both ways. */
function countStacked(cavity: CupCavity, shape: CounterShape): number {
  const [short, long] = getCounterFootprint(shape);
  const tryLayout = (alongX: number, alongY: number): number => {
    const cellsY = Math.floor(cavity.depth / alongY);
    if (shape.baseShape === 'triangle' && alongX === shape.width) {
      // Triangles alternate point-up and point-down along the row, half a side apart
      const cellsX = Math.floor((2 * cavity.width) / alongX) - 1;
      const blockWidth = ((cellsX + 1) * alongX) / 2;
      return countStackedGrid(cavity, shape.thickness, cellsX, cellsY, alongX / 2, alongY, blockWidth, cellsY * alongY);
    }
    const cellsX = Math.floor(cavity.width / alongX);
    return countStackedGrid(cavity, shape.thickness, cellsX, cellsY, alongX, alongY, cellsX * alongX, cellsY * alongY);
  };
  return Math.max(tryLayout(short, long), tryLayout(long, short));
}

/**
 * Roughly how many of a counter fit in a cup. Stacked counts neat columns side by side; loose
 * fills LOOSE_FILL_FRACTION of the cup's volume with counters. Estimates, not guarantees.
 */
export function estimateCupCapacity(cavity: CupCavity, shape: CounterShape): CupCapacity {
  const none = { fits: false, loose: 0, stacked: 0 };
  const counterVolume = getCounterFaceArea(shape) * shape.thickness;
  if (!(counterVolume > 0)) return none;

  const [counterShort, counterLong] = getCounterFootprint(shape);
  const cupShort = Math.min(cavity.width, cavity.depth);
  const cupLong = Math.max(cavity.width, cavity.depth);
  if (counterShort > cupShort || counterLong > cupLong) return none;

  const stacked = countStacked(cavity, shape);
  const byVolume = Math.floor((getCupCavityVolume(cavity) * LOOSE_FILL_FRACTION) / counterVolume);

  // Loose can never beat neat stacking (matters in cups barely bigger than the counter)
  return { fits: true, loose: Math.min(byVolume, stacked), stacked };
}
