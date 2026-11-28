import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

async function countLines(directory) {
  let total = 0;
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return 0;
    throw error;
  }

  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'toolchain') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      total += await countLines(path);
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      const text = await readFile(path, 'utf8');
      total += text.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
    }
  }
  return total;
}

const packageDirs = (await readdir('packages', { withFileTypes: true }))
  .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== 'toolchain')
  .map((entry) => entry.name)
  .sort();

const rows = [];
for (const name of packageDirs) {
  const src = await countLines(join('packages', name, 'src'));
  const test = await countLines(join('packages', name, 'test'));
  rows.push({ name, src, test, total: src + test });
}

const totals = rows.reduce((sum, row) => ({
  src: sum.src + row.src,
  test: sum.test + row.test,
  total: sum.total + row.total,
}), { src: 0, test: 0, total: 0 });
const width = Math.max('Paquete'.length, ...rows.map((row) => row.name.length));
const format = (value) => String(value).padStart(7);
console.log(`${'Paquete'.padEnd(width)}  ${'src'.padStart(7)}  ${'test'.padStart(7)}  ${'total'.padStart(7)}`);
for (const row of rows) {
  console.log(`${row.name.padEnd(width)}  ${format(row.src)}  ${format(row.test)}  ${format(row.total)}`);
}
console.log(`${'TOTAL'.padEnd(width)}  ${format(totals.src)}  ${format(totals.test)}  ${format(totals.total)}`);
