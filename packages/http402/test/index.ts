// Entrada del directorio de tests para `node --test packages/http402/test/` en
// Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Los archivos `*.test.ts` siguen siendo la única fuente de pruebas;
// este archivo solo los carga, sin duplicar ni relajar ninguna aserción.

import './budget.test.ts';
import './challenge.test.ts';
import './client.test.ts';
import './errors.test.ts';
import './index.test.ts';
import './money.test.ts';
import './mpp.test.ts';
import './transport.test.ts';
import './x402.test.ts';
