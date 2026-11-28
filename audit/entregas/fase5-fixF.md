# Fase 5, ronda F — fix-F

Fecha: 2026-11-28. Base: `955df29`.

## H-058

- La marca de continuidad y su evento se guardan antes de decidir el pago de la petición marcada. La billetera recibe `requireApprovalNext` antes de evaluar el cobro, por lo que un importe que habría sido automático pide aprobación humana.
- `WalletSnapshot` conserva las contrapartes con aprobación pendiente y `createWallet` las restaura. Al aprobar el pago pendiente se elimina esa exigencia para la compra siguiente.
- La prueba H-058 reproduce el pago de USD 1 en la petición marcada (decisión `approval`) y restaura la billetera desde un snapshot antes de pedir otro pago de USD 1 (también `approval`). El trabajo y aprendizaje de la petición pendiente se detienen.

## H-063

- Se corrigió el mojibake visible en los archivos dentro del alcance, incluidos mensajes del host, worker, consolidación y `policy/src/approval.ts`/`index.ts`.
- `check-encoding.mjs` vuelve a detectar mojibake simple con el patrón solicitado y mantiene el inventario `git ls-files` de `.ts`, `.mjs`, `.md` y `.json`, excluyendo `toolchain/`.
- El detector de mojibake omite solo `audit/**`, el propio script y su prueba. La revisión de BOM sigue activa en esos archivos. La prueba unitaria cubre `terminÃ³`, `consolidaciÃ³n`, `W â†’ 0.2` y sus versiones correctamente codificadas.
- La ejecución final tras añadir la entrega y el test al índice no encontró archivos con BOM ni mojibake fuera de las exclusiones: `751/751 archivos sin BOM ni mojibake`.

## Verificación solicitada

Desde la raíz del repositorio:

| Comando | Resultado |
|---|---|
| `node scripts/run-all.mjs typecheck standing-host standing-ports policy` | exit 0; los tres paquetes `ok` |
| `node scripts/run-all.mjs test standing-host standing-ports standing-demo policy` | exit 0; standing-host 25/25, standing-ports 19/19, standing-demo 4/4, policy 251/251; cero fallos, skips o todo |
| `node --test scripts/check-encoding.test.mjs` | exit 0; 1/1 |
| `node scripts/check-encoding.mjs` | exit 0; `751/751 archivos sin BOM ni mojibake` |
| `node packages/standing-demo/src/run.ts` | exit 0; cinco pasos y seis controles observados como esperados; control sobre el techo `above-ceiling` |
| `npm.cmd run loc` | exit 0; total 39 246 LoC `src` y 26 816 LoC `test` (66 062 total). `standing-host`: 261 `src`, 353 `test`; `policy`: 2 881 `src`, 2 125 `test`. |
| `git diff --check` | exit 0 |

No hubo hallazgos de mojibake fuera del alcance que listar. Pendiente: ninguno para H-058/H-063. Las integraciones externas siguen representadas por los puertos simulados de las pruebas y la demo.
