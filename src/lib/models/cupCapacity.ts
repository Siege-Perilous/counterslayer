import type { CounterShape } from '#lib/types/project.js';

export interface CupCavity {
  width: number; // Cup interior X in mm
  depth: number; // Cup interior Y in mm
  height: number; // Cavity height in mm
  cornerRadius: number; // Tray corner radius setting in mm
  scoops: boolean; // Rounded floor-to-wall transition
}

export interface CupCapacity {
  fits: boolean; // False when a counter cannot lie flat inside the cup
  stacked: number; // Count when stacked in neat columns side by side (0 when they do not fit)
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

/** Circumradius of the counter's face (the radius of its bounding disc). */
export function getCounterBoundingRadius(shape: CounterShape): number {
  switch (shape.baseShape) {
    case 'circle':
      return Math.max(shape.width, shape.length) / 2;
    case 'hex':
    case 'triangle':
      return shape.width / Math.sqrt(3);
    default:
      return Math.hypot(shape.width, shape.length) / 2;
  }
}

/** Number of sides for prism-shaped counters (hex, triangle), or 0 for circles and rectangles. */
export function getCounterPrismSides(shape: CounterShape): number {
  if (shape.baseShape === 'hex') return 6;
  if (shape.baseShape === 'triangle') return 3;
  return 0;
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

// Gap left between neighbouring columns of stacked counters, and between a column and the cup
// wall, in mm. Without it the count would only work with every column jammed tight.
export const STACK_CLEARANCE = 0.5;

/**
 * Height of the cup's inner surface above the flat floor at a point, given how far that point is
 * in from the nearest X wall and the nearest Y wall. Follows the cavity createCupTray cuts: with
 * scoops the floor curves up into each wall and into a rounded bowl in each corner. Infinity
 * means the point is outside the cup (in the wall, or beyond a rounded upright corner).
 */
function getFloorHeight(cavity: CupCavity, fromWallX: number, fromWallY: number): number {
  if (fromWallX < 0 || fromWallY < 0) return Infinity;
  const radius = Math.max(0, Math.min(cavity.cornerRadius, Math.min(cavity.width, cavity.depth) / 2));
  const inX = Math.max(0, radius - fromWallX);
  const inY = Math.max(0, radius - fromWallY);
  if (!cavity.scoops) {
    // Flat floor; only the upright corners are rounded
    return inX > 0 && inY > 0 && Math.hypot(inX, inY) > radius ? Infinity : 0;
  }
  const reach = Math.hypot(inX, inY);
  if (reach > radius) return Infinity;
  return radius - Math.sqrt(radius * radius - reach * reach);
}

/** Outline of a counter's face as [x, z] points, in the same local frame as its preview mesh. */
export function getCounterOutline(shape: CounterShape): [number, number][] {
  const sides = getCounterPrismSides(shape);
  if (shape.baseShape === 'circle' || sides > 0) {
    const radius = getCounterBoundingRadius(shape);
    const points = sides > 0 ? sides : 24;
    return Array.from({ length: points }, (_, i) => {
      const theta = (i / points) * Math.PI * 2;
      return [Math.sin(theta) * radius, Math.cos(theta) * radius];
    });
  }
  const hx = shape.width / 2;
  const hz = shape.length / 2;
  return [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz]
  ];
}

/** One neat column of stacked counters. Cup frame: origin at the floor centre, X width, Z depth. */
interface StackColumn {
  x: number; // Column centre
  z: number;
  base: number; // Height the column starts at (raised where it overhangs a scoop)
  count: number;
  yaw: number; // Turn about the vertical axis, radians
}

/**
 * A block of neat columns, cellsX by cellsY, centred in the cup. A column whose outline reaches
 * over a scoop or into a rounded corner cannot sit on the flat floor: it starts at the height
 * where the cup is wide enough for it, so it holds fewer (none if it does not fit at all).
 * `place` gives each column its turn and any nudge off the cell centre (triangles are not
 * centred on their own bounding box).
 */
function layoutStackedGrid(
  cavity: CupCavity,
  shape: CounterShape,
  cellsX: number,
  cellsY: number,
  cellWidth: number,
  cellDepth: number,
  blockWidth: number,
  blockDepth: number,
  place: (ix: number) => { yaw: number; dx: number; dz: number }
): StackColumn[] {
  if (cellsX < 1 || cellsY < 1) return [];
  const marginX = (cavity.width - blockWidth) / 2;
  const marginY = (cavity.depth - blockDepth) / 2;
  // First column centre: half the footprint in from the block edge (cells may overlap, as triangles do)
  const footprintX = blockWidth - (cellsX - 1) * cellWidth;
  const footprintY = blockDepth - (cellsY - 1) * cellDepth;
  const outline = getCounterOutline(shape);
  const columns: StackColumn[] = [];
  for (let ix = 0; ix < cellsX; ix++) {
    for (let iy = 0; iy < cellsY; iy++) {
      const { yaw, dx, dz } = place(ix);
      const x = -cavity.width / 2 + marginX + footprintX / 2 + ix * cellWidth + dx;
      const z = -cavity.depth / 2 + marginY + footprintY / 2 + iy * cellDepth + dz;

      // The column rests where the highest bit of floor under its outline is
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      let base = 0;
      for (const [px, pz] of outline) {
        const wx = x + px * cos + pz * sin;
        const wz = z - px * sin + pz * cos;
        base = Math.max(base, getFloorHeight(cavity, cavity.width / 2 - Math.abs(wx), cavity.depth / 2 - Math.abs(wz)));
      }
      const count = Number.isFinite(base) ? Math.max(0, Math.floor((cavity.height - base) / shape.thickness)) : 0;
      if (count > 0) columns.push({ x, z, base, count, yaw });
    }
  }
  return columns;
}

/** Neat columns of counters stacked flat, trying the counter turned both ways and keeping the better. */
function layoutStacked(cavity: CupCavity, shape: CounterShape): StackColumn[] {
  const [short, long] = getCounterFootprint(shape);
  const isTriangle = shape.baseShape === 'triangle';
  // Along the mesh's own X axis: width for rectangles, flat-to-flat for hexes, the side for triangles
  const ownX = isTriangle ? long : shape.baseShape === 'hex' ? short : shape.width;
  // A triangle's centroid sits a quarter of its circumradius off the middle of its bounding box
  const triangleOffset = isTriangle ? getCounterBoundingRadius(shape) / 4 : 0;
  // Room for the block once a gap is left at both walls; columns also keep a gap between them
  const gap = STACK_CLEARANCE;
  const roomX = cavity.width - gap * 2;
  const roomY = cavity.depth - gap * 2;

  const tryLayout = (alongX: number, alongY: number): StackColumn[] => {
    const turned = alongX !== ownX;
    const cellsY = Math.floor((roomY + gap) / (alongY + gap));
    const blockDepth = cellsY * alongY + (cellsY - 1) * gap;
    if (isTriangle && !turned) {
      // Triangles alternate point-up and point-down along the row, half a side apart
      // (plus enough to leave the gap between their slanted edges)
      const pitch = alongX / 2 + gap / Math.sin(Math.PI / 3);
      const cellsX = roomX >= alongX ? Math.floor((roomX - alongX) / pitch) + 1 : 0;
      return layoutStackedGrid(
        cavity,
        shape,
        cellsX,
        cellsY,
        pitch,
        alongY + gap,
        (cellsX - 1) * pitch + alongX,
        blockDepth,
        (ix) => (ix % 2 === 0 ? { yaw: 0, dx: 0, dz: -triangleOffset } : { yaw: Math.PI, dx: 0, dz: triangleOffset })
      );
    }
    const cellsX = Math.floor((roomX + gap) / (alongX + gap));
    return layoutStackedGrid(
      cavity,
      shape,
      cellsX,
      cellsY,
      alongX + gap,
      alongY + gap,
      cellsX * alongX + (cellsX - 1) * gap,
      blockDepth,
      () => (turned ? { yaw: Math.PI / 2, dx: -triangleOffset, dz: 0 } : { yaw: 0, dx: 0, dz: -triangleOffset })
    );
  };

  const total = (columns: StackColumn[]) => columns.reduce((sum, column) => sum + column.count, 0);
  const a = tryLayout(short, long);
  const b = tryLayout(long, short);
  return total(b) > total(a) ? b : a;
}

function countStacked(cavity: CupCavity, shape: CounterShape): number {
  return layoutStacked(cavity, shape).reduce((sum, column) => sum + column.count, 0);
}

/**
 * Where every counter sits when stacked in neat columns, for the 3D preview. Same layout as the
 * stacked count, and the same format as the physics fill: one x, y, z, qx, qy, qz, qw per counter,
 * millimetres from the centre of the cup floor, Y up, counters thin along their local Y.
 */
export function getStackedTransforms(cavity: CupCavity, shape: CounterShape): Float32Array {
  if (!estimateCupCapacity(cavity, shape).fits) return new Float32Array(0);
  const columns = layoutStacked(cavity, shape);
  const transforms = new Float32Array(columns.reduce((sum, column) => sum + column.count, 0) * 7);
  let o = 0;
  for (const column of columns) {
    const qy = Math.sin(column.yaw / 2);
    const qw = Math.cos(column.yaw / 2);
    for (let i = 0; i < column.count; i++) {
      transforms.set([column.x, column.base + (i + 0.5) * shape.thickness, column.z, 0, qy, 0, qw], o);
      o += 7;
    }
  }
  return transforms;
}

/**
 * Whether a counter fits in a cup and how many go in stacked in neat columns side by side.
 * The loose count is not estimated here: it comes from the physics fill in cupFillSimulation.ts.
 */
export function estimateCupCapacity(cavity: CupCavity, shape: CounterShape): CupCapacity {
  const none = { fits: false, stacked: 0 };
  if (!(getCounterFaceArea(shape) * shape.thickness > 0)) return none;

  const [counterShort, counterLong] = getCounterFootprint(shape);
  const cupShort = Math.min(cavity.width, cavity.depth);
  const cupLong = Math.max(cavity.width, cavity.depth);
  if (counterShort > cupShort || counterLong > cupLong) return none;

  return { fits: true, stacked: countStacked(cavity, shape) };
}
