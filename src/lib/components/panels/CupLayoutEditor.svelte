<script lang="ts">
  import { untrack } from 'svelte';
  import { IconButton, Icon, RadioButton, Spacer } from '@tableslayer/ui';
  import { IconLayoutAlignCenter, IconLayoutAlignMiddle, IconX } from '@tabler/icons-svelte';
  import type { CupLayout, CupId } from '#lib/types/cupLayout.js';
  import { splitCup, deleteCup, updateSplitRatioByPath, countCups, getAllCupIds } from '#lib/types/cupLayout.js';
  import { type CupTrayParams, computeCupTrayCups, cupTrayHasScoops, getCupPositions } from '#lib/models/cupTray.js';
  import {
    CUP_FILL_RUNS,
    clearCupFillPreview,
    cupFillPreviewMatches,
    getCupFillPreview,
    cancelQueuedCupFills,
    getCupFillEntry,
    requestCupFill,
    showCupFillPreview
  } from '#lib/stores/cupFillPreview.svelte.js';
  import type { CounterShape } from '#lib/types/project.js';
  import { estimateCupCapacity, getCupCavityVolume } from '#lib/models/cupCapacity.js';
  import { getCounterShapes } from '#lib/stores/project.svelte.js';
  import CupLayoutPreview from './CupLayoutPreview.svelte';

  interface Props {
    layout: CupLayout;
    trayWidth: number;
    trayDepth: number;
    onUpdateLayout: (layout: CupLayout) => void;
    selectedCupId?: CupId | null;
    params?: CupTrayParams; // With cavityHeight, enables the right-click capacity popup
    cavityHeight?: number;
    trayId?: string; // With targetHeight, enables the physics fill preview from the popup
    targetHeight?: number;
  }

  let {
    layout,
    trayWidth,
    trayDepth,
    onUpdateLayout,
    selectedCupId = $bindable(null),
    params,
    cavityHeight,
    trayId,
    targetHeight
  }: Props = $props();

  // Capacity popup: opened by right-clicking a cup, shows how many of each counter fit loose
  let capacityPopup = $state<{ cupId: CupId; x: number; y: number } | null>(null);
  let capacityPopupElement = $state<HTMLElement | null>(null);
  let capacityMode = $state<'loose' | 'stacked'>('loose');
  const capacityModeOptions = [
    { label: 'Loose', value: 'loose' },
    { label: 'Stacked', value: 'stacked' }
  ];

  let capacityInfo = $derived.by(() => {
    if (!capacityPopup || !params || !cavityHeight) return null;
    const cup = computeCupTrayCups(params).find((c) => c.id === capacityPopup?.cupId);
    if (!cup) return null;
    const cavity = {
      width: cup.width,
      depth: cup.depth,
      height: cavityHeight,
      cornerRadius: params.cornerRadius,
      scoops: cupTrayHasScoops(params)
    };
    return {
      cavity,
      width: cup.width,
      depth: cup.depth,
      height: cavityHeight,
      volumeCm3: getCupCavityVolume(cavity) / 1000,
      rows: getCounterShapes().map((shape) => ({ shape, ...estimateCupCapacity(cavity, shape) }))
    };
  });

  // Physics fill preview: clicking a counter row drops that counter into the cup in the 3D view
  let fillPreview = $derived(getCupFillPreview());

  // Where a cup's simulated pile belongs in the tray, and the cavity it was simulated for
  function getCupFillTarget(cupId: CupId) {
    if (!params || !cavityHeight) return null;
    const cup = getCupPositions({ ...params, cupCavityHeight: cavityHeight }, targetHeight).find((c) => c.id === cupId);
    if (!cup) return null;
    return {
      cavity: {
        width: cup.width,
        depth: cup.depth,
        height: cup.height,
        cornerRadius: params.cornerRadius,
        scoops: cupTrayHasScoops(params)
      },
      placement: { x: cup.x, y: cup.y, z: cup.z }
    };
  }

  function handlePreviewFill(shape: CounterShape) {
    if (!capacityPopup || !trayId) return;
    const target = getCupFillTarget(capacityPopup.cupId);
    if (!target) return;
    showCupFillPreview({ trayId, cupId: capacityPopup.cupId, shape, mode: capacityMode, ...target });
  }

  // Loose counts come from the physics simulation: run it for every counter that fits as soon
  // as the popup shows them (results are cached, so this is instant the second time)
  $effect(() => {
    if (!capacityInfo || capacityMode !== 'loose') return;
    const { cavity, rows } = capacityInfo;
    untrack(() => {
      for (const row of rows) if (row.fits) requestCupFill(cavity, row.shape);
    });
  });

  // Drop the preview as soon as the cup it was simulated for changes shape or moves
  $effect(() => {
    if (!fillPreview || fillPreview.trayId !== trayId) return;
    const target = getCupFillTarget(fillPreview.cupId);
    if (!target || !cupFillPreviewMatches(fillPreview, target.cavity, target.placement)) clearCupFillPreview();
  });

  function handleCupContextMenu(id: CupId, e: MouseEvent) {
    selectedCupId = id;
    capacityPopup = { cupId: id, x: e.clientX, y: e.clientY };
  }

  function closeCapacityPopup() {
    capacityPopup = null;
    cancelQueuedCupFills();
  }

  function handleWindowPointerDown(e: PointerEvent) {
    if (capacityPopup && !capacityPopupElement?.contains(e.target as Node)) closeCapacityPopup();
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (capacityPopup && e.key === 'Escape') closeCapacityPopup();
  }

  // Keep the popup on screen once its size is known
  let capacityPopupStyle = $derived.by(() => {
    if (!capacityPopup) return '';
    const width = capacityPopupElement?.offsetWidth ?? 0;
    const height = capacityPopupElement?.offsetHeight ?? 0;
    const margin = 8;
    const left = Math.max(margin, Math.min(capacityPopup.x, window.innerWidth - width - margin));
    const top = Math.max(margin, Math.min(capacityPopup.y, window.innerHeight - height - margin));
    return `left: ${left}px; top: ${top}px;`;
  });

  // Ensure selection is valid when layout changes
  $effect(() => {
    const cupIds = getAllCupIds(layout);
    if (selectedCupId && !cupIds.includes(selectedCupId)) {
      // Selected cup no longer exists, select first cup or null
      selectedCupId = cupIds[0] ?? null;
    } else if (!selectedCupId && cupIds.length > 0) {
      // No selection but cups exist, select first
      selectedCupId = cupIds[0];
    }
  });

  // Derived state for UI
  let canDelete = $derived(countCups(layout) > 1 && selectedCupId !== null);

  function handleSelectCup(id: CupId) {
    selectedCupId = id;
  }

  function handleSplitVertical() {
    if (!selectedCupId) return;
    const newLayout = splitCup(layout, selectedCupId, 'vertical');
    onUpdateLayout(newLayout);
    // Selection will be cleared since the cup no longer exists
    selectedCupId = null;
  }

  function handleSplitHorizontal() {
    if (!selectedCupId) return;
    const newLayout = splitCup(layout, selectedCupId, 'horizontal');
    onUpdateLayout(newLayout);
    // Selection will be cleared since the cup no longer exists
    selectedCupId = null;
  }

  function handleDeleteCup() {
    if (!selectedCupId || !canDelete) return;
    const newLayout = deleteCup(layout, selectedCupId);
    if (newLayout) {
      onUpdateLayout(newLayout);
      selectedCupId = null;
    }
  }

  function handleUpdateRatio(splitPath: string, newRatio: number) {
    const newLayout = updateSplitRatioByPath(layout, splitPath, newRatio);
    onUpdateLayout(newLayout);
  }
</script>

<svelte:window onpointerdown={handleWindowPointerDown} onkeydown={handleWindowKeydown} />

<div class="cupLayoutEditor">
  <div class="cupLayoutEditor__toolbar">
    <span class="cupLayoutEditor__hint">
      Select cup, drag border to resize{params ? ', right-click for capacity' : ''}
    </span>
    <div class="cupLayoutEditor__toolbarButtons">
      <IconButton
        variant="ghost"
        onclick={handleSplitVertical}
        disabled={!selectedCupId}
        title="Split selected cup left/right"
      >
        <Icon Icon={IconLayoutAlignCenter} size="1.25rem" />
      </IconButton>
      <IconButton
        variant="ghost"
        onclick={handleSplitHorizontal}
        disabled={!selectedCupId}
        title="Split selected cup top/bottom"
      >
        <Icon Icon={IconLayoutAlignMiddle} size="1.25rem" />
      </IconButton>
      <IconButton variant="ghost" onclick={handleDeleteCup} disabled={!canDelete} title="Delete selected cup">
        <Icon Icon={IconX} size="1.25rem" />
      </IconButton>
    </div>
  </div>

  <Spacer size="0.5rem" />

  <CupLayoutPreview
    {layout}
    {selectedCupId}
    {trayWidth}
    {trayDepth}
    onSelectCup={handleSelectCup}
    onCupContextMenu={params ? handleCupContextMenu : undefined}
    onUpdateRatio={handleUpdateRatio}
  />
</div>

{#if capacityPopup && capacityInfo}
  <div
    bind:this={capacityPopupElement}
    class="popContent cupCapacityPopup"
    style={capacityPopupStyle}
    role="dialog"
    aria-label="Cup capacity"
  >
    <div class="cupCapacityPopup__header">
      <div class="cupCapacityPopup__title">Cup capacity</div>
      <div class="cupCapacityPopup__dims">
        {capacityInfo.width.toFixed(1)} × {capacityInfo.depth.toFixed(1)} × {capacityInfo.height.toFixed(1)} mm ·
        {capacityInfo.volumeCm3.toFixed(1)} cm³
      </div>
    </div>
    <RadioButton
      class="cupCapacityPopup__mode"
      options={capacityModeOptions}
      selected={capacityMode}
      onSelectedChange={(value) => (capacityMode = value === 'stacked' ? 'stacked' : 'loose')}
    />
    {#if capacityInfo.rows.length === 0}
      <div class="cupCapacityPopup__note">No counter shapes defined.</div>
    {:else}
      <ul class="cupCapacityPopup__list">
        {#each capacityInfo.rows as row (row.shape.id)}
          {@const sim = row.fits ? getCupFillEntry(capacityInfo.cavity, row.shape) : undefined}
          {@const shownHere =
            !!fillPreview &&
            fillPreview.trayId === trayId &&
            fillPreview.cupId === capacityPopup.cupId &&
            fillPreview.mode === capacityMode &&
            fillPreview.shape.id === row.shape.id}
          <li class="cupCapacityPopup__row" class:cupCapacityPopup__row--active={shownHere}>
            <span class="cupCapacityPopup__shape">
              {row.shape.name}
              <span class="cupCapacityPopup__size">
                {row.shape.width}{row.shape.length !== row.shape.width ? ` × ${row.shape.length}` : ''} × {row.shape
                  .thickness} mm
              </span>
            </span>
            <span class="cupCapacityPopup__count">
              {#if !row.fits}
                <span class="cupCapacityPopup__size">too big</span>
              {:else if capacityMode === 'stacked'}
                {row.stacked}
              {:else if sim?.status === 'done'}
                {sim.countMin === sim.countMax ? sim.count : `${sim.countMin}–${sim.countMax}`}{sim.capped ? '+' : ''}
              {:else if sim?.status === 'error'}
                <span class="cupCapacityPopup__size" title={sim.error}>failed</span>
              {:else if sim?.status === 'running'}
                <span class="cupCapacityPopup__size">simulating {sim.runsDone}/{CUP_FILL_RUNS}…</span>
              {:else}
                <span class="cupCapacityPopup__size">waiting…</span>
              {/if}
            </span>
            {#if trayId && row.fits}
              <button
                class="cupCapacityPopup__preview"
                onclick={() => handlePreviewFill(row.shape)}
                disabled={shownHere}
                title={capacityMode === 'stacked'
                  ? 'Show these stacks in the cup in the 3D view'
                  : 'Show this pile in the cup in the 3D view'}
              >
                {shownHere ? 'Shown' : 'Show'}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <div class="cupCapacityPopup__note">
      {#if capacityMode === 'stacked'}
        Stacked flat in neat columns, filled to the top.
      {:else}
        Dropped in loose with physics, {CUP_FILL_RUNS} times each. The range is what settled below the rim.
      {/if}
    </div>
    {#if fillPreview && fillPreview.trayId === trayId}
      <button class="cupCapacityPopup__clear" onclick={clearCupFillPreview}>Clear preview</button>
    {/if}
  </div>
{/if}

<style>
  .cupLayoutEditor {
    display: flex;
    flex-direction: column;
  }

  .cupLayoutEditor__toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .cupLayoutEditor__toolbarButtons {
    display: flex;
    gap: 0.25rem;
  }

  .cupLayoutEditor__hint {
    font-size: 0.7rem;
    color: var(--fgMuted);
    margin: 0;
  }

  .cupCapacityPopup {
    position: fixed;
    z-index: 1100;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: 18rem;
    padding: 1rem;
    background: var(--contrastLowest);
    border: var(--borderThin);
    font-size: 0.8rem;
    line-height: 1.3;
  }

  .cupCapacityPopup__header {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }

  .cupCapacityPopup__title {
    font-size: 0.875rem;
    font-weight: 600;
  }

  .cupCapacityPopup__dims,
  .cupCapacityPopup__note,
  .cupCapacityPopup__size {
    font-size: 0.7rem;
    color: var(--fgMuted);
  }

  .cupCapacityPopup :global(.cupCapacityPopup__mode) {
    display: flex;
    width: 100%;
  }

  .cupCapacityPopup :global(.cupCapacityPopup__mode .radioButton) {
    flex: 1;
  }

  .cupCapacityPopup__list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .cupCapacityPopup__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.5rem 0;
    border-top: var(--borderThin);
  }

  .cupCapacityPopup__row--active .cupCapacityPopup__shape {
    color: var(--fgPrimary);
  }

  .cupCapacityPopup__preview,
  .cupCapacityPopup__clear {
    padding: 0.2rem 0.5rem;
    background: none;
    border: var(--borderThin);
    border-radius: var(--radius-2);
    color: inherit;
    font: inherit;
    font-size: 0.7rem;
    cursor: pointer;
  }

  .cupCapacityPopup__preview:hover:not(:disabled),
  .cupCapacityPopup__clear:hover {
    border-color: var(--fgPrimary);
  }

  .cupCapacityPopup__preview:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .cupCapacityPopup__clear {
    align-self: flex-start;
  }

  .cupCapacityPopup__row:last-child {
    border-bottom: var(--borderThin);
  }

  .cupCapacityPopup__shape {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    flex: 1;
  }

  .cupCapacityPopup__count {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
  }
</style>
