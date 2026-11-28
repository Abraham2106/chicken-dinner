# @chicken-dinner/standing-host

Agente anfitrión Standing. Encadena las APIs públicas de `standing-core` y `standing-ports`; no importa adaptadores concretos ni abre conexiones por cuenta propia. El ejemplo de referencia usa los dobles de memoria y juicios grabados.

## Recorrido de una petición en 10 pasos

1. **Llega:** verifica invitación, servicio, agente visitante, dueño y vigencia. Un rechazo termina aquí: no crea lazo ni ejecuta el worker.
2. **Se reconoce:** compara la petición con la historia privada de esa relación. Una marca agrega un evento `continuity-flag` y fuerza el nivel `new` en esta petición. Luego recuerda la petición.
3. **Elige nivel:** lee `W` del lazo anfitrión → visitante. `read-only` siempre se impone al worker; una escritura declarada o un servicio configurado como escritura se rechaza antes de invocarlo.
4. **Paga:** la billetera del visitante decide antes del servicio. Un pago pendiente/denegado o un monto sobre el cap de invitación termina la petición sin servicio, razonamiento, juicio ni aprendizaje.
5. **Trabaja:** solo después del pago aprobado o registrado, ejecuta el worker y pasa cada salida por `sanitizeUntrusted`. La salida solo se conserva como dato.
6. **Piensa:** llama al reasoner con la historia privada y los datos saneados. Su texto no decide nivel, permiso, tope, pago ni aprendizaje.
7. **Evalúa:** el juez devuelve `r`, fallo y justificación; el juicio no puede editar reglas ni permisos.
8. **Aprende:** agrega al store anfitrión el evento dirigido anfitrión → visitante.
9. **Anota:** `describeChange` registra cada cambio de nivel o tope con causa, término dominante y etiqueta.
10. **Responde:** devuelve la traza completa. Cada paso lleva resultado, origen y causa.

## Dirección de los lazos (PA-14, SUP-07)

Cada lado usa su lazo saliente. El anfitrión consulta el lazo anfitrión → visitante para continuidad y nivel de herramientas. El pagador consulta el lazo visitante → anfitrión para el tope. Una misma interacción mantiene el mismo `interactionId` y `r`/`φ` en ambos stores; `adopted` es la adopción de quien recibe en el lado correspondiente. Los stores no se comparten implícitamente.

## Noche y evidencia

`runNight` debe ejecutarse antes de dormir o al despertar (SUP-08): un Sprite dormido no ejecuta procesos. Consolida por tiempo, poda y guarda el snapshot JSON en el puerto de sueño. `wake` compara el store actual con el snapshot más reciente.

## Real / sembrado / simulado hoy

- **Real:** las decisiones de regla, nivel, tope, saneamiento, consolidación y diff corren localmente usando `standing-core`.
- **Sembrado:** los juicios grabados informan `origin: seeded`.
- **Simulado:** transporte local y de dos agentes, pagos automáticos, e implementaciones en memoria de invitación, continuidad, worker, reasoner, diario y checkpoints. El transporte HTTP solo escucha en `127.0.0.1`, atiende `POST /request` y cierra cada respuesta. No conecta Sprites reales.
- Las implementaciones reales disponibles en `standing-ports` requieren adaptadores y credenciales externas; este paquete no las configura ni afirma haberlas ejercitado. No realiza `fetch`.

## Límites

Los valores por defecto de niveles, continuidad y gasto son provisionales. La observación de adopción es explícita en el llamador del juicio. La persistencia de `BondStore` depende del host de la aplicación. La versión local no demuestra comunicación entre cuentas Fly ni pagos reales.

## Verificación

Desde la raíz: `node toolchain/node_modules/typescript/bin/tsc -p packages/standing-host/tsconfig.json` y `node --test "packages/standing-host/test/**/*.test.ts"`.
