// Entrada del directorio de tests para `node --test packages/temporal-facts/test/`
// en Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Los archivos `*.test.ts` siguen siendo la única fuente de pruebas;
// este archivo solo los carga, sin duplicar ni relajar ninguna aserción.

import './diff.test.ts';
import './file.test.ts';
import './memory.test.ts';
import './testing.test.ts';
import './validate.test.ts';
