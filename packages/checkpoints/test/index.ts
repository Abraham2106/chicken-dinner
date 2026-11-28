// Entrada de compatibilidad para `node --test packages/checkpoints/test/`.
// Node 24 interpreta un argumento de directorio como la ruta de un módulo (no
// como un glob) y lo resuelve mediante package.json#main; ver
// https://nodejs.org/api/test.html#running-tests-from-the-command-line
// Cuando el runner descubre archivos con un glob, cada *.test.ts se ejecuta por
// su cuenta y este archivo no importa nada (evita duplicar las suites).

const invokedAsDirectory = /[\\/]test[\\/]?$/.test(process.argv[1] ?? '');

if (invokedAsDirectory) {
  await import('./cli.test.ts');
  await import('./contract.test.ts');
  await import('./diff.test.ts');
  await import('./file-store.test.ts');
  await import('./gateway.test.ts');
}
