import { runCheckpointContractSuite } from './contract.ts';
import { createFakeRuntime } from '../src/testing.ts';

runCheckpointContractSuite(() => createFakeRuntime(), 'contrato/falso');
