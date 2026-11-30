<script lang="ts">
  import { untrack } from 'svelte';
  import { T, useThrelte, useTask } from '@threlte/core';
  import { OrbitControls, Grid, Text, interactivity, type IntersectionEvent } from '@threlte/extras';
  import PrintBed from './PrintBed.svelte';
  import CounterMesh from './three/CounterMesh.svelte';
  import StandeeMesh from './three/StandeeMesh.svelte';
  import CupFillPreview from './three/CupFillPreview.svelte';
  import { getCupFillPreview } from '#lib/stores/cupFillPreview.svelte.js';
  import SceneLighting from './three/SceneLighting.svelte';
  import BoxAssembly from './three/BoxAssembly.svelte';
  import SectionContent from './three/SectionContent.svelte';
  import GameContainerWireframe from './three/GameContainerWireframe.svelte';
  import SectionHeightIndicator from './three/SectionHeightIndicator.svelte';
  import ProjectLayoutEditorScene from './three/ProjectLayoutEditorScene.svelte';
  import { projectLayoutEditorState } from '#lib/stores/projectLayoutEditor.svelte.js';
  import type { PlacedSection, ProjectLayout } from '#lib/models/projectLayout.js';
  import SectionLayoutEditorScene from './three/SectionLayoutEditorScene.svelte';
  import { getAlternateColor, getSleeveColors } from '#lib/three/materials.js';

  // Enable interactivity for pointer events on 3D objects
  interactivity();
  import type { BufferGeometry } from 'three';
  import * as THREE from 'three';
  import { arrangeBoxes, type TrayPlacement } from '#lib/models/box.js';
  import type { BoxPlacement, LooseTrayPlacement } from '#lib/models/section.js';
  import type { CounterStack } from '#lib/models/counterTray.js';
  import type { CardStack } from '#lib/models/cardTray.js';
  import { captureSceneToDataUrl, type CaptureOptions } from '#lib/utils/screenshotCapture.js';

  // Type guard to check if a stack is a CounterStack (has shape property)
  function isCounterStack(stack: CounterStack | CardStack): stack is CounterStack {
    return 'shape' in stack;
  }
  import { getTrayLetter, getProject, TRAY_COLORS } from '#lib/stores/project.svelte.js';
  import TrayLidMesh from './three/TrayLidMesh.svelte';
  import { getHatchMaterial } from '#lib/utils/hatchMaterial.js';
  import {
    layoutEditorState,
    selectTray,
    updateTrayPosition,
    setSnapGuides,
    clearSnapGuides,
    getEffectiveDimensions
  } from '#lib/stores/layoutEditor.svelte.js';
  import { snapPosition } from '#lib/utils/layoutSnapping.js';

  interface TrayGeometryData {
    trayId: string;
    name: string;
    color: string;
    geometry: BufferGeometry;
    lidGeometry?: BufferGeometry | null;
    placement: TrayPlacement;
    counterStacks: CounterStack[];
    trayLetter?: string;
  }

  interface BoxGeometryData {
    boxId: string;
    boxName: string;
    boxGeometry: BufferGeometry | null;
    lidGeometry: BufferGeometry | null;
    trayGeometries: TrayGeometryData[];
    boxDimensions: { width: number; depth: number; height: number };
  }

  interface LooseTrayGeometryData {
    trayId: string;
    sectionId: string;
    name: string;
    color: string;
    geometry: BufferGeometry;
    lidGeometry?: BufferGeometry | null;
    dimensions: { width: number; depth: number; height: number };
    counterStacks: CounterStack[];
    trayLetter: string;
  }

  interface TrayClickInfo {
    trayId: string;
    name: string;
    letter: string;
    width: number;
    depth: number;
    height: number;
    color: string;
    type?: 'tray' | 'box';
  }

  // Debug marker type for URL-based rendering
  interface DebugMarker {
    name: string;
    pos: [number, number, number];
    color: string;
  }

  interface Props {
    geometry: BufferGeometry | null;
    allTrays?: TrayGeometryData[];
    allBoxes?: BoxGeometryData[];
    allLooseTrays?: LooseTrayGeometryData[];
    boxGeometry?: BufferGeometry | null;
    lidGeometry?: BufferGeometry | null;
    // Lid of the selected tray (cup trays with a lid), shown beside it in the single-tray view
    trayLidGeometry?: BufferGeometry | null;
    printBedSize?: number; // Legacy (deprecated) - use gameContainerWidth/gameContainerDepth
    gameContainerWidth?: number;
    gameContainerDepth?: number;
    exploded?: boolean;
    showAllTrays?: boolean;
    showAllBoxes?: boolean;
    boxWallThickness?: number;
    boxTolerance?: number;
    boxFloorThickness?: number;
    explosionAmount?: number;
    showCounters?: boolean;
    selectedTrayCounters?: (CounterStack | CardStack)[];
    selectedTrayLetter?: string;
    selectedTrayId?: string;
    triangleCornerRadius?: number;
    showReferenceLabels?: boolean;
    hidePrintBed?: boolean;
    viewTitle?: string;
    onCaptureReady?: (captureFunc: (options: CaptureOptions) => string) => void;
    isLayoutEditMode?: boolean;
    isSectionLayoutEditMode?: boolean;
    onTrayClick?: (info: TrayClickInfo | null) => void;
    onTrayDoubleClick?: (trayId: string) => void;
    onBoxDoubleClick?: (boxId: string) => void;
    generating?: boolean;
    showSectionView?: boolean;
    sectionBoxPlacements?: BoxPlacement[];
    sectionLooseTrayPlacements?: LooseTrayPlacement[];
    // All sections stacked view
    showAllSections?: boolean;
    allSectionsExplosionAmount?: number;
    // Resolved position of every section in the game container (drives the all-sections view)
    projectLayout?: ProjectLayout | null;
    gameContainerHeight?: number;
    // Debug mode props for URL-based capture
    debugMode?: boolean;
    cameraPreset?: string;
    cameraPosition?: [number, number, number];
    cameraLookAt?: [number, number, number];
    cameraZoom?: number;
    debugMarkers?: DebugMarker[];
    // Callback to expose camera quaternion for ViewCube sync
    onCameraQuaternionChange?: (quaternion: [number, number, number, number]) => void;
    // Selected camera angle from ViewCube (triggers animation)
    selectedCameraAngle?: string | null;
  }

  let {
    geometry,
    allTrays = [],
    allBoxes = [],
    allLooseTrays = [],
    boxGeometry = null,
    lidGeometry = null,
    trayLidGeometry = null,
    printBedSize: legacyPrintBedSize,
    gameContainerWidth: propContainerWidth,
    gameContainerDepth: propContainerDepth,
    exploded = false,
    showAllTrays = false,
    showAllBoxes = false,
    boxWallThickness = 3,
    boxTolerance = 0.5,
    boxFloorThickness = 2,
    explosionAmount = 0,
    showCounters = false,
    selectedTrayCounters = [],
    selectedTrayLetter = 'A',
    selectedTrayId = '',
    triangleCornerRadius = 1.5,
    showReferenceLabels = false,
    hidePrintBed = false,
    viewTitle = '',
    onCaptureReady,
    isLayoutEditMode = false,
    isSectionLayoutEditMode = false,
    onTrayClick,
    onTrayDoubleClick,
    onBoxDoubleClick,
    generating = false,
    showSectionView = false,
    sectionBoxPlacements = [],
    sectionLooseTrayPlacements = [],
    showAllSections = false,
    allSectionsExplosionAmount = 50,
    projectLayout = null,
    gameContainerHeight,
    // Debug mode props
    debugMode = false,
    cameraPreset,
    cameraPosition,
    cameraLookAt,
    cameraZoom = 1,
    debugMarkers = [],
    onCameraQuaternionChange,
    selectedCameraAngle
  }: Props = $props();

  // Debug marker color map
  const DEBUG_COLORS: Record<string, number> = {
    red: 0xff0000,
    green: 0x00ff00,
    blue: 0x0000ff,
    yellow: 0xffff00,
    cyan: 0x00ffff,
    magenta: 0xff00ff,
    orange: 0xff8800,
    white: 0xffffff
  };

  // Camera preset angles - calculates camera position based on scene bounds
  function getPresetCamera(
    angle: string,
    center: THREE.Vector3,
    size: number
  ): { pos: THREE.Vector3; target: THREE.Vector3 } {
    const distance = size * 2.5;
    const presets: Record<string, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
      front: {
        pos: new THREE.Vector3(center.x, center.y + size * 0.3, center.z + distance),
        target: center
      },
      back: {
        pos: new THREE.Vector3(center.x, center.y + size * 0.3, center.z - distance),
        target: center
      },
      left: {
        pos: new THREE.Vector3(center.x - distance, center.y + size * 0.3, center.z),
        target: center
      },
      right: {
        pos: new THREE.Vector3(center.x + distance, center.y + size * 0.3, center.z),
        target: center
      },
      top: {
        pos: new THREE.Vector3(center.x, center.y + distance, center.z),
        target: center
      },
      bottom: {
        pos: new THREE.Vector3(center.x, center.y - distance, center.z),
        target: center
      },
      iso: {
        pos: new THREE.Vector3(center.x + distance * 0.7, center.y + distance * 0.5, center.z + distance * 0.7),
        target: center
      },
      'iso-back': {
        pos: new THREE.Vector3(center.x - distance * 0.7, center.y + distance * 0.5, center.z - distance * 0.7),
        target: center
      },
      'iso-left': {
        pos: new THREE.Vector3(center.x - distance * 0.7, center.y + distance * 0.5, center.z + distance * 0.7),
        target: center
      },
      'iso-right': {
        pos: new THREE.Vector3(center.x + distance * 0.7, center.y + distance * 0.5, center.z - distance * 0.7),
        target: center
      }
    };
    return presets[angle] || presets['iso'];
  }

  // Animate camera to a preset angle (used by ViewCube)
  function animateCameraToAngle(angle: string) {
    if (!camera.current) return;
    const cam = camera.current as THREE.PerspectiveCamera;

    // Calculate scene center and size
    const sceneCenter = new THREE.Vector3(0, printBedSize * 0.3, printBedSize / 2);
    const sceneSize = printBedSize;

    const preset = getPresetCamera(angle, sceneCenter, sceneSize);
    const zoomedPos = preset.pos.clone();
    if (cameraZoom && cameraZoom !== 1) {
      // Move camera closer/further based on zoom
      const dir = zoomedPos.clone().sub(preset.target).normalize();
      const dist = zoomedPos.distanceTo(preset.target) / cameraZoom;
      zoomedPos.copy(preset.target).add(dir.multiplyScalar(dist));
    }

    // Animate smoothly (simple lerp over frames)
    const startPos = cam.position.clone();
    const startTarget = new THREE.Vector3();
    cam.getWorldDirection(startTarget);
    startTarget.multiplyScalar(100).add(cam.position);

    let progress = 0;
    const animate = () => {
      progress += 0.1;
      if (progress >= 1) {
        cam.position.copy(zoomedPos);
        cam.lookAt(preset.target);
        return;
      }
      const t = 1 - Math.pow(1 - progress, 3); // ease out cubic
      cam.position.lerpVectors(startPos, zoomedPos, t);
      cam.lookAt(preset.target);
      requestAnimationFrame(animate);
    };
    animate();
  }

  // Respond to ViewCube angle selection
  $effect(() => {
    if (selectedCameraAngle && !debugMode) {
      animateCameraToAngle(selectedCameraAngle);
    }
  });

  // Compute actual container dimensions (prefer new props, fallback to legacy printBedSize)
  let gameContainerWidth = $derived(propContainerWidth ?? legacyPrintBedSize ?? 256);
  let gameContainerDepth = $derived(propContainerDepth ?? legacyPrintBedSize ?? 256);
  // For backwards compatibility with places that use printBedSize
  let printBedSize = $derived(Math.max(gameContainerWidth, gameContainerDepth));

  // The selected tray is a reserved space (drawn cross-hatched in tray view)
  let selectedTrayIsReserved = $derived(
    getProject().sections.some((section) =>
      section.looseTrays.some((t) => t.id === selectedTrayId && t.type === 'reserved')
    )
  );

  // Game container coordinates (x right, y back) to scene coordinates (X right, Z toward viewer)
  let containerOffsetX = $derived(-gameContainerWidth / 2);
  let containerOffsetZ = $derived(printBedSize / 2 + gameContainerDepth / 2);

  // While the project layout is being edited, draw the editor's live layout, to scale
  let isProjectLayoutEditMode = $derived(projectLayoutEditorState.isEditMode);
  let shownLayout = $derived(isProjectLayoutEditMode ? projectLayoutEditorState.layout : projectLayout);
  let shownExplosionAmount = $derived(isProjectLayoutEditMode ? 0 : allSectionsExplosionAmount);

  // Items with a layout problem, by section: item id -> worst severity
  let layoutIssueItems = $derived.by(() => {
    const bySection: Record<string, Record<string, 'error' | 'warning'>> = {};
    const mark = (sectionId: string, itemIds: string[], severity: 'error' | 'warning') => {
      const items = (bySection[sectionId] ??= {});
      for (const id of itemIds) {
        if (items[id] !== 'error') items[id] = severity;
      }
    };
    for (const issue of shownLayout?.issues ?? []) {
      mark(issue.sectionId, issue.itemIds, issue.severity);
      if (issue.otherSectionId && issue.otherItemIds) {
        mark(issue.otherSectionId, issue.otherItemIds, issue.severity);
      }
    }
    return bySection;
  });

  let layoutExceedsHeight = $derived((shownLayout?.issues ?? []).some((issue) => issue.kind === 'aboveBox'));

  // Push a whole placed section away from the container centre (horizontal explode)
  function sectionExplosionOffset(placed: PlacedSection, phase: number, baseOffset: number): { x: number; y: number } {
    if (phase <= 0 && baseOffset <= 0) return { x: 0, y: 0 };
    const centerX = placed.world.x + placed.world.width / 2 - gameContainerWidth / 2;
    const centerY = placed.world.y + placed.world.depth / 2 - gameContainerDepth / 2;
    const directionX = Math.abs(centerX) < 0.5 ? 0 : Math.sign(centerX);
    const directionY = Math.abs(centerY) < 0.5 ? 0 : Math.sign(centerY);
    const centred = directionX === 0 && directionY === 0;
    return {
      x: (centerX / (gameContainerWidth / 2)) * 100 * phase + (centred ? baseOffset * 0.707 : directionX * baseOffset),
      y: (centerY / (gameContainerDepth / 2)) * 100 * phase + (centred ? baseOffset * 0.707 : directionY * baseOffset)
    };
  }

  // Labels inside a rotated section must cancel the section's turn to keep facing the camera
  function sectionLabelQuaternion(
    rotation: number,
    quaternion: [number, number, number, number]
  ): [number, number, number, number] {
    if (rotation === 0) return quaternion;
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (rotation * Math.PI) / 180);
    const q = yaw.invert().multiply(new THREE.Quaternion(...quaternion));
    return [q.x, q.y, q.z, q.w];
  }

  // Get Threlte context for capture
  const { renderer, scene, camera } = useThrelte();

  // Billboard quaternion for text labels - updated each frame to face camera
  let labelQuaternion = $state<[number, number, number, number]>([0, 0, 0, 1]);

  // Capture mode - when true, use fixed top-down rotation instead of billboard
  let captureMode = $state(false);
  // Top-down quaternion: -90° around X axis to lay flat facing up
  const topDownQuaternion: [number, number, number, number] = [-0.707, 0, 0, 0.707];

  // Hovered label state for tooltip
  let hoveredLabel = $state<{
    refCode: string;
    text: string;
    position: [number, number, number];
  } | null>(null);

  // Monospace font for consistent character width in labels
  const monoFont = '/fonts/JetBrainsMono-Regular.ttf';

  // Layout edit mode state
  let editModeHoveredTrayId = $state<string | null>(null);

  // Drag state - kept local to component, following PointerInputManager pattern
  // pendingDrag is set on pointerdown, actualDrag is set once movement threshold is exceeded
  let pendingDrag = $state<{
    trayId: string;
    startX: number;
    startY: number;
    originalTrayX: number;
    originalTrayY: number;
  } | null>(null);
  let actualDrag = $state(false);

  // Fade transition for edit mode (instead of camera animation)
  // Phases: 'normal' -> 'fading-to-edit' -> 'edit' -> 'fading-to-normal' -> 'normal'
  type TransitionPhase = 'normal' | 'fading-to-edit' | 'edit' | 'fading-to-normal';
  let transitionPhase = $state<TransitionPhase>('normal');
  let normalSceneOpacity = $state(1);
  let editSceneOpacity = $state(0);
  let fadeProgress = $state(0);
  const FADE_DURATION = 0.3; // seconds

  // Saved camera state for returning from edit mode
  let savedCameraPosition = $state<THREE.Vector3 | null>(null);
  let savedCameraTarget = $state<THREE.Vector3 | null>(null);

  // Visual edit mode - only true after fade-out completes (used for Grid/PrintBed positioning)
  // This prevents visual jumps during the fade transition
  let visualEditMode = $derived(transitionPhase === 'edit' || transitionPhase === 'fading-to-normal');

  // Section edit mode transition state (parallel system for section-level editing)
  type SectionTransitionPhase = 'normal' | 'fading-to-edit' | 'edit' | 'fading-to-normal';
  let sectionTransitionPhase = $state<SectionTransitionPhase>('normal');
  let sectionNormalSceneOpacity = $state(1);
  let sectionEditSceneOpacity = $state(0);
  let sectionFadeProgress = $state(0);
  let savedSectionCameraPosition = $state<THREE.Vector3 | null>(null);
  let savedSectionCameraTarget = $state<THREE.Vector3 | null>(null);
  let visualSectionEditMode = $derived(
    sectionTransitionPhase === 'edit' || sectionTransitionPhase === 'fading-to-normal'
  );

  // Fade overlay opacity for transition effect
  // Key insight: overlay must appear IMMEDIATELY when isLayoutEditMode changes,
  // before the effect runs, to hide any scene jumps
  let fadeOverlayOpacity = $derived.by(() => {
    // If mode is changing but visual hasn't caught up, show overlay immediately
    // This runs synchronously with the prop change, before effects
    if (isLayoutEditMode !== visualEditMode) return 1;
    if (isSectionLayoutEditMode !== visualSectionEditMode) return 1;

    // During fade-in phases (after camera jump), fade out the overlay
    if (transitionPhase === 'edit' && editSceneOpacity < 1) return 1 - editSceneOpacity;
    if (transitionPhase === 'normal' && normalSceneOpacity < 1) return 1 - normalSceneOpacity;
    if (sectionTransitionPhase === 'edit' && sectionEditSceneOpacity < 1) return 1 - sectionEditSceneOpacity;
    if (sectionTransitionPhase === 'normal' && sectionNormalSceneOpacity < 1) return 1 - sectionNormalSceneOpacity;
    return 0;
  });

  // Get layout editor state - use $derived.by() to properly track reactive reads from store
  let workingPlacements = $derived.by(() => layoutEditorState.workingPlacements);
  let layoutSelectedTrayId = $derived.by(() => layoutEditorState.selectedTrayId);
  let snapGuides = $derived(layoutEditorState.activeSnapGuides);

  // Threlte event handlers for the interaction plane
  function handlePlanePointerMove(e: IntersectionEvent<PointerEvent>) {
    if (!isLayoutEditMode || !pendingDrag) return;

    const floorPos = e.point;
    if (!floorPos) return;

    const deltaX = floorPos.x - pendingDrag.startX;
    const deltaY = -(floorPos.z - pendingDrag.startY);
    const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

    // Only process if there's meaningful movement (threshold of 2mm)
    if (distance > 2) {
      if (!actualDrag) {
        actualDrag = true;
      }

      const trayId = pendingDrag.trayId;
      const newX = pendingDrag.originalTrayX + deltaX;
      const newY = pendingDrag.originalTrayY + deltaY;

      const placement = workingPlacements.find((p) => p.trayId === trayId);
      if (placement) {
        const boundsW = layoutEditorState.boundsWidth;
        const boundsD = layoutEditorState.boundsDepth;
        const snapResult = snapPosition(placement, newX, newY, workingPlacements, boundsW, boundsD);
        updateTrayPosition(trayId, snapResult.x, snapResult.y);
        setSnapGuides(snapResult.guides);
      }
    }
  }

  function handlePlanePointerUp(_e: IntersectionEvent<PointerEvent>) {
    if (!isLayoutEditMode) return;
    pendingDrag = null;
    actualDrag = false;
    clearSnapGuides();
  }

  function handlePlanePointerDown(_e: IntersectionEvent<PointerEvent>) {
    // Click on background (plane) deselects - but only if a tray wasn't just clicked
    // (pendingDrag being set means a tray's onpointerdown already fired for this click)
    if (!isLayoutEditMode) return;
    if (pendingDrag) return;
    pendingDrag = null;
    actualDrag = false;
    selectTray(null);
  }

  // Track previous edit mode state to detect transitions
  let wasInEditMode = $state(false);

  // Start fade transition when edit mode changes
  $effect(() => {
    const currentEditMode = isLayoutEditMode;

    untrack(() => {
      if (!camera.current) return;
      const cam = camera.current as THREE.PerspectiveCamera;

      if (currentEditMode && !wasInEditMode) {
        // Entering edit mode - start fading out normal scene
        savedCameraPosition = cam.position.clone();
        savedCameraTarget = new THREE.Vector3(0, 0, printBedSize / 2);
        transitionPhase = 'fading-to-edit';
        fadeProgress = 0;
      } else if (!currentEditMode && wasInEditMode) {
        // Exiting edit mode - start fading out edit scene
        transitionPhase = 'fading-to-normal';
        fadeProgress = 0;
      }

      wasInEditMode = currentEditMode;
    });
  });

  // Fade transition animation task
  useTask((delta) => {
    if (transitionPhase === 'normal' || transitionPhase === 'edit') return;
    if (!camera.current) return;

    const cam = camera.current as THREE.PerspectiveCamera;
    fadeProgress += delta / FADE_DURATION;
    const t = Math.min(fadeProgress, 1);
    // Ease out for smoother fade
    const easeT = 1 - Math.pow(1 - t, 2);

    if (transitionPhase === 'fading-to-edit') {
      // First half: fade out normal scene
      if (fadeProgress < 1) {
        normalSceneOpacity = 1 - easeT;
        editSceneOpacity = 0;
      } else {
        // Halfway point: jump camera to edit mode position, start fading in edit scene
        normalSceneOpacity = 0;

        const editModeHeight = Math.max(printBedSize * 1.5, 400);
        cam.position.set(editModeCenter.x, editModeHeight, editModeCenter.z + 0.01);
        cam.lookAt(editModeCenter.x, 0, editModeCenter.z);

        // Start fade in
        fadeProgress = 0;
        editSceneOpacity = 0;
        transitionPhase = 'edit';
        // We'll fade in the edit scene in the next block
      }
    } else if (transitionPhase === 'fading-to-normal') {
      // First half: fade out edit scene
      if (fadeProgress < 1) {
        editSceneOpacity = 1 - easeT;
        normalSceneOpacity = 0;
      } else {
        // Halfway point: jump camera back to saved position, start fading in normal scene
        editSceneOpacity = 0;

        if (savedCameraPosition && savedCameraTarget) {
          cam.position.copy(savedCameraPosition);
          cam.lookAt(savedCameraTarget);
        }

        // Clear saved state
        savedCameraPosition = null;
        savedCameraTarget = null;

        // Start fade in
        fadeProgress = 0;
        normalSceneOpacity = 0;
        transitionPhase = 'normal';
      }
    }
  });

  // Fade in after camera jump (separate task to handle the fade-in phase)
  useTask((delta) => {
    // Handle fade-in after transition completes
    if (transitionPhase === 'edit' && editSceneOpacity < 1) {
      fadeProgress += delta / FADE_DURATION;
      const t = Math.min(fadeProgress, 1);
      const easeT = 1 - Math.pow(1 - t, 2);
      editSceneOpacity = easeT;
    } else if (transitionPhase === 'normal' && normalSceneOpacity < 1) {
      fadeProgress += delta / FADE_DURATION;
      const t = Math.min(fadeProgress, 1);
      const easeT = 1 - Math.pow(1 - t, 2);
      normalSceneOpacity = easeT;
    }
  });

  // Track previous section edit mode state to detect transitions
  let wasInSectionEditMode = $state(false);

  // Section edit mode center (center of print bed / game container)
  let sectionEditModeCenter = $derived.by(() => ({
    x: 0,
    z: printBedSize / 2
  }));

  // Start section edit mode fade transition
  $effect(() => {
    const currentSectionEditMode = isSectionLayoutEditMode;

    untrack(() => {
      if (!camera.current) return;
      const cam = camera.current as THREE.PerspectiveCamera;

      if (currentSectionEditMode && !wasInSectionEditMode) {
        // Entering section edit mode - start fading out normal scene
        savedSectionCameraPosition = cam.position.clone();
        savedSectionCameraTarget = new THREE.Vector3(0, 0, printBedSize / 2);
        sectionTransitionPhase = 'fading-to-edit';
        sectionFadeProgress = 0;
      } else if (!currentSectionEditMode && wasInSectionEditMode) {
        // Exiting section edit mode - start fading out edit scene
        sectionTransitionPhase = 'fading-to-normal';
        sectionFadeProgress = 0;
      }

      wasInSectionEditMode = currentSectionEditMode;
    });
  });

  // Section edit mode fade transition animation task
  useTask((delta) => {
    if (sectionTransitionPhase === 'normal' || sectionTransitionPhase === 'edit') return;
    if (!camera.current) return;

    const cam = camera.current as THREE.PerspectiveCamera;
    sectionFadeProgress += delta / FADE_DURATION;
    const t = Math.min(sectionFadeProgress, 1);
    const easeT = 1 - Math.pow(1 - t, 2);

    if (sectionTransitionPhase === 'fading-to-edit') {
      if (sectionFadeProgress < 1) {
        sectionNormalSceneOpacity = 1 - easeT;
        sectionEditSceneOpacity = 0;
      } else {
        sectionNormalSceneOpacity = 0;

        // Position camera above game container center
        const editModeHeight = Math.max(printBedSize * 1.5, 400);
        cam.position.set(sectionEditModeCenter.x, editModeHeight, sectionEditModeCenter.z + 0.01);
        cam.lookAt(sectionEditModeCenter.x, 0, sectionEditModeCenter.z);

        sectionFadeProgress = 0;
        sectionEditSceneOpacity = 0;
        sectionTransitionPhase = 'edit';
      }
    } else if (sectionTransitionPhase === 'fading-to-normal') {
      if (sectionFadeProgress < 1) {
        sectionEditSceneOpacity = 1 - easeT;
        sectionNormalSceneOpacity = 0;
      } else {
        sectionEditSceneOpacity = 0;

        if (savedSectionCameraPosition && savedSectionCameraTarget) {
          cam.position.copy(savedSectionCameraPosition);
          cam.lookAt(savedSectionCameraTarget);
        }

        savedSectionCameraPosition = null;
        savedSectionCameraTarget = null;
        sectionFadeProgress = 0;
        sectionNormalSceneOpacity = 0;
        sectionTransitionPhase = 'normal';
      }
    }
  });

  // Section edit mode fade-in task
  useTask((delta) => {
    if (sectionTransitionPhase === 'edit' && sectionEditSceneOpacity < 1) {
      sectionFadeProgress += delta / FADE_DURATION;
      const t = Math.min(sectionFadeProgress, 1);
      const easeT = 1 - Math.pow(1 - t, 2);
      sectionEditSceneOpacity = easeT;
    } else if (sectionTransitionPhase === 'normal' && sectionNormalSceneOpacity < 1) {
      sectionFadeProgress += delta / FADE_DURATION;
      const t = Math.min(sectionFadeProgress, 1);
      const easeT = 1 - Math.pow(1 - t, 2);
      sectionNormalSceneOpacity = easeT;
    }
  });

  // Debug mode: Apply camera settings from URL params
  let debugCameraApplied = $state(false);
  $effect(() => {
    if (!debugMode || !camera.current) return;
    if (debugCameraApplied) return; // Only apply once

    const cam = camera.current as THREE.PerspectiveCamera;

    // Calculate scene center and size for presets
    const sceneCenter = new THREE.Vector3(0, printBedSize * 0.3, printBedSize / 2);
    const sceneSize = printBedSize;

    // Apply camera preset or custom position
    if (cameraPreset) {
      const preset = getPresetCamera(cameraPreset, sceneCenter, sceneSize);
      cam.position.copy(preset.pos);
      cam.lookAt(preset.target);
    } else if (cameraPosition) {
      cam.position.set(cameraPosition[0], cameraPosition[1], cameraPosition[2]);
      if (cameraLookAt) {
        cam.lookAt(cameraLookAt[0], cameraLookAt[1], cameraLookAt[2]);
      } else {
        cam.lookAt(sceneCenter);
      }
    }

    // Apply zoom by moving camera closer/further
    if (cameraZoom && cameraZoom !== 1) {
      const target = cameraLookAt ? new THREE.Vector3(cameraLookAt[0], cameraLookAt[1], cameraLookAt[2]) : sceneCenter;
      const dir = cam.position.clone().sub(target).normalize();
      const dist = cam.position.distanceTo(target) / cameraZoom;
      cam.position.copy(target).add(dir.multiplyScalar(dist));
    }

    cam.updateProjectionMatrix();
    debugCameraApplied = true;
  });

  // Generate a display label from a counter stack
  function getStackLabel(stack: CounterStack): string {
    // Use user-provided label if available
    if (stack.label) {
      return `${stack.label} x${stack.count}`;
    }
    // Fall back to shape name
    const shapeName = stack.shape === 'custom' ? (stack.customShapeName ?? 'custom') : stack.shape;
    return `${shapeName} x${stack.count}`;
  }

  function getCardStackLabel(stack: CardStack): string {
    return `cards x${stack.count}`;
  }

  // Update label rotation each frame to face the camera (true billboard)
  // Also track camera quaternion for ViewCube sync
  useTask(() => {
    if (camera.current) {
      // Copy the camera's quaternion so text always faces the camera directly
      const q = camera.current.quaternion;
      labelQuaternion = [q.x, q.y, q.z, q.w];
      // Notify ViewCube of camera orientation changes
      onCameraQuaternionChange?.([q.x, q.y, q.z, q.w]);
    }
  });

  // Expose capture function when Threlte is ready
  $effect(() => {
    if (onCaptureReady && renderer && scene && camera.current) {
      const captureFunc = (options: CaptureOptions & { bounds?: { width: number; depth: number; height: number } }) => {
        const cam = camera.current as THREE.PerspectiveCamera;

        // If bounds provided, temporarily reposition camera for optimal framing
        if (options.bounds && cam.isPerspectiveCamera) {
          const savedPosition = cam.position.clone();
          const savedQuaternion = cam.quaternion.clone();
          const savedUp = cam.up.clone();

          // Top-down view: position camera directly above looking down
          const trayWidth = options.bounds.width;
          const trayDepth = options.bounds.depth;
          const captureAspect = options.width / options.height;

          // For 16:9 capture, rotate view 90° if tray is deeper than wide
          // This maximizes tray size by aligning longer dimension with wider frame edge
          const shouldRotate = trayDepth > trayWidth;
          const effectiveWidth = shouldRotate ? trayDepth : trayWidth;
          const effectiveDepth = shouldRotate ? trayWidth : trayDepth;

          // Camera FOV is vertical (50 degrees)
          const vFovRad = (50 * Math.PI) / 180;
          // Calculate horizontal FOV based on aspect ratio
          const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * captureAspect);

          // Calculate distance needed to fit dimensions in frame
          const distanceForWidth = effectiveWidth / 2 / Math.tan(hFovRad / 2);
          const distanceForDepth = effectiveDepth / 2 / Math.tan(vFovRad / 2);

          // Use the larger distance with padding for labels
          const distance = Math.max(distanceForWidth, distanceForDepth) * 1.4;

          // Position camera directly above origin (meshOffset centers the tray at origin)
          cam.position.set(0, distance, 0);
          cam.up.set(0, 0, -1);
          cam.lookAt(0, 0, 0);
          // Rotate view 90° around the camera's view axis if tray is deeper than wide
          if (shouldRotate) {
            cam.rotateZ(Math.PI / 2);
          }
          cam.updateProjectionMatrix();

          // Capture
          const dataUrl = captureSceneToDataUrl(renderer, scene, cam, options);

          // Restore camera
          cam.position.copy(savedPosition);
          cam.quaternion.copy(savedQuaternion);
          cam.up.copy(savedUp);
          cam.updateProjectionMatrix();

          return dataUrl;
        }

        return captureSceneToDataUrl(renderer, scene, cam, options);
      };

      // Expose capture function and capture mode setter
      const captureApi = Object.assign(captureFunc, {
        setCaptureMode: (mode: boolean) => {
          captureMode = mode;
        }
      });
      onCaptureReady(captureApi);
    }
  });

  // Create rounded triangle geometry for counter previews
  // Matches the JSCAD hull-of-circles approach from counterTray.ts
  function createRoundedTriangleGeometry(side: number, thickness: number, cornerRadius: number): BufferGeometry {
    const r = cornerRadius;
    const triHeight = side * (Math.sqrt(3) / 2);

    // Circle centers matching JSCAD counterTray.ts createTrianglePrism
    const insetX = side / 2 - r;
    const insetYBottom = -triHeight / 2 + r;
    const insetYTop = triHeight / 2 - r * 2;

    const BL = { x: -insetX, y: insetYBottom };
    const BR = { x: insetX, y: insetYBottom };
    const T = { x: 0, y: insetYTop };

    // Calculate direction vectors and perpendiculars for tangent points
    // Left edge: BL to T
    const BL_T_len = Math.sqrt((T.x - BL.x) ** 2 + (T.y - BL.y) ** 2);
    const BL_T_dir = { x: (T.x - BL.x) / BL_T_len, y: (T.y - BL.y) / BL_T_len };
    const BL_T_perp = { x: -BL_T_dir.y, y: BL_T_dir.x }; // perpendicular (outward)

    // Right edge: T to BR
    const T_BR_len = Math.sqrt((BR.x - T.x) ** 2 + (BR.y - T.y) ** 2);
    const T_BR_dir = { x: (BR.x - T.x) / T_BR_len, y: (BR.y - T.y) / T_BR_len };
    const T_BR_perp = { x: -T_BR_dir.y, y: T_BR_dir.x }; // perpendicular (outward)

    // Tangent points
    const BL_bottom = { x: BL.x, y: BL.y - r };
    const BL_left = { x: BL.x + r * BL_T_perp.x, y: BL.y + r * BL_T_perp.y };
    const T_left = { x: T.x + r * BL_T_perp.x, y: T.y + r * BL_T_perp.y };
    const T_right = { x: T.x + r * T_BR_perp.x, y: T.y + r * T_BR_perp.y };
    const BR_right = { x: BR.x + r * T_BR_perp.x, y: BR.y + r * T_BR_perp.y };
    const BR_bottom = { x: BR.x, y: BR.y - r };

    // Angles for arcs (from center to tangent point)
    const angleBL_bottom = Math.atan2(BL_bottom.y - BL.y, BL_bottom.x - BL.x);
    const angleBL_left = Math.atan2(BL_left.y - BL.y, BL_left.x - BL.x);
    const angleT_left = Math.atan2(T_left.y - T.y, T_left.x - T.x);
    const angleT_right = Math.atan2(T_right.y - T.y, T_right.x - T.x);
    const angleBR_right = Math.atan2(BR_right.y - BR.y, BR_right.x - BR.x);
    const angleBR_bottom = Math.atan2(BR_bottom.y - BR.y, BR_bottom.x - BR.x);

    const shape = new THREE.Shape();

    // Start at bottom-left tangent point
    shape.moveTo(BL_bottom.x, BL_bottom.y);

    // Bottom edge to BR
    shape.lineTo(BR_bottom.x, BR_bottom.y);

    // Arc around BR (clockwise from bottom to right-edge tangent)
    shape.absarc(BR.x, BR.y, r, angleBR_bottom, angleBR_right, false);

    // Right edge to T
    shape.lineTo(T_right.x, T_right.y);

    // Arc around T (clockwise from right to left)
    shape.absarc(T.x, T.y, r, angleT_right, angleT_left, false);

    // Left edge to BL
    shape.lineTo(BL_left.x, BL_left.y);

    // Arc around BL (clockwise from left to bottom)
    shape.absarc(BL.x, BL.y, r, angleBL_left, angleBL_bottom, false);

    const extrudeSettings = {
      depth: thickness,
      bevelEnabled: false
    };

    const geom = new THREE.ExtrudeGeometry(shape, extrudeSettings);
    // Center the geometry along extrusion axis, and adjust Y for asymmetric top inset
    geom.translate(0, r / 2, -thickness / 2);
    return geom;
  }

  // Interior offset from box origin (wall + tolerance)
  let interiorStartOffset = $derived(boxWallThickness + boxTolerance);

  // Helper to get geometry bounds
  function getGeomBounds(geom: BufferGeometry | null): THREE.Box3 | null {
    if (!geom) return null;
    geom.computeBoundingBox();
    return geom.boundingBox;
  }

  // Individual geometry bounds
  let boxBounds = $derived(getGeomBounds(boxGeometry));
  let lidBounds = $derived(getGeomBounds(lidGeometry));
  let geometryBounds = $derived(getGeomBounds(geometry));
  let trayLidBounds = $derived(getGeomBounds(trayLidGeometry));

  // Gap between objects in side-by-side view
  const sideGap = 20;

  // Single-tray view: a tray with its own lid shows the lid next to it. The two sit along the
  // tray's shorter side (smallest footprint, so they fit the game container area) and the pair is
  // centred. Offsets are in scene units: x to the right, z toward the front.
  let trayLidLayout = $derived.by(() => {
    if (!trayLidBounds || !geometryBounds) return { trayX: 0, trayZ: 0, lidX: 0, lidZ: 0 };
    const trayWidth = geometryBounds.max.x - geometryBounds.min.x;
    const trayDepth = geometryBounds.max.y - geometryBounds.min.y;
    if (trayWidth > trayDepth) {
      // Long in X: lid goes behind the tray
      const shift = (trayLidBounds.max.y - trayLidBounds.min.y + sideGap) / 2;
      return { trayX: 0, trayZ: shift, lidX: 0, lidZ: shift - trayDepth - sideGap };
    }
    // Long in depth (or square): lid goes to the right of the tray
    const shift = (trayLidBounds.max.x - trayLidBounds.min.x + sideGap) / 2;
    return { trayX: -shift, trayZ: 0, lidX: -shift + trayWidth + sideGap, lidZ: 0 };
  });

  // Calculate total depth of trays group (accounting for bin-packing)
  let traysGroupDepth = $derived.by(() => {
    if (allTrays.length === 0) return 0;
    // With bin-packing, trays can share rows. Total depth is max(y + depth)
    return Math.max(...allTrays.map((t) => t.placement.y + t.placement.dimensions.depth));
  });

  // Calculate side-by-side positions for "All" view (box | trays-in-box | lid)
  // After -90° X rotation, geometry spans from position.z - depth to position.z
  // Base Z offset ensures consistent positioning with other views
  let sidePositions = $derived.by(() => {
    const baseZ = printBedSize / 2;
    if (!showAllTrays || exploded) {
      return {
        box: { x: 0, z: baseZ },
        traysGroup: { x: 0, z: baseZ },
        lid: { x: 0, z: baseZ }
      };
    }

    // In "All" mode, show: Box | Trays (stacked) | Lid
    // Each at their own X position, with consistent Z base offset
    const items: { key: string; width: number; depth: number }[] = [];

    if (boxGeometry && boxBounds) {
      items.push({
        key: 'box',
        width: boxBounds.max.x - boxBounds.min.x,
        depth: boxBounds.max.y - boxBounds.min.y
      });
    }

    // Trays group
    if (allTrays.length > 0) {
      const maxTrayWidth = Math.max(...allTrays.map((t) => t.placement.dimensions.width));
      items.push({
        key: 'traysGroup',
        width: maxTrayWidth,
        depth: traysGroupDepth
      });
    }

    if (lidGeometry && lidBounds) {
      items.push({
        key: 'lid',
        width: lidBounds.max.x - lidBounds.min.x,
        depth: lidBounds.max.y - lidBounds.min.y
      });
    }

    const totalWidth = items.reduce((sum, w) => sum + w.width, 0) + (items.length - 1) * sideGap;
    let currentX = -totalWidth / 2;
    const positions = {
      box: { x: 0, z: baseZ },
      traysGroup: { x: 0, z: baseZ },
      lid: { x: 0, z: baseZ }
    };

    for (const item of items) {
      if (item.key === 'box' || item.key === 'traysGroup' || item.key === 'lid') {
        positions[item.key] = {
          x: currentX + item.width / 2,
          z: item.depth + baseZ // Depth offset plus base for consistency
        };
      }
      currentX += item.width + sideGap;
    }

    return positions;
  });

  // Calculate positions for all boxes in multi-box view (using print bed size for spacing)
  let boxPositions = $derived.by(() => {
    if (!showAllBoxes || allBoxes.length === 0) return [];

    // Each box gets its own print bed, so use printBedSize for arrangement
    const bedDims = allBoxes.map(() => ({
      width: printBedSize,
      depth: printBedSize
    }));

    return arrangeBoxes(bedDims, sideGap);
  });

  // Combined bounds for camera positioning
  let allGeometries = $derived.by(() => {
    const geoms: BufferGeometry[] = [];
    if (geometry) geoms.push(geometry);
    if (boxGeometry) geoms.push(boxGeometry);
    if (lidGeometry) geoms.push(lidGeometry);
    for (const t of allTrays) {
      geoms.push(t.geometry);
    }
    return geoms;
  });

  let combinedBounds = $derived.by(() => {
    if (allGeometries.length === 0) return null;

    const box = new THREE.Box3();
    for (const geom of allGeometries) {
      geom.computeBoundingBox();
      if (geom.boundingBox) {
        box.union(geom.boundingBox);
      }
    }
    return box;
  });

  // Mesh offset for geometry centering - includes printBedSize/2 base offset
  // so all views (single tray, box, dimensions) use consistent positioning
  let meshOffset = $derived.by(() => {
    const baseZ = printBedSize / 2;
    if (!combinedBounds) return { x: 0, z: baseZ };
    return {
      x: -(combinedBounds.max.x + combinedBounds.min.x) / 2,
      z: (combinedBounds.max.y + combinedBounds.min.y) / 2 + baseZ
    };
  });

  // Edit mode bounds from layout editor (interior size, accounting for walls)
  let editBoundsWidth = $derived(layoutEditorState.boundsWidth);
  let editBoundsDepth = $derived(layoutEditorState.boundsDepth);

  // Edit mode center - uses interior bounds, not print bed size
  let editModeCenter = $derived.by(() => {
    return {
      x: meshOffset.x + interiorStartOffset + editBoundsWidth / 2,
      z: meshOffset.z - interiorStartOffset - editBoundsDepth / 2
    };
  });

  // Log edit mode center changes
  // Exploded view offsets - lid slides out first, then trays lift
  // Lid slides along longest dimension of box
  let explodedOffset = $derived.by(() => {
    if (!exploded)
      return {
        box: 0,
        trays: 0,
        lidY: 0,
        lidSlideX: 0,
        lidSlideZ: 0,
        maxSlideX: 0,
        maxSlideZ: 0,
        slidesAlongX: false
      };
    // Get box dimensions for positioning
    const boxHeight = boxBounds ? boxBounds.max.z - boxBounds.min.z : 0;
    const boxWidth = boxBounds ? boxBounds.max.x - boxBounds.min.x : 0;
    const boxDepth = boxBounds ? boxBounds.max.y - boxBounds.min.y : 0;
    // Lid lip height = wall thickness
    const lipHeight = boxWallThickness;

    // Determine slide direction based on longest dimension
    const slidesAlongX = boxWidth > boxDepth;

    // Two-phase explosion:
    // Phase 1 (0-50%): Lid slides out
    // Phase 2 (50-100%): Trays lift up
    const slidePhase = Math.min(explosionAmount / 50, 1);
    const liftPhase = Math.max((explosionAmount - 50) / 50, 0);

    // Lid slides out along longest dimension
    const slideLength = slidesAlongX ? boxWidth : boxDepth;
    const maxSlideDistance = slideLength + boxHeight * 0.5;
    const lidSlideDistance = maxSlideDistance * slidePhase;
    const trayLiftDistance = boxHeight * liftPhase;

    return {
      box: 0,
      trays: trayLiftDistance,
      lidY: boxHeight - lipHeight,
      lidSlideX: slidesAlongX ? lidSlideDistance : 0,
      lidSlideZ: slidesAlongX ? 0 : lidSlideDistance,
      maxSlideX: slidesAlongX ? maxSlideDistance : 0,
      maxSlideZ: slidesAlongX ? 0 : maxSlideDistance,
      slidesAlongX
    };
  });

  // Get live tray color from project store (for reactive updates)
  function getTrayColor(trayId: string, fallbackIndex: number): string {
    const project = getProject();
    for (const section of project.sections) {
      for (const box of section.boxes) {
        const tray = box.trays.find((t) => t.id === trayId);
        if (tray?.color) return tray.color;
      }
      const looseTray = section.looseTrays.find((t) => t.id === trayId);
      if (looseTray?.color) return looseTray.color;
    }
    return TRAY_COLORS[fallbackIndex % TRAY_COLORS.length];
  }
</script>

<T.PerspectiveCamera makeDefault position={[printBedSize * 1.0, printBedSize * 0.8, printBedSize * 1.5]} fov={50}>
  {@const isTransitioning =
    transitionPhase === 'fading-to-edit' ||
    transitionPhase === 'fading-to-normal' ||
    (transitionPhase === 'edit' && editSceneOpacity < 1) ||
    (transitionPhase === 'normal' && normalSceneOpacity < 1) ||
    sectionTransitionPhase === 'fading-to-edit' ||
    sectionTransitionPhase === 'fading-to-normal' ||
    (sectionTransitionPhase === 'edit' && sectionEditSceneOpacity < 1) ||
    (sectionTransitionPhase === 'normal' && sectionNormalSceneOpacity < 1)}
  {@const anyEditMode = visualEditMode || visualSectionEditMode}
  {@const editTarget: [number, number, number] = visualSectionEditMode
    ? [sectionEditModeCenter.x, 0, sectionEditModeCenter.z]
    : visualEditMode
      ? [editModeCenter.x, 0, editModeCenter.z]
      : [0, 0, printBedSize / 2]}
  <OrbitControls
    target={editTarget}
    enableDamping={!isTransitioning && !debugMode}
    enabled={!isTransitioning && !debugMode}
    enableRotate={!anyEditMode && !isTransitioning && !debugMode && !projectLayoutEditorState.isDragging}
    enablePan={!anyEditMode && !isTransitioning && !debugMode && !projectLayoutEditorState.isDragging}
    enableZoom={!isTransitioning && !debugMode}
  />
  <!-- Fade overlay - positioned in front of camera, fades to black during transitions -->
  {#if fadeOverlayOpacity > 0}
    <T.Mesh position.z={-1} renderOrder={999}>
      <T.PlaneGeometry args={[10, 10]} />
      <T.MeshBasicMaterial
        color="#1a1a1a"
        transparent
        opacity={fadeOverlayOpacity}
        depthTest={false}
        depthWrite={false}
      />
    </T.Mesh>
  {/if}
</T.PerspectiveCamera>

<SceneLighting preset="default" />

<!-- Background grid for multi-box/all-sections view (subtle, at world origin for alignment) -->
{#if (showAllBoxes || showAllSections) && !hidePrintBed}
  <Grid
    position.y={-0.51}
    cellColor="#2a2a2a"
    sectionColor="#5a3530"
    sectionThickness={1}
    cellSize={10}
    sectionSize={50}
    gridSize={[2000, 2000]}
    fadeDistance={1000}
    fadeStrength={2}
  />
{/if}

<!-- Invisible interaction plane for deselecting in edit mode -->
{#if visualEditMode}
  <T.Mesh
    rotation.x={-Math.PI / 2}
    position.x={editModeCenter.x}
    position.y={-0.6}
    position.z={editModeCenter.z}
    onpointerdown={() => {
      selectTray(null);
    }}
  >
    <T.PlaneGeometry args={[editBoundsWidth, editBoundsDepth]} />
    <T.MeshBasicMaterial visible={false} />
  </T.Mesh>
{/if}

<!-- Multi-box view: All boxes arranged side by side with their own bed planes -->
{#if !generating && showAllBoxes && !showAllSections && allBoxes.length > 0}
  {#each allBoxes as boxData, boxIndex (boxData.boxId)}
    {@const boxPos = boxPositions[boxIndex]}
    {@const xOffset = boxPos?.x ?? 0}
    {@const zOffset = printBedSize / 2}
    {@const cumulativeTrayIdx = allBoxes.slice(0, boxIndex).reduce((sum, b) => sum + b.trayGeometries.length, 0)}

    <!-- Print bed for this box -->
    <PrintBed
      width={gameContainerWidth}
      depth={gameContainerDepth}
      title={boxData.boxName}
      position={[xOffset, 0, zOffset]}
    />

    <!-- Box assembly (box + trays, no lid in this view) -->
    <T.Group position.x={xOffset} position.y={0} position.z={zOffset}>
      <BoxAssembly
        boxGeometry={boxData.boxGeometry}
        lidGeometry={null}
        trayGeometries={boxData.trayGeometries}
        boxDimensions={boxData.boxDimensions}
        wallThickness={boxWallThickness}
        tolerance={boxTolerance}
        floorThickness={boxFloorThickness}
        showCounters={showCounters && !isLayoutEditMode}
        showLid={false}
        {triangleCornerRadius}
        {onTrayClick}
        onTrayDoubleClick={isLayoutEditMode ? undefined : onTrayDoubleClick}
        trayIndexOffset={cumulativeTrayIdx}
      />
    </T.Group>
  {/each}
{/if}

<!-- All sections view: every section at its place in the game container, with dynamic separation -->
{#if !generating && showAllSections && shownLayout && shownLayout.sections.length > 0}
  <!-- Calculate explosion phases: 0-50% = vertical separation, 50-100% = horizontal explosion -->
  {@const verticalPhase = Math.min(shownExplosionAmount / 50, 1)}
  {@const horizontalPhase = Math.max((shownExplosionAmount - 50) / 50, 0)}
  {@const sectionSeparation = 20 * verticalPhase}
  {@const arranged = shownLayout.arranged}
  {@const sectionCount = shownLayout.sections.length}

  <!-- Print bed showing game container bounds -->
  <PrintBed
    width={gameContainerWidth}
    depth={gameContainerDepth}
    title={viewTitle}
    position={[0, 0, printBedSize / 2]}
  />

  <!-- Game container volume (only when it has a height) -->
  {#if gameContainerHeight}
    <GameContainerWireframe
      width={gameContainerWidth}
      depth={gameContainerDepth}
      height={gameContainerHeight}
      position={[0, 0, printBedSize / 2]}
      exceeded={layoutExceedsHeight}
      dimmed={shownExplosionAmount > 0}
      {labelQuaternion}
      {monoFont}
    />
  {/if}

  {#each shownLayout.sections as placed (placed.sectionId)}
    <!-- Sections separate by stack level; with full slices the level is the section's index -->
    {@const yOffset = placed.z + sectionSeparation * placed.level}
    {@const sectionMultiplier = sectionCount > 1 ? (placed.level + 1) / sectionCount : 1}
    {@const baseOffset = horizontalPhase * placed.level * 40}
    <!-- Placed sections explode as a unit; full slices explode item by item as before -->
    {@const push = arranged
      ? sectionExplosionOffset(placed, horizontalPhase * sectionMultiplier, baseOffset)
      : { x: 0, y: 0 }}
    <T.Group
      position.x={containerOffsetX + placed.originX + push.x}
      position.y={yOffset}
      position.z={containerOffsetZ - placed.originY - push.y}
      rotation.y={(placed.rotation * Math.PI) / 180}
    >
      <!-- SectionContent draws in container-centred coordinates; undo that so the group above can
           place and turn the section about its own origin -->
      <T.Group position.x={-containerOffsetX} position.z={-containerOffsetZ}>
        <SectionContent
          boxPlacements={placed.arrangement.boxes}
          looseTrayPlacements={placed.arrangement.looseTrays}
          allBoxGeometries={allBoxes}
          allLooseTrayGeometries={allLooseTrays}
          {gameContainerWidth}
          {gameContainerDepth}
          {printBedSize}
          wallThickness={boxWallThickness}
          tolerance={boxTolerance}
          floorThickness={boxFloorThickness}
          showCounters={showCounters && !isLayoutEditMode}
          showLid={true}
          sectionName={arranged || isProjectLayoutEditMode ? '' : placed.name}
          sectionHeight={placed.height}
          showLabel={true}
          labelQuaternion={sectionLabelQuaternion(placed.rotation, labelQuaternion)}
          {monoFont}
          onTrayClick={isProjectLayoutEditMode ? undefined : onTrayClick}
          onTrayDoubleClick={isLayoutEditMode || isProjectLayoutEditMode ? undefined : onTrayDoubleClick}
          onBoxDoubleClick={isLayoutEditMode || isProjectLayoutEditMode ? undefined : onBoxDoubleClick}
          horizontalExplosion={arranged ? 0 : horizontalPhase * sectionMultiplier}
          sectionBaseOffset={arranged ? 0 : baseOffset}
        />
      </T.Group>
    </T.Group>

    <!-- Height indicator beside the container, on the side the section is nearer -->
    {#if (arranged || isProjectLayoutEditMode) && placed.items.length > 0}
      {@const onLeft = placed.world.x + placed.world.width / 2 <= gameContainerWidth / 2}
      <SectionHeightIndicator
        position={[
          onLeft
            ? containerOffsetX - 15 + Math.min(push.x, 0)
            : containerOffsetX + gameContainerWidth + 15 + Math.max(push.x, 0),
          yOffset,
          containerOffsetZ - placed.world.y - push.y
        ]}
        height={placed.height}
        name={placed.name}
        side={onLeft ? 'left' : 'right'}
        {labelQuaternion}
        {monoFont}
      />
    {/if}

    <!-- Tint items that overlap another section (red) or carry a layout warning (amber) -->
    {#each placed.worldItems as item (item.id)}
      {@const severity = layoutIssueItems[placed.sectionId]?.[item.id]}
      {#if severity}
        <T.Mesh
          position.x={containerOffsetX + item.world.x + item.world.width / 2 + push.x}
          position.y={yOffset + item.world.height / 2}
          position.z={containerOffsetZ - item.world.y - item.world.depth / 2 - push.y}
          raycast={() => null}
          renderOrder={10}
        >
          <T.BoxGeometry args={[item.world.width + 0.6, item.world.height + 0.6, item.world.depth + 0.6]} />
          <T.MeshBasicMaterial
            color={severity === 'error' ? '#ff3b30' : '#ffb020'}
            transparent
            opacity={severity === 'error' ? 0.45 : 0.28}
            depthWrite={false}
          />
        </T.Mesh>
      {/if}
    {/each}
  {/each}

  <!-- Project layout editing: hit boxes, selection, lift handle and snap guides -->
  {#if isProjectLayoutEditMode}
    <ProjectLayoutEditorScene {gameContainerWidth} {gameContainerDepth} {printBedSize} />
  {/if}
{/if}

<!-- Section view: Boxes and loose trays arranged on game container -->
{#if !generating && showSectionView}
  <!-- Grid background for section view (large, subtle) -->
  <Grid
    position.y={-0.51}
    cellColor="#2a2a2a"
    sectionColor="#5a3530"
    sectionThickness={1}
    cellSize={10}
    sectionSize={50}
    gridSize={[2000, 2000]}
    fadeDistance={800}
    fadeStrength={1}
  />

  <!-- Print bed showing game container bounds -->
  <PrintBed
    width={gameContainerWidth}
    depth={gameContainerDepth}
    title={viewTitle}
    position={[0, 0, printBedSize / 2]}
  />

  {#if visualSectionEditMode}
    <!-- Section layout editor scene -->
    <SectionLayoutEditorScene
      allBoxGeometries={allBoxes}
      allLooseTrayGeometries={allLooseTrays}
      {gameContainerWidth}
      {gameContainerDepth}
      {boxWallThickness}
      {boxTolerance}
      {boxFloorThickness}
      {printBedSize}
    />
  {:else}
    <!-- Normal section content -->
    <SectionContent
      boxPlacements={sectionBoxPlacements}
      looseTrayPlacements={sectionLooseTrayPlacements}
      allBoxGeometries={allBoxes}
      allLooseTrayGeometries={allLooseTrays}
      {gameContainerWidth}
      {gameContainerDepth}
      {printBedSize}
      wallThickness={boxWallThickness}
      tolerance={boxTolerance}
      floorThickness={boxFloorThickness}
      {showCounters}
      showLid={true}
      sectionName={viewTitle}
      showLabel={true}
      {labelQuaternion}
      {monoFont}
      {onTrayClick}
      {onTrayDoubleClick}
      {onBoxDoubleClick}
    />
  {/if}
{/if}

<!-- Box geometry (single box view) - hidden during edit mode -->
{#if !generating && boxGeometry && !showAllBoxes && !showSectionView && !visualEditMode}
  {@const boxWidth = boxBounds ? boxBounds.max.x - boxBounds.min.x : 0}
  <T.Mesh
    geometry={boxGeometry}
    rotation.x={-Math.PI / 2}
    position.x={showAllTrays && !exploded ? sidePositions.box.x - boxWidth / 2 : meshOffset.x}
    position.y={explodedOffset.box}
    position.z={showAllTrays && !exploded ? sidePositions.box.z : meshOffset.z}
    onclick={() => onTrayClick?.(null)}
  >
    <T.MeshStandardMaterial color="#333333" roughness={0.6} metalness={0.1} side={THREE.DoubleSide} />
  </T.Mesh>
{/if}

<!-- Layout Edit Mode: Render trays from working placements with selection -->
{#if !generating}
  {#if visualEditMode && workingPlacements.length > 0}
    {#each workingPlacements as placement, i (placement.trayId)}
      {@const dims = getEffectiveDimensions(placement)}
      {@const trayData = allTrays.find((t) => t.trayId === placement.trayId)}
      {@const isSelected = placement.trayId === layoutSelectedTrayId}
      {@const isHovered = placement.trayId === editModeHoveredTrayId}
      {@const isRotated = placement.rotation === 90 || placement.rotation === 270}
      <!-- Position: use current meshOffset - camera animates to match this position -->
      {@const groupX = meshOffset.x + interiorStartOffset + placement.x + (isRotated ? dims.width : 0)}
      {@const groupY = 0}
      {@const groupZ = meshOffset.z - interiorStartOffset - placement.y}
      {#if trayData}
        <!-- Get actual geometry dimensions (un-rotate if bin-packing rotated it) -->
        {@const binPackRotated = trayData.placement.rotated}
        {@const layoutDims = trayData.placement.dimensions}
        {@const geomWidth = binPackRotated ? layoutDims.depth : layoutDims.width}
        {@const geomDepth = binPackRotated ? layoutDims.width : layoutDims.depth}
        {@const geomHeight = layoutDims.height}
        <T.Group position.x={groupX} position.y={groupY} position.z={groupZ} rotation.y={isRotated ? Math.PI / 2 : 0}>
          <!-- Tray geometry (same as normal rendering) -->
          <T.Mesh geometry={trayData.geometry} rotation.x={-Math.PI / 2}>
            <T.MeshStandardMaterial
              color={isSelected ? '#ffffff' : getTrayColor(placement.trayId, i)}
              roughness={0.6}
              metalness={0.1}
              side={THREE.DoubleSide}
              emissive={isSelected ? '#2060c0' : isHovered ? '#404040' : '#000000'}
              emissiveIntensity={isSelected ? 0.3 : isHovered ? 0.15 : 0}
            />
          </T.Mesh>
          <!-- Invisible hit box for interaction - uses actual geometry dimensions -->
          <T.Mesh
            visible={false}
            rotation.x={-Math.PI / 2}
            position.x={geomWidth / 2}
            position.y={geomHeight / 2}
            position.z={-geomDepth / 2}
            onpointerdown={(e: IntersectionEvent<PointerEvent>) => {
              e.stopPropagation();
              selectTray(placement.trayId);

              // Start drag - store the intersection point for delta calculation
              const point = e.point;
              pendingDrag = {
                trayId: placement.trayId,
                startX: point ? point.x : placement.x,
                startY: point ? point.z : -placement.y,
                originalTrayX: placement.x,
                originalTrayY: placement.y
              };
              actualDrag = false;
            }}
            onpointerenter={() => {
              editModeHoveredTrayId = placement.trayId;
            }}
            onpointerleave={() => {
              editModeHoveredTrayId = null;
            }}
          >
            <T.BoxGeometry args={[geomWidth, geomDepth, geomHeight]} />
            <T.MeshBasicMaterial transparent opacity={0} />
          </T.Mesh>
          <!-- Selection wireframe - uses actual geometry dimensions -->
          {#if isSelected}
            {@const edgesGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(geomWidth, geomDepth, geomHeight))}
            <T.LineSegments
              rotation.x={-Math.PI / 2}
              position.x={geomWidth / 2}
              position.y={geomHeight / 2}
              position.z={-geomDepth / 2}
              geometry={edgesGeom}
              oncreate={(ref) => {
                ref.computeLineDistances();
              }}
            >
              <T.LineDashedMaterial color="#ffffff" dashSize={3} gapSize={2} />
            </T.LineSegments>
          {/if}
        </T.Group>
      {/if}
    {/each}

    <!-- Interaction plane for drag tracking - covers the print bed area -->
    <!-- This catches pointermove and pointerup when the pointer leaves the tray meshes -->
    <T.Mesh
      rotation.x={-Math.PI / 2}
      position.x={editModeCenter.x}
      position.y={-0.1}
      position.z={editModeCenter.z}
      onpointerdown={handlePlanePointerDown}
      onpointermove={handlePlanePointerMove}
      onpointerup={handlePlanePointerUp}
    >
      <T.PlaneGeometry args={[printBedSize * 2, printBedSize * 2]} />
      <T.MeshBasicMaterial visible={false} />
    </T.Mesh>

    <!-- Snap guides - use meshOffset to match tray positions -->
    {#each snapGuides as guide, guideIdx (guideIdx)}
      {@const offsetX = meshOffset.x + interiorStartOffset}
      {@const offsetZ = meshOffset.z - interiorStartOffset}
      {@const geometry = new THREE.BufferGeometry().setFromPoints(
        guide.type === 'vertical'
          ? [
              new THREE.Vector3(offsetX + guide.position, 0.5, offsetZ - guide.start),
              new THREE.Vector3(offsetX + guide.position, 0.5, offsetZ - guide.end)
            ]
          : [
              new THREE.Vector3(offsetX + guide.start, 0.5, offsetZ - guide.position),
              new THREE.Vector3(offsetX + guide.end, 0.5, offsetZ - guide.position)
            ]
      )}
      <T.Line args={[geometry]}>
        <T.LineBasicMaterial color="#c9503c" />
      </T.Line>
    {/each}
    <!-- All trays with positions (when showAllTrays is true, single box view) -->
  {:else if showAllTrays && !showAllBoxes && !showSectionView && allTrays.length > 0}
    {@const maxTrayWidth = Math.max(...allTrays.map((t) => t.placement.dimensions.width))}
    {@const maxTrayHeight = Math.max(...allTrays.map((t) => t.placement.dimensions.height))}
    {@const liftPhase = Math.max((explosionAmount - 50) / 50, 0)}
    {@const traySpacing = liftPhase * maxTrayHeight * 1.2}
    {#each allTrays as trayData, i (trayData.trayId)}
      {@const placement = trayData.placement}
      {@const isRotated = placement.rotated}
      {@const groupX = exploded
        ? meshOffset.x + interiorStartOffset + placement.x + (isRotated ? placement.dimensions.width : 0)
        : sidePositions.traysGroup.x - maxTrayWidth / 2 + placement.x + (isRotated ? placement.dimensions.width : 0)}
      {@const groupY = exploded ? boxFloorThickness + explodedOffset.trays + i * traySpacing : 0}
      {@const groupZ = exploded ? meshOffset.z - interiorStartOffset - placement.y : traysGroupDepth - placement.y}
      <T.Group position.x={groupX} position.y={groupY} position.z={groupZ} rotation.y={isRotated ? Math.PI / 2 : 0}>
        <T.Mesh
          geometry={trayData.geometry}
          rotation.x={-Math.PI / 2}
          onclick={(e: IntersectionEvent<MouseEvent>) => {
            e.stopPropagation();
            const dims = trayData.placement.dimensions;
            onTrayClick?.({
              trayId: trayData.trayId,
              name: trayData.name,
              letter: trayData.trayLetter ?? getTrayLetter(i),
              width: dims.width,
              depth: dims.depth,
              height: dims.height,
              color: getTrayColor(trayData.trayId, i)
            });
          }}
          ondblclick={() => {
            if (!isLayoutEditMode) {
              onTrayDoubleClick?.(trayData.trayId);
            }
          }}
        >
          <T.MeshStandardMaterial
            color={getTrayColor(trayData.trayId, i)}
            roughness={0.6}
            metalness={0.1}
            side={THREE.DoubleSide}
          />
        </T.Mesh>
        {#if trayData.lidGeometry}
          <TrayLidMesh
            lidGeometry={trayData.lidGeometry}
            trayGeometry={trayData.geometry}
            color={getTrayColor(trayData.trayId, i)}
          />
        {/if}
      </T.Group>
    {/each}
  {:else if geometry && !showSectionView}
    <!-- Single selected tray -->
    {#if selectedTrayIsReserved}
      <!-- Reserved space: cross-hatched, not printed -->
      <T.Mesh
        {geometry}
        material={getHatchMaterial()}
        rotation.x={-Math.PI / 2}
        position.x={meshOffset.x}
        position.y={0}
        position.z={meshOffset.z}
      />
    {:else}
      <T.Mesh
        {geometry}
        rotation.x={-Math.PI / 2}
        position.x={meshOffset.x + trayLidLayout.trayX}
        position.y={0}
        position.z={meshOffset.z + trayLidLayout.trayZ}
      >
        <T.MeshStandardMaterial
          color={getTrayColor(selectedTrayId, 0)}
          roughness={0.6}
          metalness={0.1}
          side={THREE.DoubleSide}
        />
      </T.Mesh>
      {#if trayLidGeometry}
        <!-- The tray's own lid, beside it as printed (top face down) so the cups stay visible -->
        <T.Mesh
          geometry={trayLidGeometry}
          rotation.x={-Math.PI / 2}
          position.x={meshOffset.x + trayLidLayout.lidX}
          position.y={0}
          position.z={meshOffset.z + trayLidLayout.lidZ}
        >
          <T.MeshStandardMaterial
            color={getTrayColor(selectedTrayId, 0)}
            roughness={0.6}
            metalness={0.1}
            side={THREE.DoubleSide}
          />
        </T.Mesh>
      {/if}
    {/if}
  {/if}
{/if}

<!-- Lid geometry (single box view) - hidden during edit mode -->
{#if !generating && lidGeometry && !showAllBoxes && !showSectionView && !visualEditMode}
  {@const lidWidth = lidBounds ? lidBounds.max.x - lidBounds.min.x : 0}
  {@const lidHeight = lidBounds ? lidBounds.max.z - lidBounds.min.z : 0}
  {@const lidDepth = lidBounds ? lidBounds.max.y - lidBounds.min.y : 0}
  {@const slidesX = explodedOffset.slidesAlongX}
  <!-- When exploded: position lid on top of box, then slide it off toward exit -->
  <!-- Account for geometry bounds offset (min.x/min.y may not be 0) -->
  {@const lidPosX =
    showAllTrays && !exploded
      ? sidePositions.lid.x - lidWidth / 2
      : exploded
        ? slidesX
          ? meshOffset.x + explodedOffset.lidSlideX // Start aligned, slide out in +X
          : meshOffset.x + lidWidth // After 180° Z rot, lid extends in -X, so add lidWidth to align
        : meshOffset.x}
  {@const lidPosZ =
    showAllTrays && !exploded
      ? sidePositions.lid.z
      : exploded
        ? slidesX
          ? meshOffset.z - lidDepth // After +90° X rot, lid extends in +Z, so subtract lidDepth to align
          : meshOffset.z - explodedOffset.lidSlideZ // After rotations, slide in -Z direction
        : meshOffset.z}
  {@const lidRotZ = exploded ? (slidesX ? 0 : Math.PI) : 0}
  <T.Mesh
    geometry={lidGeometry}
    rotation.x={exploded ? Math.PI / 2 : -Math.PI / 2}
    rotation.z={lidRotZ}
    position.x={lidPosX}
    position.y={exploded ? explodedOffset.lidY + lidHeight : explodedOffset.lidY}
    position.z={lidPosZ}
    onclick={() => onTrayClick?.(null)}
  >
    <T.MeshStandardMaterial color="#444444" roughness={0.6} metalness={0.1} side={THREE.DoubleSide} />
  </T.Mesh>
{/if}

<!-- Cup fill preview (started from the cup capacity popup), single tray view only -->
{#if !generating && !isLayoutEditMode && !showAllTrays && !showAllBoxes && !showSectionView && geometry}
  {@const cupFill = getCupFillPreview()}
  {#if cupFill && cupFill.status === 'done' && cupFill.trayId === selectedTrayId}
    <CupFillPreview preview={cupFill} offsetX={meshOffset.x} offsetZ={meshOffset.z} />
  {/if}
{/if}

<!-- Counter preview for single tray view (only when tray geometry is visible, hidden in edit mode) -->
{#if !generating && showCounters && !isLayoutEditMode && !showAllTrays && !showAllBoxes && !showSectionView && geometry && selectedTrayCounters.length > 0}
  {#each selectedTrayCounters as stack, stackIdx (stackIdx)}
    {#if !isCounterStack(stack)}
      <!-- CardStack: render sleeved cards with transparent sleeve and inner card -->
      {#each Array(stack.count) as _cardItem, cardIdx (cardIdx)}
        {@const cardZ = stack.z + cardIdx * stack.thickness + stack.thickness / 2}
        {@const posX = meshOffset.x + stack.x}
        {@const posY = cardZ}
        {@const posZ = meshOffset.z - stack.y}
        {@const isAlt = cardIdx % 2 === 1}
        {@const innerCardColor = isAlt ? '#2a5a74' : '#1a4a64'}
        {@const sleeveColor = isAlt ? '#88c8e8' : '#78b8d8'}
        <!-- Outer sleeve (semi-transparent) -->
        <T.Mesh position.x={posX} position.y={posY} position.z={posZ} rotation.x={stack.slopeAngle ?? 0}>
          <T.BoxGeometry args={[stack.width, stack.thickness, stack.length]} />
          <T.MeshStandardMaterial color={sleeveColor} transparent opacity={0.4} roughness={0.3} metalness={0.1} />
        </T.Mesh>
        <!-- Inner card (opaque, slightly smaller) -->
        <T.Mesh position.x={posX} position.y={posY} position.z={posZ} rotation.x={stack.slopeAngle ?? 0}>
          <T.BoxGeometry args={[stack.innerWidth, stack.thickness * 0.6, stack.innerLength]} />
          <T.MeshStandardMaterial color={innerCardColor} roughness={0.5} metalness={0.1} />
        </T.Mesh>
      {/each}
    {:else if stack.isStandee}
      <!-- Standee: round base disc + perpendicular rectangle, leaning in its slot -->
      <StandeeMesh
        posX={meshOffset.x + stack.x}
        posY={stack.z}
        posZ={meshOffset.z - stack.y}
        baseRadius={stack.standeeBaseRadius ?? 5}
        baseThickness={stack.standeeBaseThickness ?? 3}
        figureWidth={stack.width}
        figureLength={stack.length}
        figureThickness={stack.thickness}
        figureDir={stack.standeeFigureDir ?? 1}
        tilt={stack.standeeTilt ?? 0}
        color={stack.color}
      />
    {:else if stack.isEdgeLoaded}
      <!-- Edge-loaded: counters standing on edge like books -->
      {#each Array(stack.count) as _counterItem, counterIdx (counterIdx)}
        {@const effectiveShape = stack.shape === 'custom' ? (stack.customBaseShape ?? 'rectangle') : stack.shape}
        {@const standingHeight =
          stack.isCardDivider && stack.cardDividerHeight
            ? stack.cardDividerHeight
            : effectiveShape === 'triangle'
              ? stack.length
              : stack.shape === 'custom'
                ? Math.min(stack.width, stack.length)
                : Math.max(stack.width, stack.length)}
        {@const counterY = stack.z + standingHeight / 2}
        {@const isAlt = counterIdx % 2 === 1}
        {@const counterColor = getAlternateColor(stackIdx, isAlt, stack.color)}
        {@const triGeom =
          effectiveShape === 'triangle'
            ? createRoundedTriangleGeometry(stack.width, stack.thickness, triangleCornerRadius)
            : null}
        {#if stack.edgeOrientation === 'lengthwise'}
          {@const counterSpacing = (stack.slotWidth ?? stack.count * stack.thickness) / stack.count}
          {@const posX = meshOffset.x + stack.x + (counterIdx + 0.5) * counterSpacing}
          {@const posZ = meshOffset.z - stack.y - (stack.slotDepth ?? stack.length) / 2}
          <CounterMesh
            shape={effectiveShape}
            {posX}
            posY={counterY}
            {posZ}
            width={stack.width}
            length={stack.length}
            thickness={stack.thickness}
            color={counterColor}
            hexPointyTop={stack.hexPointyTop}
            triangleGeometry={triGeom}
            isEdgeLoaded={true}
            edgeOrientation="lengthwise"
            {standingHeight}
          />
        {:else}
          {@const counterSpacing = (stack.slotDepth ?? stack.count * stack.thickness) / stack.count}
          {@const posX = meshOffset.x + stack.x + (stack.slotWidth ?? stack.length) / 2}
          {@const posZ = meshOffset.z - stack.y - (counterIdx + 0.5) * counterSpacing}
          <CounterMesh
            shape={effectiveShape}
            {posX}
            posY={counterY}
            {posZ}
            width={stack.width}
            length={stack.length}
            thickness={stack.thickness}
            color={counterColor}
            hexPointyTop={stack.hexPointyTop}
            triangleGeometry={triGeom}
            isEdgeLoaded={true}
            edgeOrientation="crosswise"
            {standingHeight}
          />
        {/if}
      {/each}
    {:else}
      <!-- Top-loaded: traditional vertical stacks -->
      {#each Array(stack.count) as _counterItem, counterIdx (counterIdx)}
        {@const counterZ = stack.z + counterIdx * stack.thickness + stack.thickness / 2}
        {@const posX = meshOffset.x + stack.x}
        {@const posY = counterZ}
        {@const posZ = meshOffset.z - stack.y}
        {@const isAlt = counterIdx % 2 === 1}
        {@const counterColor = getAlternateColor(stackIdx, isAlt, stack.color)}
        {@const effectiveShape = stack.shape === 'custom' ? (stack.customBaseShape ?? 'rectangle') : stack.shape}
        {@const isSleevedCard = !!(stack.innerWidth && stack.innerLength)}
        {@const sleeveColors = getSleeveColors(isAlt)}
        {@const triGeom =
          effectiveShape === 'triangle'
            ? createRoundedTriangleGeometry(stack.width, stack.thickness, triangleCornerRadius)
            : null}
        <CounterMesh
          shape={effectiveShape}
          {posX}
          {posY}
          {posZ}
          width={stack.width}
          length={stack.length}
          thickness={stack.thickness}
          color={counterColor}
          hexPointyTop={stack.hexPointyTop}
          triangleGeometry={triGeom}
          isEdgeLoaded={false}
          slopeAngle={stack.slopeAngle ?? 0}
          rowAssignment={stack.rowAssignment}
          {isSleevedCard}
          innerWidth={stack.innerWidth}
          innerLength={stack.innerLength}
          sleeveColor={sleeveColors.sleeve}
          innerCardColor={sleeveColors.innerCard}
        />
      {/each}
    {/if}
  {/each}
{/if}

<!-- Counter preview for all trays view (single box view) - using T.Group so counters rotate with tray (hidden in edit mode) -->
{#if !generating && showCounters && !isLayoutEditMode && showAllTrays && !showAllBoxes && allTrays.length > 0}
  {@const maxTrayWidth = Math.max(...allTrays.map((t) => t.placement.dimensions.width))}
  {@const maxTrayHeight = Math.max(...allTrays.map((t) => t.placement.dimensions.height))}
  {@const liftPhase = Math.max((explosionAmount - 50) / 50, 0)}
  {@const traySpacing = liftPhase * maxTrayHeight * 1.2}
  {#each allTrays as trayData, trayIdx (trayData.trayId)}
    {@const placement = trayData.placement}
    {@const isRotated = placement.rotated}
    {@const groupX = exploded
      ? meshOffset.x + interiorStartOffset + placement.x + (isRotated ? placement.dimensions.width : 0)
      : sidePositions.traysGroup.x - maxTrayWidth / 2 + placement.x + (isRotated ? placement.dimensions.width : 0)}
    {@const groupY = exploded ? boxFloorThickness + explodedOffset.trays + trayIdx * traySpacing : 0}
    {@const groupZ = exploded ? meshOffset.z - interiorStartOffset - placement.y : traysGroupDepth - placement.y}
    <T.Group position.x={groupX} position.y={groupY} position.z={groupZ} rotation.y={isRotated ? Math.PI / 2 : 0}>
      {#each trayData.counterStacks as stack, stackIdx (stackIdx)}
        {#if stack.isStandee}
          <!-- Standee: round base disc + perpendicular rectangle, leaning in its slot -->
          <StandeeMesh
            posX={stack.x}
            posY={stack.z}
            posZ={-stack.y}
            baseRadius={stack.standeeBaseRadius ?? 5}
            baseThickness={stack.standeeBaseThickness ?? 3}
            figureWidth={stack.width}
            figureLength={stack.length}
            figureThickness={stack.thickness}
            figureDir={stack.standeeFigureDir ?? 1}
            tilt={stack.standeeTilt ?? 0}
            color={stack.color}
          />
        {:else if stack.isEdgeLoaded}
          <!-- Edge-loaded: counters standing on edge like books -->
          {#each Array(stack.count) as _counterItem, counterIdx (counterIdx)}
            {@const effectiveShape = stack.shape === 'custom' ? (stack.customBaseShape ?? 'rectangle') : stack.shape}
            {@const standingHeight =
              stack.isCardDivider && stack.cardDividerHeight
                ? stack.cardDividerHeight
                : effectiveShape === 'triangle'
                  ? stack.length
                  : stack.shape === 'custom'
                    ? Math.min(stack.width, stack.length)
                    : Math.max(stack.width, stack.length)}
            {@const counterY = stack.z + standingHeight / 2}
            {@const isAlt = counterIdx % 2 === 1}
            {@const counterColor = getAlternateColor(stackIdx, isAlt, stack.color)}
            {@const triGeom =
              effectiveShape === 'triangle'
                ? createRoundedTriangleGeometry(stack.width, stack.thickness, triangleCornerRadius)
                : null}
            {#if stack.edgeOrientation === 'lengthwise'}
              {@const counterSpacing = (stack.slotWidth ?? stack.count * stack.thickness) / stack.count}
              {@const posX = stack.x + (counterIdx + 0.5) * counterSpacing}
              {@const posZ = -stack.y - (stack.slotDepth ?? stack.length) / 2}
              <CounterMesh
                shape={effectiveShape}
                {posX}
                posY={counterY}
                {posZ}
                width={stack.width}
                length={stack.length}
                thickness={stack.thickness}
                color={counterColor}
                hexPointyTop={stack.hexPointyTop}
                triangleGeometry={triGeom}
                isEdgeLoaded={true}
                edgeOrientation="lengthwise"
                {standingHeight}
              />
            {:else}
              {@const counterSpacing = (stack.slotDepth ?? stack.count * stack.thickness) / stack.count}
              {@const posX = stack.x + (stack.slotWidth ?? stack.length) / 2}
              {@const posZ = -stack.y - (counterIdx + 0.5) * counterSpacing}
              <CounterMesh
                shape={effectiveShape}
                {posX}
                posY={counterY}
                {posZ}
                width={stack.width}
                length={stack.length}
                thickness={stack.thickness}
                color={counterColor}
                hexPointyTop={stack.hexPointyTop}
                triangleGeometry={triGeom}
                isEdgeLoaded={true}
                edgeOrientation="crosswise"
                {standingHeight}
              />
            {/if}
          {/each}
        {:else}
          <!-- Top-loaded: traditional vertical stacks -->
          {#each Array(stack.count) as _counterItem, counterIdx (counterIdx)}
            {@const counterZ = stack.z + counterIdx * stack.thickness + stack.thickness / 2}
            {@const posX = stack.x}
            {@const posY = counterZ}
            {@const posZ = -stack.y}
            {@const isAlt = counterIdx % 2 === 1}
            {@const counterColor = getAlternateColor(stackIdx, isAlt, stack.color)}
            {@const effectiveShape = stack.shape === 'custom' ? (stack.customBaseShape ?? 'rectangle') : stack.shape}
            {@const isSleevedCard = !!(stack.innerWidth && stack.innerLength)}
            {@const sleeveColors = getSleeveColors(isAlt)}
            {@const triGeom =
              effectiveShape === 'triangle'
                ? createRoundedTriangleGeometry(stack.width, stack.thickness, triangleCornerRadius)
                : null}
            <CounterMesh
              shape={effectiveShape}
              {posX}
              {posY}
              {posZ}
              width={stack.width}
              length={stack.length}
              thickness={stack.thickness}
              color={counterColor}
              hexPointyTop={stack.hexPointyTop}
              triangleGeometry={triGeom}
              isEdgeLoaded={false}
              slopeAngle={stack.slopeAngle ?? 0}
              rowAssignment={stack.rowAssignment}
              {isSleevedCard}
              innerWidth={stack.innerWidth}
              innerLength={stack.innerLength}
              sleeveColor={sleeveColors.sleeve}
              innerCardColor={sleeveColors.innerCard}
            />
          {/each}
        {/if}
      {/each}
    </T.Group>
  {/each}
{/if}

{#if !hidePrintBed && !showAllBoxes && !showAllSections && !showSectionView}
  <!-- Background grid for single box view (subtle) - hidden in edit mode -->
  {#if !visualEditMode}
    <Grid
      position.y={-0.51}
      cellColor="#2a2a2a"
      sectionColor="#5a3530"
      sectionThickness={1}
      cellSize={10}
      sectionSize={50}
      gridSize={[2000, 2000]}
      fadeDistance={800}
      fadeStrength={1}
    />
  {/if}

  <!-- PrintBed position differs in edit mode (corner at origin) vs normal mode (centered) -->
  <!-- In edit mode, show interior bounds (accounting for walls) -->
  <PrintBed
    width={visualEditMode ? editBoundsWidth : gameContainerWidth}
    depth={visualEditMode ? editBoundsDepth : gameContainerDepth}
    title={visualEditMode ? '' : viewTitle}
    position={visualEditMode ? [editModeCenter.x, 0, editModeCenter.z] : [0, 0, printBedSize / 2]}
    sizeLabel={visualEditMode ? `${editBoundsWidth} × ${editBoundsDepth}mm max box cavity` : undefined}
  />
{/if}

<!-- Reference labels for PDF capture - single tray view (hidden in edit mode) -->
{#if showReferenceLabels && !isLayoutEditMode && !showAllTrays && !showAllBoxes && !showSectionView && geometry && selectedTrayCounters.length > 0}
  {@const counterStacks = selectedTrayCounters.filter(isCounterStack)}
  {@const cardStacks = selectedTrayCounters.filter((s): s is CardStack => !isCounterStack(s))}
  {@const counterMaxHeight =
    counterStacks.length > 0
      ? Math.max(
          ...counterStacks.map((stack) => {
            const effectiveShape = stack.shape === 'custom' ? (stack.customBaseShape ?? 'rectangle') : stack.shape;
            return stack.isEdgeLoaded
              ? effectiveShape === 'triangle'
                ? stack.length
                : stack.shape === 'custom'
                  ? Math.min(stack.width, stack.length)
                  : Math.max(stack.width, stack.length)
              : stack.z + stack.count * stack.thickness;
          })
        )
      : 0}
  {@const cardMaxHeight =
    cardStacks.length > 0 ? Math.max(...cardStacks.map((stack) => stack.z + stack.count * stack.thickness)) : 0}
  {@const maxStackHeight = Math.max(counterMaxHeight, cardMaxHeight, 20)}
  {@const labelHeight = maxStackHeight + 5}
  {#each counterStacks as stack, stackIdx (stackIdx)}
    {@const refCode = `${selectedTrayLetter}${stackIdx + 1}`}
    {@const posX = stack.isEdgeLoaded
      ? stack.edgeOrientation === 'lengthwise'
        ? meshOffset.x + stack.x + (stack.slotWidth ?? stack.count * stack.thickness) / 2
        : meshOffset.x + stack.x + (stack.slotWidth ?? stack.length) / 2
      : meshOffset.x + stack.x}
    {@const posZ = stack.isEdgeLoaded
      ? stack.edgeOrientation === 'lengthwise'
        ? meshOffset.z - stack.y - (stack.slotDepth ?? stack.length) / 2
        : meshOffset.z - stack.y - (stack.slotDepth ?? stack.count * stack.thickness) / 2
      : meshOffset.z - stack.y}
    {@const stackLabel = getStackLabel(stack)}
    {@const tooltipHeight = labelHeight + 6}
    {@const isHovered = hoveredLabel?.refCode === refCode}
    <!-- Floating label above stack -->
    <Text
      text={refCode}
      font={monoFont}
      fontSize={4}
      position={[posX, labelHeight, posZ]}
      quaternion={captureMode ? topDownQuaternion : labelQuaternion}
      color={isHovered ? '#ffffff' : '#000000'}
      anchorX="center"
      anchorY="bottom"
      outlineWidth="8%"
      outlineColor={isHovered ? '#000000' : '#ffffff'}
      onpointerenter={() => {
        hoveredLabel = { refCode, text: stackLabel, position: [posX, tooltipHeight, posZ] };
      }}
      onpointerleave={() => {
        hoveredLabel = null;
      }}
    />
  {/each}
  {#each cardStacks as stack, stackIdx (stackIdx)}
    {@const refCode = `${selectedTrayLetter}${counterStacks.length + stackIdx + 1}`}
    {@const posX = meshOffset.x + stack.x}
    {@const posZ = meshOffset.z - stack.y}
    {@const stackLabel = getCardStackLabel(stack)}
    {@const tooltipHeight = labelHeight + 6}
    {@const isHovered = hoveredLabel?.refCode === refCode}
    <!-- Floating label above card stack -->
    <Text
      text={refCode}
      font={monoFont}
      fontSize={4}
      position={[posX, labelHeight, posZ]}
      quaternion={captureMode ? topDownQuaternion : labelQuaternion}
      color={isHovered ? '#ffffff' : '#000000'}
      anchorX="center"
      anchorY="bottom"
      outlineWidth="8%"
      outlineColor={isHovered ? '#000000' : '#ffffff'}
      onpointerenter={() => {
        hoveredLabel = { refCode, text: stackLabel, position: [posX, tooltipHeight, posZ] };
      }}
      onpointerleave={() => {
        hoveredLabel = null;
      }}
    />
  {/each}
{/if}

<!-- Tooltip for hovered label -->
{#if hoveredLabel && hoveredLabel.text}
  {@const tooltipFontSize = 3}
  {@const charWidth = tooltipFontSize * 0.6}
  {@const textWidth = hoveredLabel.text.length * charWidth}
  {@const paddingX = 2}
  {@const paddingY = 1.5}
  {@const bgWidth = textWidth + paddingX * 2}
  {@const bgHeight = tooltipFontSize + paddingY * 2}
  {@const yOffset = tooltipFontSize + 3}
  <!-- Background rectangle -->
  <T.Mesh
    position={[hoveredLabel.position[0], hoveredLabel.position[1] + yOffset, hoveredLabel.position[2]]}
    quaternion={captureMode ? topDownQuaternion : labelQuaternion}
  >
    <T.PlaneGeometry args={[bgWidth, bgHeight]} />
    <T.MeshBasicMaterial color="#000000" transparent opacity={0.8} />
  </T.Mesh>
  <!-- Tooltip text -->
  <Text
    text={hoveredLabel.text}
    font={monoFont}
    fontSize={tooltipFontSize}
    position={[hoveredLabel.position[0], hoveredLabel.position[1] + yOffset, hoveredLabel.position[2] + 0.1]}
    quaternion={captureMode ? topDownQuaternion : labelQuaternion}
    color="#ffffff"
    anchorX="center"
    anchorY="middle"
  />
{/if}

<!-- Reference labels for PDF capture - all trays view (single box view, hidden in edit mode) -->
{#if showReferenceLabels && !isLayoutEditMode && showAllTrays && !showAllBoxes && allTrays.length > 0}
  {@const maxTrayWidth = Math.max(...allTrays.map((t) => t.placement.dimensions.width))}
  {@const maxTrayHeight = Math.max(...allTrays.map((t) => t.placement.dimensions.height))}
  {@const globalLabelHeight = maxTrayHeight + 5}
  {@const liftPhase = Math.max((explosionAmount - 50) / 50, 0)}
  {@const traySpacing = liftPhase * maxTrayHeight * 1.2}
  {#each allTrays as trayData, trayIdx (trayData.trayId)}
    {@const placement = trayData.placement}
    {@const isRotated = placement.rotated}
    {@const trayXOffset = exploded
      ? meshOffset.x + interiorStartOffset + placement.x
      : sidePositions.traysGroup.x - maxTrayWidth / 2 + placement.x}
    {@const trayYOffset = exploded ? boxFloorThickness + explodedOffset.trays + trayIdx * traySpacing : 0}
    {@const trayZOffset = exploded ? meshOffset.z - interiorStartOffset - placement.y : traysGroupDepth - placement.y}
    {@const trayLetter = trayData.trayLetter ?? String.fromCharCode(65 + trayIdx)}
    {@const labelHeight = trayYOffset + globalLabelHeight}
    {#each trayData.counterStacks as stack, stackIdx (stackIdx)}
      {@const refCode = `${trayLetter}${stackIdx + 1}`}
      {@const localX = stack.isEdgeLoaded
        ? stack.edgeOrientation === 'lengthwise'
          ? stack.x + (stack.slotWidth ?? stack.count * stack.thickness) / 2
          : stack.x + (stack.slotWidth ?? stack.length) / 2
        : stack.x}
      {@const localZ = stack.isEdgeLoaded
        ? stack.edgeOrientation === 'lengthwise'
          ? -stack.y - (stack.slotDepth ?? stack.length) / 2
          : -stack.y - (stack.slotDepth ?? stack.count * stack.thickness) / 2
        : -stack.y}
      {@const groupXOffset = isRotated ? placement.dimensions.width : 0}
      {@const posX = isRotated ? trayXOffset + groupXOffset + localZ : trayXOffset + localX}
      {@const posZ = isRotated ? trayZOffset - localX : trayZOffset + localZ}
      {@const stackLabel = getStackLabel(stack)}
      {@const tooltipHeight = labelHeight + 6}
      {@const isHovered = hoveredLabel?.refCode === refCode}
      <!-- Floating label above stack -->
      <Text
        text={refCode}
        font={monoFont}
        fontSize={4}
        position={[posX, labelHeight, posZ]}
        quaternion={captureMode ? topDownQuaternion : labelQuaternion}
        color={isHovered ? '#ffffff' : '#000000'}
        anchorX="center"
        anchorY="bottom"
        outlineWidth="8%"
        outlineColor={isHovered ? '#000000' : '#ffffff'}
        onpointerenter={() => {
          hoveredLabel = { refCode, text: stackLabel, position: [posX, tooltipHeight, posZ] };
        }}
        onpointerleave={() => {
          hoveredLabel = null;
        }}
      />
    {/each}
  {/each}
{/if}

<!-- Debug markers for URL-based capture mode -->
{#if debugMode && debugMarkers.length > 0}
  {#each debugMarkers as marker (marker.name)}
    <T.Mesh position={marker.pos}>
      <T.SphereGeometry args={[3, 16, 16]} />
      <T.MeshStandardMaterial
        color={DEBUG_COLORS[marker.color] ?? DEBUG_COLORS.white}
        emissive={DEBUG_COLORS[marker.color] ?? DEBUG_COLORS.white}
        emissiveIntensity={0.5}
      />
    </T.Mesh>
    <!-- Label for marker -->
    <Text
      text={marker.name}
      font={monoFont}
      fontSize={3}
      position={[marker.pos[0], marker.pos[1] + 5, marker.pos[2]]}
      quaternion={labelQuaternion}
      color="#ffffff"
      anchorX="center"
      anchorY="bottom"
      outlineWidth="10%"
      outlineColor="#000000"
    />
  {/each}
{/if}

<!-- Reference labels for multi-box (print) view (hidden in edit mode) -->{#if showReferenceLabels && !isLayoutEditMode && showAllBoxes && allBoxes.length > 0}
  {#each allBoxes as boxData, boxIndex (boxData.boxId)}
    {@const boxPos = boxPositions[boxIndex]}
    {@const boxWidth = boxData.boxDimensions.width}
    {@const boxDepth = boxData.boxDimensions.depth}
    {@const xOffset = boxPos?.x ?? 0}
    {@const zOffset = printBedSize / 2}
    {@const labelBoxGeomBounds = boxData.boxGeometry ? getGeomBounds(boxData.boxGeometry) : null}
    {@const labelBoxCenterX = labelBoxGeomBounds
      ? -(labelBoxGeomBounds.max.x + labelBoxGeomBounds.min.x) / 2
      : -boxWidth / 2}
    {@const labelBoxCenterZ = labelBoxGeomBounds
      ? (labelBoxGeomBounds.max.y + labelBoxGeomBounds.min.y) / 2
      : boxDepth / 2}
    {@const boxMaxTrayHeight =
      boxData.trayGeometries.length > 0
        ? Math.max(...boxData.trayGeometries.map((t) => t.placement.dimensions.height))
        : 0}
    {@const boxLabelHeight = boxFloorThickness + boxMaxTrayHeight + 5}
    {#each boxData.trayGeometries as trayData, trayIndex (trayData.trayId)}
      {@const placement = trayData.placement}
      {@const isRotated = placement.rotated}
      {@const trayX =
        xOffset + labelBoxCenterX + (labelBoxGeomBounds?.min.x ?? 0) + boxWallThickness + boxTolerance + placement.x}
      {@const trayZ =
        zOffset + labelBoxCenterZ - (labelBoxGeomBounds?.min.y ?? 0) - boxWallThickness - boxTolerance - placement.y}
      {@const cumulativeIdx =
        allBoxes.slice(0, boxIndex).reduce((sum, b) => sum + b.trayGeometries.length, 0) + trayIndex}
      {@const trayLetter = trayData.trayLetter ?? getTrayLetter(cumulativeIdx)}
      {@const labelHeight = boxLabelHeight}
      {#each trayData.counterStacks as stack, stackIdx (stackIdx)}
        {@const refCode = `${trayLetter}${stackIdx + 1}`}
        {@const localX = stack.isEdgeLoaded
          ? stack.edgeOrientation === 'lengthwise'
            ? stack.x + (stack.slotWidth ?? stack.count * stack.thickness) / 2
            : stack.x + (stack.slotWidth ?? stack.length) / 2
          : stack.x}
        {@const localZ = stack.isEdgeLoaded
          ? stack.edgeOrientation === 'lengthwise'
            ? -stack.y - (stack.slotDepth ?? stack.length) / 2
            : -stack.y - (stack.slotDepth ?? stack.count * stack.thickness) / 2
          : -stack.y}
        {@const groupXOffset = isRotated ? placement.dimensions.width : 0}
        {@const posX = isRotated ? trayX + groupXOffset + localZ : trayX + localX}
        {@const posZ = isRotated ? trayZ - localX : trayZ + localZ}
        {@const stackLabel = getStackLabel(stack)}
        {@const tooltipHeight = labelHeight + 6}
        {@const isHovered = hoveredLabel?.refCode === refCode}
        <Text
          text={refCode}
          font={monoFont}
          fontSize={4}
          position={[posX, labelHeight, posZ]}
          quaternion={captureMode ? topDownQuaternion : labelQuaternion}
          color={isHovered ? '#ffffff' : '#000000'}
          anchorX="center"
          anchorY="bottom"
          outlineWidth="8%"
          outlineColor={isHovered ? '#000000' : '#ffffff'}
          onpointerenter={() => {
            hoveredLabel = { refCode, text: stackLabel, position: [posX, tooltipHeight, posZ] };
          }}
          onpointerleave={() => {
            hoveredLabel = null;
          }}
        />
      {/each}
    {/each}
  {/each}
{/if}
