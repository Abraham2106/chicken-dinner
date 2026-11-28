// Entrada del directorio de tests para `node --test packages/sprite-rebuild/test/`
// en Node 24: el runner trata la ruta como módulo y necesita `main`. Los archivos
// `*.test.ts` siguen siendo la única fuente de pruebas; este archivo solo los
// carga, sin duplicar ni relajar ninguna aserción.

import './control-executor.test.ts';
import './probe.test.ts';
import './rebuild.test.ts';
import './sources.test.ts';
import './transport.test.ts';
