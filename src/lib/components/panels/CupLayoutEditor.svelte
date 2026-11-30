<script lang="ts">
  import { IconButton, Icon, RadioButton, Spacer } from '@tableslayer/ui';
  import { IconLayoutAlignCenter, IconLayoutAlignMiddle, IconX } from '@tabler/icons-svelte';
  import type { CupLayout, CupId } from '#lib/types/cupLayout.js';
  import { splitCup, deleteCup, updateSplitRatioByPath, countCups, getAllCupIds } from '#lib/types/cupLayout.js';
  import { type CupTrayParams, computeCupTrayCups, cupTrayHasScoops } from '#lib/models/cupTray.js';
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
  }

  let {
    layout,
    trayWidth,
    trayDepth,
    onUpdateLayout,
    selectedCupId = $bindable(null),
    params,
    cavityHeight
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
      width: cup.width,
      depth: cup.depth,
      height: cavityHeight,
      volumeCm3: getCupCavityVolume(cavity) / 1000,
      rows: getCounterShapes().map((shape) => ({ shape, ...estimateCupCapacity(cavity, shape) }))
    };
  });

  function handleCupContextMenu(id: CupId, e: MouseEvent) {
    selectedCupId = id;
    capacityPopup = { cupId: id, x: e.clientX, y: e.clientY };
  }

  function closeCapacityPopup() {
    capacityPopup = null;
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
          <li class="cupCapacityPopup__row">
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
              {:else}
                ≈ {row.loose}
              {/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
    <div class="cupCapacityPopup__note">
      {#if capacityMode === 'stacked'}
        Stacked flat in neat columns, filled to the top.
      {:else}
        Estimate for counters dropped in loose, filled to the top.
      {/if}
    </div>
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
    width: 16rem;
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
    gap: 1.5rem;
    padding: 0.5rem 0;
    border-top: var(--borderThin);
  }

  .cupCapacityPopup__row:last-child {
    border-bottom: var(--borderThin);
  }

  .cupCapacityPopup__shape {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }

  .cupCapacityPopup__count {
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
  }
</style>
