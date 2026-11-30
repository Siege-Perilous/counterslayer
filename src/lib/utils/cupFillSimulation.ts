import {
  type CupCavity,
  getCounterBoundingRadius,
  getCounterOutline,
  getCounterPrismSides
} from '#lib/models/cupCapacity.js';
import type { CounterShape } from '#lib/types/project.js';
import RAPIER from '@dimforge/rapier3d-compat';

/**
 * Physics fill of one cup: counters are rained in until the cup is full, left to settle, and
 * whatever ends up below the rim is kept. Used for the cup preview and the simulated loose count.
 *
 * Frame of the result: millimetres, origin at the centre of the cup floor, X along the cup width,
 * Y up, Z along the cup depth. Counters are thin along their local Y axis.
 */

export interface CupFillResult {
  count: number; // Counters that settled below the rim
  transforms: Float32Array; // count × 7: x, y, z, qx, qy, qz, qw
  capped: boolean; // True when the counter limit stopped the fill before the cup was full
}

// Hard limit on simulated counters, to keep the wait bounded on big cups of small counters
export const MAX_SIMULATED_COUNTERS = 1500;

const MM_TO_SIM = 0.1; // Simulate in centimetres so bodies are near unit size
const TIME_STEP = 1 / 240;
// Gentler than real gravity: only the resting pile matters, and slow counters do not tunnel
const GRAVITY = 100;
const SCOOP_SEGMENTS = 3;
const CONTACT_FREQUENCY = 240;

let rapierReady: Promise<void> | null = null;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createCounterCollider(shape: CounterShape): RAPIER.ColliderDesc {
  const halfThickness = (shape.thickness / 2) * MM_TO_SIM;
  const sides = getCounterPrismSides(shape);
  let desc: RAPIER.ColliderDesc | null = null;

  if (shape.baseShape === 'circle') {
    desc = RAPIER.ColliderDesc.cylinder(halfThickness, getCounterBoundingRadius(shape) * MM_TO_SIM);
  } else if (sides > 0) {
    // Same vertex layout as THREE.CylinderGeometry so the preview mesh matches the collider
    const radius = getCounterBoundingRadius(shape) * MM_TO_SIM;
    const points = new Float32Array(sides * 6);
    for (let i = 0; i < sides; i++) {
      const theta = (i / sides) * Math.PI * 2;
      const x = Math.sin(theta) * radius;
      const z = Math.cos(theta) * radius;
      points.set([x, halfThickness, z, x, -halfThickness, z], i * 6);
    }
    desc = RAPIER.ColliderDesc.convexHull(points);
  }

  desc ??= RAPIER.ColliderDesc.cuboid((shape.width / 2) * MM_TO_SIM, halfThickness, (shape.length / 2) * MM_TO_SIM);
  return desc.setFriction(0.5).setRestitution(0);
}

/** Static colliders for the cup: floor, four tall walls, and flat strips approximating the scoops. */
function addCupColliders(world: RAPIER.World, cavity: CupCavity, wallHeight: number): void {
  const halfW = (cavity.width / 2) * MM_TO_SIM;
  const halfD = (cavity.depth / 2) * MM_TO_SIM;
  const slab = 5 * MM_TO_SIM; // Half thickness of the static slabs
  const add = (desc: RAPIER.ColliderDesc) => world.createCollider(desc.setFriction(0.5).setRestitution(0));

  add(RAPIER.ColliderDesc.cuboid(halfW + 1, slab, halfD + 1).setTranslation(0, -slab, 0));
  for (const side of [-1, 1]) {
    add(
      RAPIER.ColliderDesc.cuboid(slab, wallHeight / 2, halfD + 1).setTranslation(
        side * (halfW + slab),
        wallHeight / 2,
        0
      )
    );
    add(
      RAPIER.ColliderDesc.cuboid(halfW + 1, wallHeight / 2, slab).setTranslation(
        0,
        wallHeight / 2,
        side * (halfD + slab)
      )
    );
  }

  const radius = Math.min(cavity.cornerRadius, Math.min(cavity.width, cavity.depth) / 2) * MM_TO_SIM;
  if (!cavity.scoops || radius <= 0) return;

  // Each scoop is a quarter circle from floor to wall; lay flat strips tangent to it
  const stripHalfLength = radius * 0.3;
  for (let i = 0; i < SCOOP_SEGMENTS; i++) {
    const theta = ((i + 1) / (SCOOP_SEGMENTS + 1)) * (Math.PI / 2);
    const sin = Math.sin(theta);
    const cos = Math.cos(theta);
    const out = radius * sin + slab * sin; // Strip centre, outward from the arc centre
    const y = radius - radius * cos - slab * cos;
    const half = theta / 2;
    for (const side of [-1, 1]) {
      // Walls at ±X: strip tilted about the Z axis
      add(
        RAPIER.ColliderDesc.cuboid(stripHalfLength, slab, halfD + 1)
          .setTranslation(side * (halfW - radius + out), y, 0)
          .setRotation({ x: 0, y: 0, z: Math.sin(side * half), w: Math.cos(half) })
      );
      // Walls at ±Z: strip tilted about the X axis
      add(
        RAPIER.ColliderDesc.cuboid(halfW + 1, slab, stripHalfLength)
          .setTranslation(0, y, side * (halfD - radius + out))
          .setRotation({ x: Math.sin(-side * half), y: 0, z: 0, w: Math.cos(half) })
      );
    }
  }
}

/**
 * Fill a cup with one kind of counter and return where they settle.
 * Deterministic for the same cup, counter and seed; the seed changes how the counters land.
 */
export async function simulateCupFill(cavity: CupCavity, shape: CounterShape, seed = 12345): Promise<CupFillResult> {
  rapierReady ??= RAPIER.init();
  await rapierReady;

  const empty: CupFillResult = { count: 0, transforms: new Float32Array(0), capped: false };
  if (!(cavity.width > 0 && cavity.depth > 0 && cavity.height > 0 && shape.thickness > 0)) return empty;

  const boundingRadius = getCounterBoundingRadius(shape) * MM_TO_SIM;
  const halfW = (cavity.width / 2) * MM_TO_SIM;
  const halfD = (cavity.depth / 2) * MM_TO_SIM;
  const rim = cavity.height * MM_TO_SIM;
  const thickness = shape.thickness * MM_TO_SIM;
  if (boundingRadius <= 0) return empty;

  const world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = TIME_STEP;
  // Rapier's contacts are springy by default; under the weight of a full cup, thin counters
  // sink into each other unless the contact spring is made much stiffer
  world.integrationParameters.contact_natural_frequency = CONTACT_FREQUENCY;
  const random = mulberry32(seed);

  try {
    // Counters rain in from above the rim, held in by walls taller than the cup
    const spawnBase = rim + boundingRadius * 1.2;
    const layerSpacing = boundingRadius * 1.7 + thickness;
    const layersPerWave = 2;
    const wallHeight = spawnBase + layerSpacing * (layersPerWave + 2);
    addCupColliders(world, cavity, wallHeight);

    // Half extents of the counter's footprint once turned by `yaw`, in sim units. The thickness
    // is folded in so a tilted counter still clears the walls.
    const outline = getCounterOutline(shape);
    const halfThickness = thickness / 2;
    const footprint = (yaw: number): { x: number; z: number } => {
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      let x = 0;
      let z = 0;
      for (const [px, pz] of outline) {
        x = Math.max(x, Math.abs(px * cos + pz * sin));
        z = Math.max(z, Math.abs(-px * sin + pz * cos));
      }
      return { x: Math.hypot(x * MM_TO_SIM, halfThickness), z: Math.hypot(z * MM_TO_SIM, halfThickness) };
    };
    const fitsAt = (yaw: number): boolean => {
      const extent = footprint(yaw);
      return extent.x <= halfW && extent.z <= halfD;
    };
    // Headings to fall back on when the cup is too tight for a random one to fit
    const snugYaws = Array.from({ length: 12 }, (_, i) => (i * Math.PI) / 6).filter(fitsAt);
    // A counter spawned overlapping the walls wedges between them above the rim and ends the fill
    // early, so in a cup narrower than the counter's diagonal only headings that clear the walls
    // are used
    const pickYaw = (): number => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const yaw = random() * Math.PI * 2;
        if (fitsAt(yaw)) return yaw;
      }
      if (snugYaws.length === 0) return random() * Math.PI * 2;
      return snugYaws[Math.floor(random() * snugYaws.length)];
    };
    // Counters per layer: scattered at random, so well short of a full tiling
    const perLayer = Math.max(
      1,
      Math.floor(((halfW * 2 * (halfD * 2)) / (boundingRadius * boundingRadius * 4)) * 0.55)
    );
    const maxTilt = 0.9;

    const colliderDesc = createCounterCollider(shape);
    const bodies: RAPIER.RigidBody[] = [];

    const spawnWave = (): void => {
      for (let layer = 0; layer < layersPerWave; layer++) {
        // Scatter the layer: random spots, re-rolled a few times when they land on a neighbour
        const placed: { x: number; z: number }[] = [];
        for (let n = 0; n < perLayer; n++) {
          let x = 0;
          let z = 0;
          const yaw = pickYaw();
          const extent = footprint(yaw);
          const freeX = Math.max(0, halfW - extent.x);
          const freeZ = Math.max(0, halfD - extent.z);
          for (let attempt = 0; attempt < 12; attempt++) {
            x = (random() * 2 - 1) * freeX;
            z = (random() * 2 - 1) * freeZ;
            const minGap = boundingRadius * 2;
            if (placed.every((p) => (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) >= minGap * minGap)) break;
            if (attempt === 11) x = Number.NaN;
          }
          if (Number.isNaN(x)) continue;
          placed.push({ x, z });

          // Turned to its heading, then a random tilt off flat
          const tilt = (random() - 0.5) * 2 * maxTilt;
          const tiltAxis = random() * Math.PI * 2;
          const st = Math.sin(tilt / 2);
          const tq = { x: Math.cos(tiltAxis) * st, z: Math.sin(tiltAxis) * st, w: Math.cos(tilt / 2) };
          const yq = { y: Math.sin(yaw / 2), w: Math.cos(yaw / 2) };
          const rotation = {
            x: tq.x * yq.w - tq.z * yq.y,
            y: tq.w * yq.y,
            z: tq.z * yq.w + tq.x * yq.y,
            w: tq.w * yq.w
          };

          const body = world.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
              .setTranslation(x, spawnBase + layer * layerSpacing, z)
              .setRotation(rotation)
              .setLinearDamping(0.5)
              .setAngularDamping(2)
              .setCcdEnabled(true)
          );
          world.createCollider(colliderDesc, body);
          bodies.push(body);
        }
      }
    };

    // Keep sending waves until a full layer's worth is left sitting above the rim
    const stepsPerWave = 90;
    let capped = false;
    for (;;) {
      if (bodies.length + perLayer * layersPerWave > MAX_SIMULATED_COUNTERS) {
        capped = true;
        break;
      }
      spawnWave();
      for (let step = 0; step < stepsPerWave; step++) world.step();
      let aboveRim = 0;
      for (const body of bodies) if (body.translation().y > rim) aboveRim++;
      if (aboveRim >= perLayer) break;
    }

    // Let the pile come to rest
    for (let step = 0; step < 360; step++) {
      world.step();
      if (step % 16 === 15 && bodies.every((body) => body.isSleeping())) break;
    }

    // Keep counters that sit entirely below the rim (half a millimetre of grace)
    const kept: number[] = [];
    const grace = 0.5 * MM_TO_SIM;
    const isBox = shape.baseShape !== 'circle' && getCounterPrismSides(shape) === 0;
    const halfBoxX = (shape.width / 2) * MM_TO_SIM;
    const halfBoxZ = (shape.length / 2) * MM_TO_SIM;
    for (const body of bodies) {
      const p = body.translation();
      const q = body.rotation();
      // Highest point of the counter: how far each local axis reaches upwards
      const upX = 2 * (q.x * q.y + q.w * q.z);
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      const upZ = 2 * (q.y * q.z - q.w * q.x);
      const reach = isBox
        ? Math.abs(upX) * halfBoxX + Math.abs(upZ) * halfBoxZ
        : boundingRadius * Math.sqrt(Math.max(0, 1 - upY * upY));
      const top = p.y + reach + (thickness / 2) * Math.abs(upY);
      if (top <= rim + grace && p.y > -thickness) {
        kept.push(p.x / MM_TO_SIM, p.y / MM_TO_SIM, p.z / MM_TO_SIM, q.x, q.y, q.z, q.w);
      }
    }

    return { count: kept.length / 7, transforms: new Float32Array(kept), capped };
  } finally {
    world.free();
  }
}
