// Node 24 resuelve el directorio de tests como un paquete y ejecuta este
// `main`. Cada suite se importa una sola vez: aquí no se registra ningún test
// adicional, por lo que no hay duplicados.

import './artifacts.test.ts';
import './contract.test.ts';
import './render.test.ts';
import './server.test.ts';
import './site.test.ts';
import './source.test.ts';
import './validate.test.ts';
