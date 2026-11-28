# Entrega: tooling-raiz (rama `silka/tk-aee61e7b`)

## Qué cambió

- **Nuevo `package.json` raíz**: `chicken-dinner`, privado, ESM, `engines.node >= 24`, `workspaces: ["packages/*"]` y los scripts `typecheck`, `test`, `typecheck:all`, `test:all`, todos delegados en `scripts/run-all.mjs`. Sin `dependencies` ni `devDependencies`.
- **Nuevo `tsconfig.base.json`**: concentra las 12 `compilerOptions` comunes (`strict`, `noUncheckedIndexedAccess`, `target: ES2023`, `module`/`moduleResolution: NodeNext`, `allowImportingTsExtensions`, `noEmit`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `skipLibCheck`, `types: ["node"]`) con `typeRoots: ["./toolchain/node_modules/@types"]`, relativo al repo.
- **Nuevo `scripts/run-all.mjs`**: runner ESM con solo módulos `node:*`. Uso `node scripts/run-all.mjs <typecheck|test> [paquete...]`. Descubre y ordena `packages/*` desde la raíz calculada con `dirname(dirname(fileURLToPath(import.meta.url)))`, valida los paquetes indicados, ejecuta `tsc` vendido con `process.execPath` o `node --test --test-reporter=tap` sobre el glob de cada paquete, e imprime una línea por paquete con `ok`/`FALLA`, duración y conteos TAP globales (tests/pass/fail/skipped/todo).
  - Anti-entierro: `status !== 0` o error de spawn → FALLA; `tests === 0` → FALLA; `fail > 0` → FALLA; `skipped > 0` o `todo > 0` → línea `AVISO` visible; en cada falla se vuelca la salida completa de stdout y stderr; `exitCode = 1` si hay alguna falla.
  - Verificado además: modo inválido → uso + exit 1; paquete inexistente → error + exit 1 (no se ignora).
- **28 `packages/<p>/tsconfig.json`**: ahora `{"extends": "../../tsconfig.base.json", "compilerOptions": {"lib": ["ES2023", "DOM"]}, "include": ["src", "test"]}`. Se eliminaron las opciones duplicadas, sin relajar ninguna; `lib` e `include` se conservan.
- **28 `packages/<p>/package.json`**: solo cambió el valor de `scripts.typecheck` a `node toolchain/node_modules/typescript/bin/tsc -p packages/<p>/tsconfig.json`. Los scripts `test` (incluidos los formatos distintos de `proof-site`, `provenance` y los extra de `jev`) quedaron intactos.
- **Excepción documentada**: en `packages/jev/package.json` también se cambió `scripts["typecheck:package"]` a `node toolchain/node_modules/typescript/bin/tsc -p tsconfig.json`. El requisito 3 decía cambiar solo `typecheck`, pero el requisito 6 exige cero cadenas `C:/Users` en `packages/*/package.json`; dejar ese script habría roto el requisito 6 y dejado un comando roto en un clon limpio. No se cambió ningún otro contenido de ese archivo.
- **Verificación de rutas**: `grep -rl 'C:/Users' package.json tsconfig.base.json scripts/run-all.mjs packages/*/tsconfig.json packages/*/package.json` → sin resultados.
- No se tocó código de `src` ni de `test`. No se añadieron dependencias. No se hizo push.

## Hallazgos que dice resolver

- **H-001 (alta): no había `package.json` raíz.** Resuelto: existe `package.json` con workspaces y los cuatro scripts que invocan el runner único para los 28 paquetes, con códigos de salida reales.
- **H-002 (alta): toolchain fuera del repo y rutas absolutas `C:/Users`.** Resuelto: el toolchain ya está vendorizado en `toolchain/node_modules` y todo apunta a rutas relativas. `typeRoots` se resolvió con `./toolchain/node_modules/@types` en el base; se comprobó con `tsc` 5.9.3 que un config hijo que extiende el base encuentra `@types/node`, y que al mover `toolchain` junto al hijo aparece `TS2688` (TypeScript resuelve `typeRoots` respecto al archivo que lo define). No se relajaron opciones.

## Verificación real (salida resumida)

`node scripts/run-all.mjs typecheck` → **28 ok, 0 FALLA, EXIT_CODE=0**. Duraciones por paquete (ms): apify 14209, blob 16169, box 14499, brain-hands 7815, checkpoints 14082, connectors-misc 15166, context-meter 13962, core 16069, curated-memory 12074, decisions 10740, evals 13499, handoff 16022, http402 13539, jev 6839, kv 14892, learning-loop 7995, link-payments 21813, ollama-cloud 23298, pinecone 32921, policy 24985, proof-site 21035, provenance 17835, route-policy 13129, scorer 14788, sprite-rebuild 25847, sprite-runtime 21990, sprites-gateway 14871, temporal-facts 16876.

`node scripts/run-all.mjs test` → **28 ok, 0 FALLA, EXIT_CODE=0**. Conteos agregados de los reportes TAP: `tests=2113 pass=2112 fail=0 skipped=1 todo=0`.

| Paquete | Test | tests | pass | fail | skipped | todo | ms |
|---|---|---:|---:|---:|---:|---:|---:|
| apify | ok | 70 | 70 | 0 | 0 | 0 | 6426 |
| blob | ok | 221 | 221 | 0 | 0 | 0 | 65745 |
| box | ok | 44 | 44 | 0 | 0 | 0 | 3598 |
| brain-hands | ok | 60 | 60 | 0 | 0 | 0 | 4391 |
| checkpoints | ok | 35 | 35 | 0 | 0 | 0 | 4521 |
| connectors-misc | ok | 48 | 48 | 0 | 0 | 0 | 6195 |
| context-meter | ok | 60 | 60 | 0 | 0 | 0 | 5828 |
| core | ok | 59 | 59 | 0 | 0 | 0 | 3417 |
| curated-memory | ok (+AVISO) | 60 | 59 | 0 | 1 | 0 | 7697 |
| decisions | ok | 82 | 82 | 0 | 0 | 0 | 4370 |
| evals | ok | 70 | 70 | 0 | 0 | 0 | 3008 |
| handoff | ok | 76 | 76 | 0 | 0 | 0 | 7079 |
| http402 | ok | 59 | 59 | 0 | 0 | 0 | 4067 |
| jev | ok | 77 | 77 | 0 | 0 | 0 | 3524 |
| kv | ok | 182 | 182 | 0 | 0 | 0 | 7617 |
| learning-loop | ok | 51 | 51 | 0 | 0 | 0 | 1921 |
| link-payments | ok | 60 | 60 | 0 | 0 | 0 | 2841 |
| ollama-cloud | ok | 45 | 45 | 0 | 0 | 0 | 6927 |
| pinecone | ok | 43 | 43 | 0 | 0 | 0 | 5096 |
| policy | ok | 251 | 251 | 0 | 0 | 0 | 4862 |
| proof-site | ok | 84 | 84 | 0 | 0 | 0 | 5857 |
| provenance | ok | 73 | 73 | 0 | 0 | 0 | 5326 |
| route-policy | ok | 41 | 41 | 0 | 0 | 0 | 3433 |
| scorer | ok | 28 | 28 | 0 | 0 | 0 | 1145 |
| sprite-rebuild | ok | 57 | 57 | 0 | 0 | 0 | 3795 |
| sprite-runtime | ok | 48 | 48 | 0 | 0 | 0 | 3872 |
| sprites-gateway | ok | 56 | 56 | 0 | 0 | 0 | 3647 |
| temporal-facts | ok | 73 | 73 | 0 | 0 | 0 | 23961 |

## Problemas nuevos / pendientes

- `curated-memory` tiene 1 test `skipped` preexistente. El runner lo reporta como `AVISO curated-memory skipped=1 todo=0` de forma visible; según la regla del WP no se cuenta como falla y no se eliminó ni se saltó ningún test. Queda pendiente de revisión del equipo de ese paquete.
- No hay script `loc` en el `package.json` raíz porque el contenido del requisito 5 es exacto y no lo incluye; conteo manual de esta entrega: 86 líneas nuevas en `scripts/run-all.mjs`, 1 en `package.json`, 1 en `tsconfig.base.json`; en archivos rastreados, 57 inserciones y 365 borramientos (56 archivos), más este informe.
- No se modificaron `audit/HALLAZGOS.md` ni `audit/ESTADO.md` (fuera del alcance de este WP).
