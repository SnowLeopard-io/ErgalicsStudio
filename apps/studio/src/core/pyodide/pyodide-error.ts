// ==========================================================================
// Error formatting for the Pyodide / micropip install path.
//
// Pyodide's Python exceptions arrive as full multi-line tracebacks. Showing
// those verbatim in a toast or terminal floods the UI (a single failed
// `pip install` produced a 15-line traceback covering half the settings
// page). Normalize them to the final exception line everywhere instead.
// ==========================================================================

/** Error-code prefix for standard-library modules Pyodide cannot provide. */
export const UNSUPPORTED_STDLIB_PREFIX = 'UNSUPPORTED_STDLIB:';

/**
 * CPython standard-library modules that are excluded from the Pyodide WASM
 * build and have no same-named PyPI distribution (GUI / tkinter family).
 * `micropip` would otherwise waste a network round-trip and fail with
 * "Can't fetch metadata for 'turtle'".
 */
export const PYODIDE_UNSUPPORTED_STDLIB = new Set([
  'turtle',
  'turtledemo',
  'tkinter',
  '_tkinter',
]);

/**
 * Reduce a Python traceback to its final exception line, collapsing embedded
 * newlines and truncating to `maxLength` characters. Plain one-line errors
 * pass through unchanged (still truncated).
 */
export function summarizePythonError(raw: string, maxLength = 240): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());
  let summary = '';

  // Prefer the last `SomeError: message` line: that is the actual exception,
  // not a frame or an intermediate "During handling of the above exception".
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^([A-Za-z_][\w.]*(?:Error|Exception|Warning)):\s*(.*)$/.exec(lines[i] ?? '');
    if (m) {
      summary = `${m[1] ?? ''}: ${m[2] ?? ''}`;
      break;
    }
  }
  if (!summary) {
    const isTraceback = lines.some((l) => l.startsWith('Traceback (most recent call last):'));
    if (isTraceback) {
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i] ?? '';
        if (line && !line.startsWith('File ') && !line.startsWith('^')) {
          summary = line;
          break;
        }
      }
    }
  }
  if (!summary) summary = lines.find((l) => l.length > 0) ?? raw;

  summary = summary.replace(/\s+/g, ' ').trim();
  if (summary.length > maxLength) summary = `${summary.slice(0, maxLength - 1)}…`;
  return summary;
}

/** Build the structured error code for an unsupported stdlib module. */
export function unsupportedStdlibError(name: string): string {
  return `${UNSUPPORTED_STDLIB_PREFIX} ${name}`;
}
