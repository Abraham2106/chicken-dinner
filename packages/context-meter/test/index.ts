// Entrada del directorio de tests para `node --test packages/context-meter/test/`
// en Node 24: la ruta se trata como módulo y necesita un `main`. Los archivos
// `*.test.ts` siguen siendo la única fuente de pruebas; aquí solo se cargan.

import './cache.test.ts';
import './contract.test.ts';
import './errors.test.ts';
import './meter.test.ts';
import './pricing.test.ts';
import './report.test.ts';
import './testing.test.ts';
import './tokens.test.ts';
import './window.test.ts';
