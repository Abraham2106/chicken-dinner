// Falla si algún archivo de texto indicado (o los de siempre) tiene BOM UTF-8 o mojibake típico de
// una reescritura con la codificación equivocada (Ã©, Ã³, Ã±, â€”...). Uso: node scripts/check-encoding.mjs [archivo...]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const defaults = ['AGENTS.md', 'README.md', 'package.json', 'docs/ARCHITECTURE.md', 'scripts/loc.mjs', 'scripts/run-all.mjs'];
for (const p of existsSync('packages') ? readdirSync('packages') : []) {
  for (const f of ['README.md', 'package.json']) defaults.push(join('packages', p, f));
}
const files = (process.argv.length > 2 ? process.argv.slice(2) : defaults).filter((f) => existsSync(f));
const mojibake = /Ã[\u0080-\u00BF]|â€[\u0080-\u00BF™œ”“˜]|Â[\u00A0-\u00BF]/;
let bad = 0;
for (const f of files) {
  const buf = readFileSync(f);
  const problems = [];
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) problems.push('BOM');
  const text = buf.toString('utf8');
  const m = mojibake.exec(text);
  if (m) problems.push(`mojibake "${text.slice(Math.max(0, m.index - 10), m.index + 10).replace(/\n/g, ' ')}"`);
  if (f.endsWith('.json')) { try { JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { problems.push(`JSON inválido: ${e.message}`); } }
  if (problems.length) { bad += 1; console.error(`FALLA ${f}: ${problems.join('; ')}`); }
}
console.log(`${files.length - bad}/${files.length} archivos sin BOM ni mojibake`);
process.exitCode = bad ? 1 : 0;
