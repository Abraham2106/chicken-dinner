// Falla si hay BOM UTF-8 o mojibake típico. Por defecto revisa todos los archivos versionados
// TypeScript, módulos JS, Markdown y JSON, excepto toolchain/. Uso: node scripts/check-encoding.mjs [archivo...]
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const extensions = new Set(['.ts', '.mjs', '.md', '.json']);
const mojibake = /Ã[\u0080-¿]|Â[ -¿]|â€|â†|â€™/;
const mojibakeExclusions = new Set(['scripts/check-encoding.mjs', 'scripts/check-encoding.test.mjs']);
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
export function hasMojibake(text) { return mojibake.test(text); }

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
let defaults;
try {
  defaults = execFileSync('git', ['-c', `safe.directory=${resolve(repoRoot).replaceAll('\\', '/')}`, 'ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path && !path.startsWith('toolchain/') && extensions.has(path.slice(path.lastIndexOf('.'))))
    .map((path) => resolve(repoRoot, path));
} catch (error) {
  console.error(`No se pudo obtener la lista de archivos versionados: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const files = (process.argv.length > 2 ? process.argv.slice(2) : defaults).filter((path) => existsSync(path));
let bad = 0;
for (const path of files) {
  const normalizedPath = relative(repoRoot, resolve(path)).replaceAll('\\', '/');
  const buffer = readFileSync(path);
  const problems = [];
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) problems.push('BOM');
  const text = buffer.toString('utf8');
  const checkMojibake = !normalizedPath.startsWith('audit/') && !mojibakeExclusions.has(normalizedPath);
  const match = checkMojibake ? mojibake.exec(text) : null;
  if (match) problems.push(`mojibake "${text.slice(Math.max(0, match.index - 10), match.index + 10).replace(/\n/g, ' ')}"`);
  if (path.endsWith('.json')) { try { JSON.parse(text.replace(/^\uFEFF/, '')); } catch (error) { problems.push(`JSON inválido: ${error instanceof Error ? error.message : String(error)}`); } }
  if (problems.length) { bad += 1; console.error(`FALLA ${path}: ${problems.join('; ')}`); }
}
console.log(`${files.length - bad}/${files.length} archivos sin BOM ni mojibake`);
process.exitCode = bad ? 1 : 0;
}
