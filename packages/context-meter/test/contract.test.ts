import { createContextMeter } from '../src/meter.ts';
import { createManualClock } from '../src/testing.ts';
import { runContextMeterContract } from './contract.ts';

runContextMeterContract('createContextMeter', () =>
  createContextMeter({ windowTokens: 100, clock: createManualClock() }));
