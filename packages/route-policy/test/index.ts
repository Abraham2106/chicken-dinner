// Entrada del directorio de tests para `node --test packages/<pkg>/test/` en
// Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Los archivos `*.test.ts` siguen siendo la única fuente de pruebas;
// este archivo solo los carga, sin duplicar ni relajar ninguna aserción.

import './decision-api.test.ts';
import './engine.test.ts';
import './http.test.ts';
import './testing.test.ts';
