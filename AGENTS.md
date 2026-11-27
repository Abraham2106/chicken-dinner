# Reglas para agentes que trabajan en este repo

1. Lee `docs/ARCHITECTURE.md` y `docs/CONTEXTO-HACKSGIVING.md` antes de empezar.
2. Trabaja **solo** dentro del alcance (`scope`) de tu tarea. No toques paquetes de otras tareas salvo que la tarea lo diga.
3. Código real: sin relleno, sin duplicar código para inflar líneas, sin stubs que finjan funcionar. Si algo no se puede implementar, dilo en tu resumen.
4. Todo lo que escribas compila (`npm run typecheck`) y tiene tests que pasan (`npm test`).
5. No añadas secretos ni tokens. Las credenciales viven en connectors de Sprites.
6. No hagas push ni cambies remotos; Silka integra tu rama.
7. Al terminar, resume: qué hiciste, LoC añadidas (`npm run loc`), qué quedó pendiente.
