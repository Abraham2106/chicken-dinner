// La misma suite de contrato se ejecuta contra los dos adapters de JudgePort.

import { HttpJudgeClient } from '../src/http.ts';
import { createFakeJudge, createFakeJudgeServer } from '../src/testing.ts';
import { runJudgeContract } from './contract.ts';

runJudgeContract('juez falso en memoria', () => ({
  judge: createFakeJudge({
    score: 3,
    throwForCaseIds: ['boom'],
    corruptDigestForCaseIds: ['mismatch'],
  }),
  cleanup: () => undefined,
}));

runJudgeContract('juez HTTP falso', async () => {
  const server = await createFakeJudgeServer({
    score: 3,
    failCaseIds: ['boom'],
    mismatchCaseIds: ['mismatch'],
  });
  return {
    judge: new HttpJudgeClient({ endpoint: `${server.baseUrl}/judge` }),
    cleanup: () => server.close(),
  };
});
