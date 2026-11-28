# Entrega: docs-standing

## Cambios

- Reescrito `docs/ARCHITECTURE.md` para describir Standing: sus cuatro paquetes, los ocho puertos, el recorrido de diez pasos, FR-03, los ADRs, los adaptadores heredados, los paquetes fuera del runtime y cómo ejecutar el repo sin red.
- Creado `README.md` raíz con el gancho del SRS, comandos reproducibles, tabla de evidencia real/sembrada/simulada, límites, autoría IA y enlaces a documentación e informe pendiente.
- Creado `packages/http402/README.md` con la nota de exclusión al inicio. El README no existía en este checkout; no había contenido anterior que conservar.
- No se modificó código. LoC añadidas a `src`: 0; a `test`: 0. `npm run loc` no pudo reportar líneas: el `package.json` raíz no declara el script `loc` (ver verificación).

## Hallazgos atendidos

- **H-003:** la arquitectura ahora describe Standing; ya no presenta el producto heredado.
- **H-004:** `http402` queda marcado visiblemente fuera de Standing por ADR-006 y U-04; el paquete y su código se conservan.
- **H-016:** el README documenta como no verificada la ruta de subida de Box por el gateway.
- **H-022:** el README deja claro que la composición real de conectores no está verificada y que los adaptadores se probaron solo con fakes.
- **H-030:** el README declara simulado FR-19 entre Sprites de cuentas distintas y que no se probó con Fly/Sprites reales.

H-016, H-022 y H-030 quedan documentados como límites, no cerrados por verificación externa.

## Verificación

`node scripts/run-all.mjs test` terminó con código 0. Resumen completo por paquete:

```text
ok apify tests=70 pass=70 fail=0 skipped=0 todo=0
ok blob tests=221 pass=221 fail=0 skipped=0 todo=0
ok box tests=44 pass=44 fail=0 skipped=0 todo=0
ok brain-hands tests=60 pass=60 fail=0 skipped=0 todo=0
ok checkpoints tests=35 pass=35 fail=0 skipped=0 todo=0
ok connectors-misc tests=48 pass=48 fail=0 skipped=0 todo=0
ok context-meter tests=60 pass=60 fail=0 skipped=0 todo=0
ok core tests=59 pass=59 fail=0 skipped=0 todo=0
ok curated-memory tests=60 pass=59 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok decisions tests=82 pass=82 fail=0 skipped=0 todo=0
ok evals tests=70 pass=70 fail=0 skipped=0 todo=0
ok handoff tests=76 pass=76 fail=0 skipped=0 todo=0
ok http402 tests=59 pass=59 fail=0 skipped=0 todo=0
ok jev tests=77 pass=77 fail=0 skipped=0 todo=0
ok kv tests=182 pass=182 fail=0 skipped=0 todo=0
ok learning-loop tests=51 pass=51 fail=0 skipped=0 todo=0
ok link-payments tests=60 pass=60 fail=0 skipped=0 todo=0
ok ollama-cloud tests=45 pass=45 fail=0 skipped=0 todo=0
ok pinecone tests=43 pass=43 fail=0 skipped=0 todo=0
ok policy tests=251 pass=251 fail=0 skipped=0 todo=0
ok proof-site tests=84 pass=84 fail=0 skipped=0 todo=0
ok provenance tests=73 pass=73 fail=0 skipped=0 todo=0
ok route-policy tests=41 pass=41 fail=0 skipped=0 todo=0
ok scorer tests=28 pass=28 fail=0 skipped=0 todo=0
ok sprite-rebuild tests=57 pass=57 fail=0 skipped=0 todo=0
ok sprite-runtime tests=48 pass=48 fail=0 skipped=0 todo=0
ok sprites-gateway tests=56 pass=56 fail=0 skipped=0 todo=0
ok standing-core tests=13 pass=13 fail=0 skipped=0 todo=0
ok standing-demo tests=2 pass=2 fail=0 skipped=0 todo=0
ok standing-host tests=12 pass=12 fail=0 skipped=0 todo=0
ok standing-ports tests=15 pass=15 fail=0 skipped=0 todo=0
ok temporal-facts tests=73 pass=73 fail=0 skipped=0 todo=0
```

Totales: 32 paquetes, 2.155 tests registrados, 2.154 pasaron, 0 fallaron, 1 omitido, 0 TODO.

La comprobación de `docs/ARCHITECTURE.md` produjo:

```text
ABSENT: vitest
ABSENT: git para documentos
ABSENT: 30 000
```

`npm run loc` fue bloqueado inicialmente por la política de ejecución de PowerShell (`npm.ps1`). Se comprobó el mismo script mediante `npm.cmd run loc`; npm informó:

```text
npm error Missing script: "loc"
npm error To see a list of scripts, run:
npm error   npm run
```

El registro npm no pudo escribirse en el directorio global de caché por permisos. No se cambió el `package.json`, fuera del alcance documental.