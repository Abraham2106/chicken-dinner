// La misma suite de contrato contra dos adapters: memoria directa y el
// control plane HTTP real (fetch -> node:http -> proveedor en memoria).

import { after } from 'node:test';
import { HttpMachineProvider } from '../src/http.ts';
import type { ExecHandler } from '../src/memory.ts';
import { MemoryMachineProvider } from '../src/memory.ts';
import { createFakeControlPlaneServer, createManualClock, type FakeControlPlane, type ManualClock } from '../src/testing.ts';
import { runProviderContract, type ContractHarness } from './contract.ts';

const openServers: FakeControlPlane[] = [];

function makeHandler(clock: ManualClock): ExecHandler {
  return (_id, request) => {
    if (request.argv.includes('slow')) clock.advance(20);
    const fail = request.argv.includes('fail');
    return {
      exitCode: fail ? 1 : 0,
      stdout: fail ? '' : 'ok',
      stderr: fail ? 'boom' : '',
    };
  };
}

function memoryHarness(): ContractHarness {
  const clock = createManualClock();
  return {
    clock,
    provider: new MemoryMachineProvider({ clock, execHandler: makeHandler(clock) }),
  };
}

async function httpHarness(): Promise<ContractHarness> {
  const clock = createManualClock();
  const control = await createFakeControlPlaneServer({ clock, execHandler: makeHandler(clock) });
  openServers.push(control);
  return {
    clock,
    provider: new HttpMachineProvider(control.requester),
  };
}

runProviderContract('memoria', memoryHarness);
runProviderContract('HTTP/fetch', httpHarness);

after(async () => {
  for (const control of openServers) await control.close();
});
