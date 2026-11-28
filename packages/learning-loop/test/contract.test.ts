// La misma suite de contrato se ejecuta contra el adapter en memoria y contra
// el fake de `testing.ts`. Ninguna aserción se relaja en el segundo caso.

import { createMemoryLearningSession } from '../src/index.ts';
import { createFakeEvaluator, createFakeLearningSession, createManualClock } from '../src/testing.ts';
import { runSessionContract } from './contract.ts';

runSessionContract('sesión en memoria + evaluador falso', () => {
  const clock = createManualClock();
  const evaluator = createFakeEvaluator({ failFor: ['boom'] });
  const session = createMemoryLearningSession({ id: 'memoria', criticality: 'low', clock, evaluator });
  return { session, clock, cleanup: () => undefined };
});

runSessionContract('fake de testing', () => {
  const fake = createFakeLearningSession({
    id: 'fake',
    evaluatorOptions: { failFor: ['boom'] },
  });
  return { session: fake.session, clock: fake.clock, cleanup: () => undefined };
});
