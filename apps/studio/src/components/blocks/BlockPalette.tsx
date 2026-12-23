// ==========================================================================
// Ergalics Studio — block palette (block system)
//
// Grouped list of registered blocks. Clicking a block drops it onto the
// canvas near the current viewport center.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { memo } from 'react';
import { td, useLocale } from '@/i18n';
import { useGraphStore } from './graphStore';
import { BLOCK_CATEGORIES, blockRegistry } from '@/blocks/registry';
import { PIPELINE_BLOCK_PREFIX } from '@/editor/flow/pipelineAdapter';
import { blockDescription, blockName } from '@/blocks/l10n';
import { screenToWorld } from './geometry';
import type { BlockCategory } from '@/types/block';

const CATEGORY_LABEL_KEYS: Record<BlockCategory, string> = {
  data_source: 'blocks.category.data_source',
  transform: 'blocks.category.transform',
  filter: 'blocks.category.filter',
  math: 'blocks.category.math',
  statistics: 'blocks.category.statistics',
  signal: 'blocks.category.signal',
  compute: 'blocks.category.compute',
  visualize: 'blocks.category.visualize',
  output: 'blocks.category.output',
  utility: 'blocks.category.utility',
};

interface BlockPaletteProps {
  /** Show only pipeline-backed blocks (used by the standalone pipeline workbench). */
  pipelineOnly?: boolean;
}

function BlockPaletteImpl({ pipelineOnly = false }: BlockPaletteProps) {
  const { locale } = useLocale();
  const store = useGraphStore();
  // Subscribe to nothing else: the palette used to select `viewport` and
  // `canvasSize`, so every pan/zoom frame re-rendered the entire block list
  // (hundreds of buttons) even though those values are only read on click.
  const addInstance = store((s) => s.addInstance);

  const drop = (blockId: string) => {
    // Read the live viewport/canvas size at drop time (same values as before,
    // without a render per pointermove).
    const { canvasSize, viewport } = store.getState();
    // Drop at the centre of the visible canvas (in world coordinates), so
    // zoom/pan no longer sends new blocks to a screen corner.
    const center = screenToWorld(
      { x: canvasSize.width / 2, y: canvasSize.height / 2 },
      viewport,
    );
    addInstance(blockId, { x: center.x + 40, y: center.y + 30 });
  };

  return (
    <div className="block-palette">
      {BLOCK_CATEGORIES.map((cat) => {
        const blocks = blockRegistry.listByCategory(cat).filter((meta) =>
          pipelineOnly
            ? meta.id.startsWith(PIPELINE_BLOCK_PREFIX)
            : !meta.id.startsWith(PIPELINE_BLOCK_PREFIX));
        if (blocks.length === 0) return null;
        return (
          <div key={cat} className="block-palette-category">
            <div className="block-palette-cat-title">{td(CATEGORY_LABEL_KEYS[cat])}</div>
            {blocks.map((meta) => (
              <Button unstyled
                key={meta.id}
                className="block-palette-item"
                onClick={() => drop(meta.id)}
                title={blockDescription(meta, locale)}
              >
                <span className="block-palette-dot" style={{ background: meta.color }} />
                <span className="block-palette-name">{blockName(meta, locale)}</span>
              </Button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** The registry list never changes at runtime and this component no longer
 *  subscribes to the viewport, so keep parent re-renders (e.g. a 300 ms buffer
 *  push while editing a flow file) from rebuilding the whole list. */
export const BlockPalette = memo(BlockPaletteImpl);
