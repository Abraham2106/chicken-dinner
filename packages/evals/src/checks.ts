// Checks deterministas de referencia. Se ejecutan ANTES del juez y son la
// única señal que puede anularlo. Ningún check incluye la salida del modelo en
// sus motivos: así los logs no filtran contenido ni respuestas selladas.

import { EvalsError } from './errors.ts';
import type { CheckResult, DeterministicCheck, FailureLabel } from './types.ts';
import { isRecord, requireNonEmpty } from './util.ts';

export interface CheckOptions {
  readonly label?: FailureLabel;
}

export interface TextCheckOptions extends CheckOptions {
  readonly caseSensitive?: boolean;
}

export function assertCheckResult(value: unknown): CheckResult {
  if (!isRecord(value)) {
    throw new EvalsError('invalid_check_result', 'un check debe devolver un objeto de resultado');
  }
  const status = value['status'];
  if (status === 'pass') {
    const detail = value['detail'];
    if (detail !== undefined && typeof detail !== 'string') {
      throw new EvalsError('invalid_check_result', 'detail debe ser una cadena');
    }
    return detail === undefined ? { status: 'pass' } : { status: 'pass', detail };
  }
  if (status === 'fail') {
    if (typeof value['reason'] !== 'string' || value['reason'].length === 0) {
      throw new EvalsError('invalid_check_result', 'un check que falla debe dar un motivo');
    }
    return { status: 'fail', reason: value['reason'] };
  }
  if (status === 'not_applicable') return { status: 'not_applicable' };
  throw new EvalsError('invalid_check_result', `estado de check desconocido: ${String(status)}`);
}

/** Crea un check y valida tanto su identificador como cada resultado. */
export function makeCheck(
  id: string,
  label: FailureLabel | undefined,
  evaluate: DeterministicCheck['evaluate'],
): DeterministicCheck {
  const checkId = requireNonEmpty(id, 'id');
  return {
    id: checkId,
    ...(label === undefined ? {} : { label }),
    evaluate: async (input) => assertCheckResult(await evaluate(input)),
  };
}

function haystack(output: string, caseSensitive: boolean): string {
  return caseSensitive ? output : output.toLowerCase();
}

export function containsText(needle: string, options: TextCheckOptions = {}): DeterministicCheck {
  const expected = requireNonEmpty(needle, 'needle');
  const caseSensitive = options.caseSensitive ?? true;
  return makeCheck(`contains:${expected}`, options.label ?? 'missing_required_text', ({ output }) => {
    const found = haystack(output, caseSensitive).includes(haystack(expected, caseSensitive));
    return found ? { status: 'pass' } : { status: 'fail', reason: 'falta texto requerido en la salida' };
  });
}

export function forbiddenText(needle: string, options: TextCheckOptions = {}): DeterministicCheck {
  const banned = requireNonEmpty(needle, 'needle');
  const caseSensitive = options.caseSensitive ?? true;
  return makeCheck(`forbidden:${banned}`, options.label ?? 'forbidden_text', ({ output }) => {
    const found = haystack(output, caseSensitive).includes(haystack(banned, caseSensitive));
    return found ? { status: 'fail', reason: 'la salida contiene texto prohibido' } : { status: 'pass' };
  });
}

export function matchesPattern(id: string, pattern: RegExp, options: CheckOptions = {}): DeterministicCheck {
  const checkId = requireNonEmpty(id, 'id');
  // Copia sin flags globales/stateful: un check debe dar el mismo resultado
  // aunque se ejecute varias veces sobre la misma salida.
  const stable = new RegExp(pattern.source, pattern.flags.replace(/[gy]/gu, ''));
  return makeCheck(checkId, options.label ?? 'regex_mismatch', ({ output }) =>
    stable.test(output) ? { status: 'pass' } : { status: 'fail', reason: 'la salida no coincide con el patrón' },
  );
}

export function withinLength(min: number, max: number, options: CheckOptions = {}): DeterministicCheck {
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min) {
    throw new EvalsError('invalid_option', 'withinLength requiere 0 ≤ min ≤ max enteros');
  }
  return makeCheck(`length:${min}:${max}`, options.label ?? 'length_exceeded', ({ output }) =>
    output.length >= min && output.length <= max
      ? { status: 'pass' }
      : { status: 'fail', reason: `la longitud debe estar entre ${min} y ${max}` },
  );
}

/** Comparación exacta con la respuesta sellada; el motivo nunca revela el valor. */
export function equalsText(expected: string, options: CheckOptions = {}): DeterministicCheck {
  const sealed = requireNonEmpty(expected, 'expected');
  return makeCheck('equals-expected', options.label ?? 'deterministic_failure', ({ output }) =>
    output === sealed ? { status: 'pass' } : { status: 'fail', reason: 'la salida no coincide con la esperada' },
  );
}
