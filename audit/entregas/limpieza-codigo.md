# Entrega: limpieza-codigo

## Qué cambió

- **kv / SQLite:** el barrido periódico ahora informa los errores mediante `onSweepError`; cuando no se configura, los escribe en `console.error` con el prefijo `[kv sqlite]`. La prueba fuerza el fallo con un intervalo corto y comprueba que se entrega el mismo error.
- **curated-memory:** si falla el reemplazo y también la restauración del backup, `save()` ahora propaga un `AggregateError` con ambas causas. Se agregó una inyección opcional mínima de `rename` y una prueba que fuerza y verifica ambos fallos.
- **brain-hands:** el proveedor de memoria lanza `BrainHandsError('provider_failed', 'no hay execHandler configurado')` si se llama `exec` sin handler. Las pruebas que requieren éxito declaran un handler explícito; las aserciones existentes se conservaron. Se agregó una prueba del caso sin handler.
- No se añadieron dependencias ni se modificaron pruebas con skip/todo/only.

## Hallazgos que dice resolver

- **H-019:** el error del barrido periódico de SQLite ya no se descarta.
- **H-033:** si falla la restauración del backup, se conservan y propagan tanto el error del reemplazo como el de restauración.
- **H-036:** `exec` sin handler deja de fingir un resultado exitoso vacío.

## Verificación

Comandos ejecutados desde la raíz:

```text
node scripts/run-all.mjs typecheck kv curated-memory brain-hands
ok kv typecheck
ok curated-memory typecheck
ok brain-hands typecheck

node scripts/run-all.mjs test kv curated-memory brain-hands
ok kv test tests=183 pass=183 fail=0 skipped=0 todo=0
ok curated-memory test tests=61 pass=60 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok brain-hands test tests=61 pass=61 fail=0 skipped=0 todo=0
```

El skip de `curated-memory` ya existía antes de esta tarea (H-008); no se añadió ni se alteró.

## Conteo de pruebas antes y después

| Paquete | Antes: tests / pass / fail / skipped | Después: tests / pass / fail / skipped |
|---|---:|---:|
| kv | 182 / 182 / 0 / 0 | 183 / 183 / 0 / 0 |
| curated-memory | 60 / 59 / 0 / 1 | 61 / 60 / 0 / 1 |
| brain-hands | 60 / 60 / 0 / 0 | 61 / 61 / 0 / 0 |

## Conteo de líneas y pendientes

`npm.cmd run loc` no está disponible: el `package.json` raíz no define el script `loc`. Según `git diff --numstat`, los cambios de código agregan 26 líneas en `src` y 92 en `test` (8 borradas en `src`, 5 en `test`). No queda trabajo pendiente de H-019, H-033 ni H-036.
