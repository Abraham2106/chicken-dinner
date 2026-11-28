# Entrega: `standing-ports`

## Cambios

- Se añadió `packages/standing-ports` con ocho puertos, dobles deterministas y adaptadores para Link, Pinecone, Jev, Box, Apify, Ollama Cloud y checkpoints.
- Los resultados declaran `origin`; los registros de pagos automáticos siempre usan `simulated`.
- Se añadió sanitización de texto de Worker con límite de 4000 caracteres y marca de patrones de instrucciones sospechosas.
- Se añadieron suites de contrato para los puertos y pruebas de integración local contra los fakes heredados.

## Requisitos cubiertos

- FR-01: invitaciones HMAC con caducidad y alcance por servicio; se prueban tokens manipulados, vencidos y de otro servicio.
- FR-06/FR-07 y ADR-015: solicitud de aprobación con Link; pagos automáticos solo como registro `simulated`.
- FR-08: similitud local reproducible y adaptador Pinecone que guarda el ID de petición en procedencia y usa la relación como namespace.
- FR-09: Jev mapeado a valor [0,1], fallo y racional; el doble grabado rechaza juicios ausentes.
- FR-10/FR-11: diario de una línea con etiqueta de origen y parser de `REVERTIR`/`CORREGIR`.
- FR-12: snapshot JSON escrito en `FileStore` antes de crear un checkpoint.
- FR-15/NFR-13: datos de Actor no confiables, sanitizados y nunca ejecutados.
- FR-16/NFR-01: razonamiento vía cliente de Ollama inyectado; no se incluyen credenciales ni una URL de servicio por defecto en estos adaptadores.
- NFR-02: dobles locales deterministas para poder probar sin acceso a servicios externos.

## Verificación ejecutada

- `node toolchain/node_modules/typescript/bin/tsc -p packages/standing-ports/tsconfig.json` — terminó con código 0, sin diagnósticos.
- `node --test "packages/standing-ports/test/**/*.test.ts"` — 15 pasaron, 0 fallaron, 0 omitidas, 0 TODO.
- `npm run loc` — no disponible: el `package.json` raíz no declara el script `loc`. Conteo directo de líneas TypeScript: `src` 100; `test` 40. Son líneas de archivo y no se excluyeron líneas vacías/comentarios.

## Límites conocidos

- `packages/box` solo expone `uploadNewFile`; por ello el diario crea archivos sucesivos nombrados por versión y no una versión Box del mismo archivo. El fake heredado permite comprobar la carga, pero no provee lectura de la carga nueva; las lecturas del adaptador usan la caché en memoria. No se finge sincronización de cambios externos.
- Las asociaciones de snapshots de checkpoints se mantienen en memoria del adaptador y no se reconstruyen tras reiniciar el proceso.
- Pinecone usa una identidad fija de índice por defecto heredada o la suministrada al crear el adaptador. La búsqueda del índice debe inicializarse mediante `ensureIndex`.

Sin credenciales ni llamadas a servicios reales. Sin dependencias añadidas.
