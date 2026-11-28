# Entrega: core-ports-fix

## Hallazgos

- **H-011 — resuelto.** Añadí una propiedad determinista con semilla y 600 casos de interacción con `failed=0`. Comprueba `W` en `[0,1]` y que adopción con `outcome > 0.8` y `lambda=0` no reduzca `W`.
- **H-021 — resuelto.** El adaptador Box pagina `listFolderPage`, ordena por nombre y descarga los archivos del diario en `read()`. Acepta archivos nuevos con `REVERTIR` o `CORREGIR`, aunque tengan otro nombre. El fake verifica la lectura de una corrección añadida por una persona. La carpeta configurada debe estar dedicada a Standing; Box sigue creando archivos sucesivos, no versiones del mismo archivo.
- **H-031 — resuelto.** `describeChange` siempre imprime `event.id` y admite el parámetro final opcional `judgment` con `r` y justificación. `standing-host` pasa el juicio de Jev para interacciones. La prueba verifica ID y juicio.
- **H-038 — resuelto.** Se ejecutan `journalContract` con Box, `judgeContract` con Jev, `continuityContract` completo con Pinecone y `paymentsContract` con Link. El fake Box expone los archivos subidos y uno humano; Jev rechaza una respuesta score/choice inválida con `JevError` (el cliente Jev heredado tipa el error en parseo antes de llegar a la validación del adapter); Pinecone cubre remember, continuidad aceptada y continuidad marcada. No hay skips ni aserciones relajadas.
- **H-039 — resuelto.** `payments.ts` ya no importa `link-payments/src/testing.ts`; construye localmente el contexto válido para Link.
- **H-041 — resuelto.** Correcciones de lazos o eventos inexistentes se ignoran y dejan una línea con la razón. No se crea un dueño artificial.
- **H-042 — resuelto.** Poda y correcciones ya no incluyen `[real]` en el texto fuente. El formateador elimina cualquier etiqueta terminal anterior y agrega solo una etiqueta en español (`real`, `sembrado` o `simulado`).

## Conteo y verificaciones

Tests declarados en el HEAD de partida: **37**. Tras los cambios: **40** (**+3**). Las suites finales pasaron sin fallos, skips ni TODOs.

`npm run loc` no se pudo usar: el `package.json` raíz no define el script `loc` y no existe `scripts/loc.mjs`. Según el diff (inserciones, conteo separado; no sustituye el script ausente): **src +48 / −14 líneas; test +41 / −6 líneas**.

Comando solicitado y salida:

```text
node scripts/run-all.mjs typecheck standing-core standing-ports standing-host
ok standing-core typecheck 1594ms
ok standing-ports typecheck 3663ms
ok standing-host typecheck 2705ms
```

```text
node scripts/run-all.mjs test standing-core standing-ports standing-host
ok standing-core test 510ms tests=13 pass=13 fail=0 skipped=0 todo=0
ok standing-ports test 785ms tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-host test 532ms tests=12 pass=12 fail=0 skipped=0 todo=0
```

## Alcance pendiente

- El índice de IDs recordados por el adaptador Pinecone se conserva en memoria para distinguir una relación vacía de una búsqueda sin coincidencias; si el proceso se reinicia y la búsqueda no devuelve hits, la API heredada no ofrece una forma de reconstruir ese conjunto de IDs. El contrato cubre el ciclo remember/check dentro de una instancia.
- No se pudo reportar `npm run loc`: falta el script en la raíz, fuera del alcance autorizado.
