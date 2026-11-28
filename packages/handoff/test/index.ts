// Entrada del directorio de tests para `node --test packages/handoff/test/` en
// Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Los archivos `*.test.ts` siguen siendo la única fuente de pruebas;
// este archivo solo los carga, sin duplicar ni relajar ninguna aserción.

import './codec.test.ts';
import './diff.test.ts';
import './errors.test.ts';
import './identity.test.ts';
import './log.test.ts';
import './relay.test.ts';
import './store.test.ts';
import './transport.test.ts';
