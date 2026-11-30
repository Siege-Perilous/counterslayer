<script lang="ts">
  import { T } from '@threlte/core';
  import * as THREE from 'three';
  import type { CupFillPreview } from '#lib/stores/cupFillPreview.svelte.js';
  import { getCounterBoundingRadius, getCounterPrismSides } from '#lib/models/cupCapacity.js';

  interface Props {
    preview: CupFillPreview;
    offsetX: number; // Scene X of the tray's origin
    offsetZ: number; // Scene Z of the tray's origin (tray Y runs towards -Z)
  }

  let { preview, offsetX, offsetZ }: Props = $props();

  // Counter mesh, thin along local Y like the simulated body
  let geometry = $derived.by(() => {
    const shape = preview.shape;
    const sides = getCounterPrismSides(shape);
    if (shape.baseShape === 'circle' || sides > 0) {
      const radius = getCounterBoundingRadius(shape);
      return new THREE.CylinderGeometry(radius, radius, shape.thickness, sides > 0 ? sides : 32);
    }
    return new THREE.BoxGeometry(shape.width, shape.thickness, shape.length);
  });

  $effect(() => {
    const current = geometry;
    return () => current.dispose();
  });

  let mesh = $state<THREE.InstancedMesh | undefined>();

  $effect(() => {
    if (!mesh) return;
    const { transforms, count, placement } = preview;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3(1, 1, 1);
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const o = i * 7;
      position.set(
        offsetX + placement.x + transforms[o],
        placement.z + transforms[o + 1],
        offsetZ - placement.y + transforms[o + 2]
      );
      rotation.set(transforms[o + 3], transforms[o + 4], transforms[o + 5], transforms[o + 6]);
      matrix.compose(position, rotation, scale);
      mesh.setMatrixAt(i, matrix);
      // Vary the shade a little so individual counters read in the pile
      color.setHSL(0.08, 0.55, 0.42 + ((i * 37) % 17) / 100);
      mesh.setColorAt(i, color);
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  });
</script>

{#if preview.count > 0}
  {#key preview.transforms}
    <T.InstancedMesh bind:ref={mesh} args={[geometry, undefined, preview.count]} frustumCulled={false}>
      <T.MeshStandardMaterial roughness={0.7} metalness={0.05} />
    </T.InstancedMesh>
  {/key}
{/if}
