// El mismo contrato contra dos adaptadores: el servidor falso (datos en
// memoria) y el servidor de referencia (facts inyectados al arrancar).

import { startProofSiteServer } from '../src/server.ts';
import { startFakeProofSiteServer, validFactsFixture } from '../src/testing.ts';
import { runProofSiteContract } from './contract.ts';

runProofSiteContract('servidor falso node:http', async () =>
  startFakeProofSiteServer(validFactsFixture()));

runProofSiteContract('servidor de referencia', async () =>
  startProofSiteServer({ facts: validFactsFixture() }));
