/**
 * Hatch material for reserved spaces: a solid block with one set of diagonal stripes, so it reads
 * as a plain gray box marked "not printed". The stripes are slices through space along a fixed
 * diagonal, computed from each fragment's position in the scene (millimetres, measured from the
 * game container's origin rather than the block's own corner). That means the geometry needs no
 * UVs, the stripes keep a constant width whatever the block's size, they run unbroken from one
 * face onto the next, and they line up across reserved spaces that sit beside or on top of each
 * other.
 *
 * Reserved spaces are always the same gray: they are not printed, so a tray's stored colour is
 * deliberately ignored here.
 */
import { RESERVED_SPACE_COLOR } from '#lib/stores/project.svelte.js';
import * as THREE from 'three';

const OPACITY = 0.8;

const materials: Record<string, THREE.ShaderMaterial> = {};

export function getHatchMaterial(highlight: 'none' | 'hover' | 'selected' = 'none'): THREE.ShaderMaterial {
  const key = highlight;
  if (materials[key]) return materials[key];

  const base = new THREE.Color(RESERVED_SPACE_COLOR);
  if (highlight === 'selected') base.lerp(new THREE.Color('#4d8dff'), 0.55);
  if (highlight === 'hover') base.lerp(new THREE.Color('#ffffff'), 0.25);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: base },
      uPeriod: { value: 14.0 },
      uOpacity: { value: OPACITY }
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vNormalView;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uPeriod;
      uniform float uOpacity;
      varying vec3 vWorld;
      varying vec3 vNormalView;
      void main() {
        // Slices perpendicular to a diagonal of the scene (Y is up, depth runs toward -Z): each
        // slice meets every face in a line, and those lines join up at the edges and carry on
        // into any neighbouring block
        float d = (vWorld.x + vWorld.y - vWorld.z) / uPeriod;
        float t = fract(d);
        // Soft-edged stripe covering 40% of each period
        float edge = fwidth(d) * 1.5;
        float stripe = smoothstep(0.0, edge, t) * (1.0 - smoothstep(0.4, 0.4 + edge, t));
        // Simple view-facing shading so the faces of the block read as distinct
        float shade = 0.6 + 0.4 * abs(normalize(vNormalView).z);
        vec3 color = mix(uColor, uColor * 0.55, stripe);
        gl_FragColor = vec4(color * shade, uOpacity);
        // The colour above is linear; convert it for display like the built-in materials do,
        // otherwise the block renders far darker than its gray
        #include <colorspace_fragment>
      }
    `,
    // Front faces only, so the far side's stripes don't show through and muddle the pattern
    side: THREE.FrontSide,
    transparent: true
  });

  materials[key] = material;
  return material;
}
