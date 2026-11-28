// Entrada del directorio de tests para `node --test packages/learning-loop/test/`
// en Node 24: la ruta de directorio se trata como módulo y necesita `main`.
// Este archivo solo importa las suites; las pruebas viven únicamente en los
// archivos `*.test.ts`, sin duplicar ni relajar ninguna aserción.

import './contract.test.ts';
import './engine.test.ts';
import './errors.test.ts';
import './session.test.ts';
import './testing.test.ts';
