// Contrato compartido por todos los clientes: un fallo siempre es un
// ConnectorError tipado, con proveedor, y nunca filtra la credencial ni
// devuelve `false`/lista vacía en lugar del error.

import assert from 'node:assert/strict';
import { ConnectorError, type ConnectorErrorCode } from '../src/index.ts';

export async function assertTypedFailure(
  operation: () => Promise<unknown>,
  code: ConnectorErrorCode,
): Promise<ConnectorError> {
  let thrown: unknown;
  try {
    await operation();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof ConnectorError, `se esperaba ConnectorError, se obtuvo ${String(thrown)}`);
  assert.equal(thrown.code, code);
  assert.ok(thrown.provider !== null, 'el error debe identificar el proveedor');
  return thrown;
}

export function assertNoSecret(error: Error, secret: string): void {
  const text = `${error.name}: ${error.message}: ${String(error.stack ?? '')}`;
  assert.equal(text.includes(secret), false, 'el error no debe contener la credencial');
}
