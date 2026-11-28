// Generación de archivos estáticos que espejan las rutas del servidor. La
// ruta HTTP `/judge/60s` se escribe en `<outDir>/judge/60s/index.html`.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fail } from './errors.ts';
import { buildSite } from './site.ts';
import type { FactsDocument } from './types.ts';

export function artifactPath(sitePath: string): string {
  if (sitePath === '/') return 'index.html';
  if (sitePath === '/ESTADO.md') return 'ESTADO.md';
  return `${sitePath.replace(/^\//, '').replace(/\/$/, '')}/index.html`;
}

export async function writeSiteArtifacts(
  document: FactsDocument,
  outDir: string,
): Promise<readonly string[]> {
  if (typeof outDir !== 'string' || outDir.trim().length === 0) {
    fail('invalid_option', 'outDir: se esperaba una ruta no vacía', { path: 'outDir' });
  }
  const written: string[] = [];
  for (const page of buildSite(document)) {
    const target = join(outDir, artifactPath(page.path));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, page.body, 'utf8');
    written.push(target);
  }
  return written;
}
