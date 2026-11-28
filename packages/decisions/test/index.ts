// Entrada del directorio de tests para `node --test packages/decisions/test/`
// en Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Las suites siguen siendo los `*.test.ts`; este archivo sólo las
// carga, sin duplicar ni relajar ninguna aserción.

import './core.test.ts';
import './transport.test.ts';
