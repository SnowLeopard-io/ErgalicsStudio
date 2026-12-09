// ==========================================================================
// Keep a conditionally-rendered surface mounted through its exit animation.
//
// Modal and Dropdown used to unmount the instant `open` flipped to false, so
// their carefully designed entrance animations had no closing counterpart —
// the panel just vanished. This hook holds the node for one animation window
// and exposes a `leaving` flag for the CSS exit class.
//
// Reopening during the exit window cancels the pending unmount, so rapid
// click-out → click-in never flashes.
// ==========================================================================

import { useEffect, useRef, useState } from 'react';

export interface Presence {
  /** Whether the node should be in the DOM. */
  mounted: boolean;
  /** True during the exit window — apply the `.leaving` class here. */
  leaving: boolean;
}

export function usePresence(open: boolean, durationMs = 180): Presence {
  const [mounted, setMounted] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    if (open) {
      setMounted(true);
      setLeaving(false);
      return;
    }
    if (!mounted) return;
    setLeaving(true);
    timer.current = window.setTimeout(() => {
      setMounted(false);
      setLeaving(false);
      timer.current = null;
    }, durationMs);
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [open, durationMs, mounted]);

  return { mounted, leaving };
}
