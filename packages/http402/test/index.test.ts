import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/index.ts';
import * as testing from '../src/testing.ts';

describe('superficie pública', () => {
  it('expone el cliente, el presupuesto y los parseadores desde el índice', () => {
    const exportsMap = api as unknown as Record<string, unknown>;
    for (const name of [
      'createPaymentClient',
      'createSessionBudget',
      'parsePaymentChallenge',
      'fetchTransport',
      'resolveEndpoint',
      'buildMppCreditsRequest',
      'decodeX402Challenge',
      'decodeMppAuthenticate',
      'formatAmount',
      'Http402Error',
      'HTTP402_ERROR_CODES',
    ]) {
      assert.equal(typeof exportsMap[name], 'function', name);
    }
  });

  it('expone los fakes bajo el entrypoint /testing', () => {
    const exportsMap = testing as unknown as Record<string, unknown>;
    for (const name of [
      'startFakeServer',
      'createManualApproval',
      'createFakePayer',
      'createQueueTransport',
      'createRecordingTransport',
      'proofFor',
      'x402RequiredHeader',
      'mppAuthenticateHeader',
    ]) {
      assert.equal(typeof exportsMap[name], 'function', name);
    }
  });
});
