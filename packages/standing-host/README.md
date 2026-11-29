# @chicken-dinner/standing-host

Agente anfitrión Standing. El flujo usa las APIs públicas de `standing-core` y `standing-ports`. El punto de entrada `src/main.ts` ensambla el host y la billetera simulada o ejecuta el demo reproducible.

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

## Host HTTP con servicios simulados

Desde la raíz del repo, copia `standing.config.example.json` a `standing.config.json` y ejecuta:

```sh
node packages/standing-host/src/main.ts serve --config standing.config.json
node packages/standing-host/src/main.ts invite --config standing.config.json --agent cuenta-b/visitante --services catalog-search --cap 20 --days 7
```

Ejecuta `invite` desde una sesión privada. Emite la invitación por stdout para su entrega fuera de banda. El host escucha en el puerto configurado. `GET /health` comprueba disponibilidad y `POST /request` requiere una invitación Bearer. El límite es de 64 KiB por cuerpo y 60 peticiones por minuto por invitación autenticada durante la vida del proceso.

Para enviar una petición con el rol billetera, usa una configuración como esta:

```json
{"profile":"live","role":"wallet","agent":{"ownerId":"cuenta-b","agentId":"visitante"},"hostUrl":"http://127.0.0.1:8080"}
```

Guarda la petición en un archivo JSON con `interactionId`, `service` y `requestText`. `amountUsd`, `requestedTool` y `adopted` son opcionales. Invoca `send --config wallet.json --request request.json` con la invitación por stdin. Para revocarla, invoca `revoke --config standing.config.json` en el host con la invitación por stdin. Para repetir el demo existente, usa una configuración `{"profile":"offline"}` y el comando `demo`.

Usa un solo proceso `serve` por directorio de estado. El servidor confirma cada interacción después de publicar un snapshot que reúne lazos, billeteras simuladas, continuidad local, diario y respuesta. El mismo `interactionId` por visitante devuelve la respuesta guardada si coinciden la invitación y el contenido. Un cambio de contenido devuelve 409. Los archivos de invitación permiten emitir o revocar desde otro proceso mientras el host sigue activo.

Las invitaciones en disco llevan `real`. `Responde` usa la dirección del socket y distingue red de loopback. El rótulo de una conexión de red no identifica la cuenta Fly del visitante. El demo offline conserva los juicios `seeded`. Cada anfitrión debe tener su propio directorio privado de estado.

## Activación por puerto

En `live`, activa un puerto a la vez en `ports` y configura su entrada en `connectors`. El arranque compara proveedor e ID con el gateway antes de aceptar peticiones.

| Puerto | Configuración |
|---|---|
| `reasoner` | `connectors.ollama`, `ollama.model` |
| `continuity` | `connectors.pinecone`, `pinecone.indexName` |
| `journal` | `connectors.box`, `box.folderId` |
| `judge` | `connectors[jev.provider]`, `jev.provider`, `jev.model` |
| `worker` | `connectors.apify`, `apify.actors`, `apify.startUrl` HTTPS fijada por operador |
| `sleep` | `ports.sleep: "real"`, ejecutado dentro del Sprite con `sprite-env` |

Una interacción que falla después de iniciar operaciones externas queda pendiente de conciliación. Repetir el mismo identificador devuelve 409. Si falla la consolidación tras guardar su inicio, el host devuelve 503 hasta que se concilie el estado. El diario y los checkpoints pueden contener datos privados de la relación.

## Límites

Los valores de niveles, continuidad y gasto son provisionales. El llamador declara la adopción. Consulta el [estado de Standing](../../ESTADO.md) para ver qué activaciones cuentan con evidencia en vivo.

## Verificación

Desde la raíz: `node toolchain/node_modules/typescript/bin/tsc -p packages/standing-host/tsconfig.json` y `node --test "packages/standing-host/test/**/*.test.ts"`.
