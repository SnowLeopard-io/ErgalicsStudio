// ==========================================================================
// Audit suppression scope
//
// The metrics bridge treats every `setScienceOutputs()` call as a completed
// computation. Plugin `init()` / project restore replay defaults and call it
// mechanically, which would flood the compute timeline on every refresh.
// A depth counter lets host code mark those windows as machine-triggered;
// genuine user runs outside the window are still recorded.
// ==========================================================================

let depth = 0;

export function isAuditSuppressed(): boolean {
  return depth > 0;
}

/** Run `fn` with ResultRecord minting suppressed. Nested scopes are safe. */
export async function withAuditSuppressed<T>(fn: () => Promise<T>): Promise<T> {
  depth += 1;
  try {
    return await fn();
  } finally {
    depth -= 1;
  }
}
