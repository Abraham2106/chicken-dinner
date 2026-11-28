// Barril para `node --test packages/sprite-runtime/test/` en Node 24: el runner
// no acepta directorios como archivos de test y los carga como módulos. Este
// archivo es el módulo que resuelve el directorio e importa las suites reales.
import './clock.test.ts';
import './contract.test.ts';
import './services.test.ts';
import './socket.test.ts';
import './tasks.test.ts';
import './wake.test.ts';
