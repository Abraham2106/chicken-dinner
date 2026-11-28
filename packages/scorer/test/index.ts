// Entrada del directorio de tests para `node --test packages/scorer/test/` en
// Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Los archivos `*.test.ts` siguen siendo la única fuente de pruebas;
// este archivo solo los carga, sin duplicar ni relajar ninguna aserción.

import './criteria.test.ts';
import './grading.test.ts';
import './stores.test.ts';
