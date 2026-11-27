# Reglas para agentes que trabajan en este repo

1. Lee `docs/ARCHITECTURE.md` y `docs/CONTEXTO-HACKSGIVING.md` antes de empezar.
2. Trabaja **solo** dentro del alcance (`scope`) de tu tarea. No toques paquetes de otras tareas salvo que la tarea lo diga.
3. Código real: sin relleno, sin duplicar código para inflar líneas, sin stubs que finjan funcionar. Si algo no se puede implementar, dilo en tu resumen.
4. Todo lo que escribas compila (`npm run typecheck`) y tiene tests que pasan (`npm test`).
5. No añadas secretos ni tokens. Las credenciales viven en connectors de Sprites.
6. No hagas push ni cambies remotos; Silka integra tu rama.
7. **CERO DEPENDENCIAS (recordatorio obligatorio: la red de la máquina va a ~0.5 Mbps).**
   - Prohibido `npm install`, `npx`, `pnpm`, `yarn` o descargar paquetes. No agregues `dependencies` ni `devDependencies`.
   - Solo Node ≥ 24 y sus módulos `node:*` (`node:test`, `node:assert/strict`, `node:http`, `node:crypto`, `node:zlib`, `node:sqlite`, `node:fs/promises`, `fetch`, `WebSocket`...).
   - TypeScript se ejecuta con el **type stripping nativo de Node**: usa solo sintaxis borrable (nada de `enum`, `namespace`, parameter properties ni decoradores), importa con extensión `.ts` (`import { x } from './x.ts'`) y usa `import type` para los tipos.
   - Tests con `node --test` (archivos `test/**/*.test.ts`).
   - **Toolchain ya instalado y compartido** (no instales nada): `C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules` tiene `typescript` 5.9.3, `@types/node` 24, `eslint` 9 y `vitest` 2.1.9. Typecheck obligatorio de tu paquete:
     `node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/<p>/tsconfig.json`
     Cada paquete lleva `tsconfig.json` con: `strict`, `noUncheckedIndexedAccess`, `target` ES2023, `module`/`moduleResolution` NodeNext, `allowImportingTsExtensions`, `noEmit`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `skipLibCheck`, `types: ["node"]`, `typeRoots: ["C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/@types"]`, `include: ["src", "test"]`.
   - Para APIs externas, guíate por la **documentación oficial en internet** (la lectura web sí está permitida) y cita la URL en un comentario de cabecera del cliente.
8. **Dos fases por paquete:**
   - **Base (agente Haiku):** versión mínima profesional. Diseño, puerto e interfaces completas, errores tipados, un adapter de referencia (memoria y, si aplica, uno real), la suite de contrato `test/contract.ts` y un README con la sección "Trabajo pendiente para el bulk".
   - **Bulk (Codex / OpenCode):** amplía sobre la base ya integrada. Implementa los adapters y las funciones listados en "Trabajo pendiente para el bulk", sin cambiar el puerto salvo que sea imprescindible (y entonces explícalo). Cada adapter nuevo pasa la suite de contrato existente. Respeta el estilo de la base.
   - **Conteo honesto:** se reportan siempre LoC de `src` y de `test` por separado.
9. Al terminar, resume: qué hiciste, LoC añadidas (`npm run loc`), qué quedó pendiente.
