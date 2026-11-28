// Validación local: un contexto corto o un monto inválido es un error, nunca
// una solicitud "recortada" ni una compra silenciosa.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isLinkPaymentsError, type LinkErrorCode } from '../src/errors.ts';
import {
  assertValidAmount,
  assertValidConnectionId,
  assertValidContext,
  assertValidCreateInput,
  assertValidCurrency,
  assertValidMerchant,
  assertValidRequestId,
  assertSupportedRegion,
} from '../src/validation.ts';
import { sampleInput } from '../src/testing.ts';

function expectCode(run: () => unknown, code: LinkErrorCode): void {
  assert.throws(run, (error: unknown) => isLinkPaymentsError(error, code));
}

describe('validación', () => {
  it('contexto: mínimo 100 caracteres tras recortar espacios, sin relleno automático', () => {
    assertValidContext('x'.repeat(100));
    expectCode(() => assertValidContext('x'.repeat(99)), 'context_too_short');
    expectCode(() => assertValidContext(`  ${'x'.repeat(98)}  `), 'context_too_short');
    expectCode(() => assertValidContext('   '), 'context_too_short');
    expectCode(() => assertValidContext(123 as unknown as string), 'context_too_short');
  });

  it('monto: entero positivo y como máximo 50 000 centavos', () => {
    assertValidAmount(1);
    assertValidAmount(50_000);
    expectCode(() => assertValidAmount(0), 'amount_out_of_range');
    expectCode(() => assertValidAmount(-1), 'amount_out_of_range');
    expectCode(() => assertValidAmount(50_001), 'amount_out_of_range');
    expectCode(() => assertValidAmount(1.5), 'amount_out_of_range');
    expectCode(() => assertValidAmount(Number.NaN), 'amount_out_of_range');
    expectCode(() => assertValidAmount(Number.MAX_SAFE_INTEGER + 1), 'amount_out_of_range');
  });

  it('moneda y región: solo usd/cad y us/ca', () => {
    assertValidCurrency('usd');
    assertValidCurrency('cad');
    expectCode(() => assertValidCurrency('eur'), 'invalid_currency');
    expectCode(() => assertValidCurrency('USD'), 'invalid_currency');
    assertSupportedRegion('us');
    assertSupportedRegion('ca');
    expectCode(() => assertSupportedRegion('mx'), 'unsupported_region');
  });

  it('merchant: nombre no vacío y URL http(s) válida', () => {
    assertValidMerchant({ name: 'Stripe Press', url: 'https://press.stripe.com' });
    expectCode(() => assertValidMerchant({ name: '', url: 'https://x.test' }), 'invalid_merchant');
    expectCode(() => assertValidMerchant({ name: 'x', url: '' }), 'invalid_merchant');
    expectCode(() => assertValidMerchant({ name: 'x', url: 'no-es-url' }), 'invalid_merchant');
    expectCode(() => assertValidMerchant({ name: 'x', url: 'ftp://x.test' }), 'invalid_merchant');
    expectCode(() => assertValidMerchant(null as unknown as { name: string; url: string }), 'invalid_merchant');
  });

  it('ids de solicitud y de conexión con formas estrictas', () => {
    assertValidRequestId('lsrq_abc123');
    expectCode(() => assertValidRequestId('lsrq_'), 'invalid_id');
    expectCode(() => assertValidRequestId('otro'), 'invalid_id');
    expectCode(() => assertValidRequestId('lsrq_a-b'), 'invalid_id');
    expectCode(() => assertValidRequestId(7 as unknown as string), 'invalid_id');
    assertValidConnectionId('conn_lab-1');
    expectCode(() => assertValidConnectionId(''), 'invalid_request');
    expectCode(() => assertValidConnectionId('../fuga'), 'invalid_request');
  });

  it('assertValidCreateInput compone todas las reglas', () => {
    assertValidCreateInput(sampleInput({ region: 'ca' }));
    expectCode(() => assertValidCreateInput(sampleInput({ context: 'corto' })), 'context_too_short');
    expectCode(() => assertValidCreateInput(sampleInput({ region: 'mx' as 'us' })), 'unsupported_region');
    expectCode(() => assertValidCreateInput(null as unknown as ReturnType<typeof sampleInput>), 'invalid_request');
  });
});
