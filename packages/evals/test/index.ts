// Entrada del directorio de tests para `node --test packages/evals/test/` en
// Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Los archivos `*.test.ts` siguen siendo la única fuente de pruebas;
// este archivo solo los carga, sin duplicar ni relajar ninguna aserción.

import './checks.test.ts';
import './contract.test.ts';
import './http.test.ts';
import './rubric.test.ts';
import './sealed.test.ts';
import './runner.test.ts';
import './wilson.test.ts';
