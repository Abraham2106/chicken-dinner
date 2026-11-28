// Node 24 no descubre tests cuando se le pasa un directorio a `node --test`:
// intenta cargarlo como módulo. Este índice hace que `node --test packages/
// link-payments/test/` funcione, ejecutando las mismas suites que el glob
// `test/**/*.test.ts`. No es un test nuevo: solo importa los archivos reales.

import './memory.test.ts';
import './gateway.test.ts';
import './client.test.ts';
import './validation.test.ts';
import './parse.test.ts';
import './limits.test.ts';
import './card.test.ts';
import './transport.test.ts';
