// ==========================================================================
// R3.2 — walk the project Vfs and build the symbol index used by Monaco.
// ==========================================================================

import type { Vfs } from '@/core/vfs';
import { buildSymbolIndex, type SymbolIndex } from './symbolIndex';

const MAX_FILES = 400;
const MAX_BYTES = 512 * 1024;

function languageFor(name: string): 'python' | 'r' | 'javascript' | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.r') || lower.endsWith('.rscript')) return 'r';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  return null;
}

export async function indexWorkspaceSymbols(fs: Vfs, root: string): Promise<SymbolIndex> {
  const files: Record<string, { text: string; language: string }> = {};
  let count = 0;
  const walk = async (dir: string): Promise<void> => {
    if (count >= MAX_FILES) return;
    let entries;
    try {
      entries = await fs.readDir(root, dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (count >= MAX_FILES) return;
      if (entry.isDir) {
        if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'dist') continue;
        await walk(entry.path);
        continue;
      }
      const language = languageFor(entry.name);
      if (!language || entry.size > MAX_BYTES) continue;
      try {
        const text = await fs.readFile(root, entry.path);
        if (text.length > MAX_BYTES) continue;
        files[entry.path] = { text, language };
        count += 1;
      } catch {
        /* a file deleted mid-walk is simply not indexed */
      }
    }
  };
  await walk('');
  return buildSymbolIndex(files);
}
