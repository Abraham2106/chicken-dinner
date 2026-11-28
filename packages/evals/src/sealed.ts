// Suite sellada: las respuestas esperadas, el carácter de control negativo y
// las etiquetas se fijan en una huella sha256 ANTES de que exista ninguna salida
// del modelo. El runner comprueba el sello antes y después de la corrida, y el
// juez nunca recibe esos campos: solo ve prompt, salida y la rúbrica.

import { EvalsError } from './errors.ts';
import type { EvalCase, SealedCaseView, SealedSuite, SuiteSpec } from './types.ts';
import { canonicalJson, deepFreeze, requireInteger, requireNonEmpty, sha256Hex, unique } from './util.ts';

/** Convierte errores de campo en errores de suite con la ruta original. */
function field<T>(read: () => T): T {
  try {
    return read();
  } catch (cause) {
    if (cause instanceof EvalsError && cause.code === 'invalid_option') {
      throw new EvalsError('invalid_suite', cause.message, { cause });
    }
    throw cause;
  }
}

function validateCase(value: unknown, index: number): EvalCase {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EvalsError('invalid_suite', `$.cases[${index}] debe ser un objeto`);
  }
  const candidate = value as Record<string, unknown>;
  const result: { -readonly [Key in keyof EvalCase]: EvalCase[Key] } = {
    id: field(() => requireNonEmpty(candidate['id'], `$.cases[${index}].id`)),
    prompt: field(() => requireNonEmpty(candidate['prompt'], `$.cases[${index}].prompt`)),
  };
  if (candidate['expected'] !== undefined) {
    result.expected = field(() => requireNonEmpty(candidate['expected'], `$.cases[${index}].expected`));
  }
  if (candidate['negative'] !== undefined) {
    if (typeof candidate['negative'] !== 'boolean') {
      throw new EvalsError('invalid_suite', `$.cases[${index}].negative debe ser booleano`);
    }
    result.negative = candidate['negative'];
  }
  if (candidate['tags'] !== undefined) {
    if (!Array.isArray(candidate['tags']) || candidate['tags'].some((tag) => typeof tag !== 'string')) {
      throw new EvalsError('invalid_suite', `$.cases[${index}].tags debe ser una lista de cadenas`);
    }
    result.tags = [...(candidate['tags'] as string[])];
  }
  return result;
}

function validateSpec(value: unknown): SuiteSpec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EvalsError('invalid_suite', 'el suite debe ser un objeto');
  }
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate['cases']) || candidate['cases'].length === 0) {
    throw new EvalsError('invalid_suite', 'el suite necesita al menos un caso');
  }
  const cases = candidate['cases'].map((item, index) => validateCase(item, index));
  const ids = unique(cases.map((item) => item.id));
  if (ids.length !== cases.length) {
    throw new EvalsError('invalid_suite', 'hay ids de caso repetidos');
  }
  return {
    id: field(() => requireNonEmpty(candidate['id'], '$.id')),
    version: field(() => requireInteger(candidate['version'], '$.version', 1)),
    cases,
  };
}

/** Huella del contenido completo del suite, incluidos los campos sellados. */
export function suiteDigest(spec: SuiteSpec): string {
  const payload = {
    id: spec.id,
    version: spec.version,
    cases: spec.cases.map((item) => ({
      id: item.id,
      prompt: item.prompt,
      expected: item.expected,
      negative: item.negative,
      tags: item.tags,
    })),
  };
  return sha256Hex(canonicalJson(payload));
}

export function createSealedSuite(spec: SuiteSpec): SealedSuite {
  const clean = validateSpec(spec);
  return deepFreeze({ ...clean, digest: suiteDigest(clean) });
}

/** Lanza `seal_broken` si el contenido observable ya no coincide con la huella. */
export function assertSeal(suite: SealedSuite): void {
  if (typeof suite !== 'object' || suite === null || typeof suite.digest !== 'string') {
    throw new EvalsError('seal_broken', 'el suite no tiene una huella válida');
  }
  if (!Array.isArray(suite.cases) || !Object.isFrozen(suite.cases)) {
    throw new EvalsError('seal_broken', 'la lista de casos del suite no está congelada');
  }
  let recomputed: string;
  try {
    recomputed = suiteDigest(validateSpec(suite));
  } catch (cause) {
    throw new EvalsError('seal_broken', 'el contenido del suite ya no es válido', { cause });
  }
  if (recomputed !== suite.digest) {
    throw new EvalsError('seal_broken', 'el contenido del suite cambió después de sellarlo');
  }
}

export function isSealed(suite: SealedSuite): boolean {
  try {
    assertSeal(suite);
    return true;
  } catch {
    return false;
  }
}

/** Exposición mínima de los casos: sin expected, negative ni tags. */
export function sealedView(suite: SealedSuite): readonly SealedCaseView[] {
  assertSeal(suite);
  return deepFreeze(suite.cases.map((item) => ({ id: item.id, prompt: item.prompt })));
}

export function findCase(suite: SealedSuite, caseId: string): EvalCase {
  const found = suite.cases.find((item) => item.id === caseId);
  if (found === undefined) {
    throw new EvalsError('not_found', `no existe el caso ${caseId} en el suite`);
  }
  return found;
}
