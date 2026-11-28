// Barril para `node --test packages/brain-hands/test/` en Node 24: el runner
// no acepta directorios como archivos de test y los carga como módulos. Este
// es el módulo al que apunta `test/package.json`; importa las suites reales
// sin duplicarlas. La forma canónica sigue siendo el glob de `*.test.ts`.
import './api.test.ts';
import './audit.test.ts';
import './code.test.ts';
import './contract.test.ts';
import './errors.test.ts';
import './hands.test.ts';
import './home.test.ts';
import './http.test.ts';
import './testing.test.ts';
