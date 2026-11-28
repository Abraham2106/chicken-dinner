// Entrada del directorio de tests para `node --test packages/provenance/test/`
// en Node 24: el runner trata la ruta como módulo y necesita un `main`. Los
// archivos `*.test.ts` siguen siendo la única fuente de pruebas; este archivo
// solo los carga, sin duplicar ni relajar ninguna aserción.

import './card.test.ts';
import './chain.test.ts';
import './conflict.test.ts';
import './context.test.ts';
import './query.test.ts';
import './store.test.ts';
import './strict.test.ts';
import './transport.test.ts';
import './verify.test.ts';
