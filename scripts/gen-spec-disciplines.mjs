// Generate discipline entries for the declarative research plugins.
// Reads each discipline's specs.ts and prints mapping lines for categories.ts.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('packages/plugins/src/builtin');
const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
const disciplineDirMap = { stats: 'math', sim: 'engineering' };
const lines = [];

for (const dir of dirs) {
  const file = path.join(root, dir.name, 'specs.ts');
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, 'utf8');
  const blocks = src.split(/\n(?=\s*const \w+(?:\s*=\s*defineSpec|:\s*ResearchSpec\s*=\s*\{))/).slice(1);
  for (const block of blocks) {
    const id = block.match(/id:\s*'([^']+)'/)?.[1];
    const discipline = block.match(/discipline:\s*'([^']+)'/)?.[1];
    const zh = block.match(/zh:\s*'([^']+)'/)?.[1];
    if (!id || !discipline) continue;
    const mapped = disciplineDirMap[discipline] ?? discipline;
    lines.push(`  '${id}': '${mapped}', // ${zh ?? ''}`);
  }
}

console.log(lines.join('\n'));
console.error(`TOTAL ${lines.length}`);
