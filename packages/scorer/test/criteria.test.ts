import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ScorerError } from '../src/errors.ts';
import { idFromText, parseCriteria, readCriteria } from '../src/criteria.ts';

const MARKDOWN = `# Criterios del calificador

- \`C1\` (claim-evidence) Toda afirmación está respaldada por un comando que corrió.
2. [x] \`C2\` (new-tests) Los tests nuevos fallan sin el cambio.
- (scope) Hizo lo pedido y nada más.
* Sin tipo declarado: se deriva el id.
`;

describe('parseCriteria', () => {
  it('extrae ids, tipos y números de línea', () => {
    const parsed = parseCriteria(MARKDOWN, 'prompts/criteria.md');
    assert.equal(parsed.source, 'prompts/criteria.md');
    assert.equal(parsed.raw, MARKDOWN);
    assert.deepEqual(
      parsed.criteria.map((criterion) => [criterion.id, criterion.kind, criterion.line]),
      [
        ['C1', 'claim-evidence', 3],
        ['C2', 'new-tests', 4],
        [idFromText('Hizo lo pedido y nada más.'), 'scope', 5],
        [idFromText('Sin tipo declarado: se deriva el id.'), 'custom', 6],
      ],
    );
  });

  it('deriva ids estables a partir del texto', () => {
    const first = idFromText('¿Hizo lo pedido y nada más?');
    assert.equal(first, idFromText('¿Hizo lo pedido y nada más?'));
    assert.notEqual(first, idFromText('Otra cosa'));
    assert.match(first, /^[a-z0-9-]+-[0-9a-f]{8}$/);
  });

  it('rechaza un tipo desconocido en lugar de ignorarlo', () => {
    assert.throws(
      () => parseCriteria('- `C1` (claim-evidense) Algo'),
      (error: unknown) => error instanceof ScorerError && error.code === 'invalid_criteria',
    );
  });

  it('rechaza ids duplicados y markdown sin criterios', () => {
    assert.throws(
      () => parseCriteria('- `C1` Uno\n- `C1` Dos'),
      (error: unknown) => error instanceof ScorerError && error.code === 'invalid_criteria',
    );
    assert.throws(
      () => parseCriteria('# Solo un título\n\nPárrafo suelto.'),
      (error: unknown) => error instanceof ScorerError && error.code === 'invalid_criteria',
    );
  });

  it('valida el id explícito', () => {
    assert.throws(
      () => parseCriteria('- `id con espacios` (custom) Algo'),
      (error: unknown) => error instanceof ScorerError && error.code === 'invalid_criteria',
    );
  });
});

describe('readCriteria', () => {
  it('usa la ruta como fuente', async () => {
    const parsed = await readCriteria('a/b.md', async () => MARKDOWN);
    assert.equal(parsed.source, 'a/b.md');
    assert.equal(parsed.criteria.length, 4);
  });

  it('convierte un fallo de lectura en error tipado, no en markdown vacío', async () => {
    await assert.rejects(
      readCriteria('a/b.md', async () => {
        throw new Error('EACCES');
      }),
      (error: unknown) => error instanceof ScorerError && error.code === 'io',
    );
  });
});
