// Entrada del directorio de tests para `node --test packages/pinecone/test/` en
// Node 24: el runner trata la ruta del directorio como módulo y necesita un
// `main`. Los archivos `*.test.ts` siguen siendo la única fuente de pruebas;
// este archivo solo los carga, sin duplicar ni relajar ninguna aserción.

import './contract.test.ts';
import './errors.test.ts';
import './fusion.test.ts';
import './index.test.ts';
import './inference.test.ts';
import './namespace.test.ts';
import './provenance.test.ts';
import './records.test.ts';
import './schema.test.ts';
import './transport.test.ts';
