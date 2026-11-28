# @chicken-dinner/connectors-misc

Clientes finos, tipados y sin dependencias para siete proveedores del tablero de Fly.io Hacksgiving:

| Proveedor | Operaciones | Documentación oficial |
|---|---|---|
| Exa | `search`, `getContents` | https://docs.exa.ai/reference/search · https://docs.exa.ai/reference/contents |
| Tavily | `search` | https://docs.tavily.com/documentation/api-reference/endpoint/search |
| Firecrawl | `scrape`, `crawl` | https://docs.firecrawl.dev/api-reference/endpoint/scrape · https://docs.firecrawl.dev/api-reference/endpoint/crawl-post |
| AgentMail | `send`, `listMessages`, `getMessage` | https://docs.agentmail.to/api-reference/inboxes/messages/send |
| Resend | `sendEmail` | https://resend.com/docs/api-reference/emails/send-email |
| Slack | `postMessage`, `history` | https://docs.slack.dev/reference/methods/chat.postMessage |
| GitHub Issues | `create`, `comment`, `list` | https://docs.github.com/en/rest/issues/issues |

El gateway se documenta en `docs/CONTEXTO-HACKSGIVING.md`: `https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>`, sin cabecera `Authorization`.

## Diseño

- **Puertos e interfaces.** `ClientOptions` (`auth`, `transport?`, `baseUrl?`) es la entrada común; cada cliente expone sus propios tipos de petición y respuesta en `src/index.ts`. No hay clases bases con estado oculto.
- **Errores tipados.** `ConnectorError` con `code` (`invalid_request`, `auth`, `not_found`, `rate_limited`, `remote`, `transport`, `malformed`, `api_error`), `status` y `provider`. Un error de API nunca se convierte en `false`, `null` ni en una lista vacía: `send` comprueba el estado HTTP antes de devolver la respuesta y `assertSuccess` sigue disponible como auxiliar público.
- **Transporte inyectable.** `HttpTransport = (request: HttpRequest) => Promise<HttpResponse>`. `fetchTransport()` es el adaptador de referencia; se puede sustituir en cada constructor para tests o para un transporte con reintentos.
- **Dos modos de credencial.** `{ kind: 'token', token }` para uso local (el llamador decide cómo obtiene el secreto) y `{ kind: 'gateway', connectionId }` para el Sprite, que jamás ve el token y omite `Authorization`. `withAuthDefaults` elige la cabecera correcta por proveedor (`x-api-key` en Exa, `authorization: Bearer` en el resto).
- **Sin secretos en logs.** `redactSecrets` enmascara el valor inyectado y los formatos de token habituales antes de incluir cualquier detalle del proveedor en un mensaje de error. Los errores no contienen cabeceras ni cuerpo de petición.
- **CERO dependencias.** Solo `node:*` y `fetch`. TypeScript con type stripping nativo: imports con `.ts`, `import type`, sin `enum`/`namespace`/parameter properties/decoradores.

```ts
import { ExaClient } from '@chicken-dinner/connectors-misc';

const exa = new ExaClient({
  auth: { kind: 'gateway', connectionId: 'conn_abc123' },
});
const { results } = await exa.search({ query: 'Hacksgiving 2026', numResults: 5 });
```

En local, sin gateway: `auth: { kind: 'token', token: process.env.EXA_KEY ?? '' }`. La validación rechaza tokens vacíos antes de enviar nada.

## Tests

Cada proveedor tiene su propio servidor falso con `node:http` en `test/*.test.ts`, más `test/gateway.test.ts` para el modo Sprites y `test/transport.test.ts` para el transporte compartido. `test/contract.ts` centraliza las aserciones de error tipado y de no filtrado de credenciales.

```bash
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/connectors-misc/tsconfig.json
node --test packages/connectors-misc/test/
```

`test/index.js` es la entrada que resuelve `node --test packages/connectors-misc/test/` en este runtime de Node; importa las mismas suites, sin duplicar ni saltar ninguna.

## Trabajo pendiente para el bulk

- Reintentos y backoff centralizados en el transporte (429 / 5xx con `Retry-After`), sin cambiar el puerto `HttpTransport`.
- Cursor automático para `conversations.history` de Slack y paginación de AgentMail/GitHub Issues detrás de un `async function*`.
- `FirecrawlClient.watch` (estado de un crawl en curso) y `scrape` con streaming NDJSON; hoy sólo se entregan `scrape` y arranque de `crawl`.
- `AgentMailClient` : gestión de inboxes y borrado de mensajes; `ResendClient` : `getEmail`, `listEmails` y webhooks de entrega.
- Libro de uso por llamada (proveedor, ruta, bytes, ms, estado) similar al de `sprites-gateway`, para estimar costo por corrida.
- Normalización de formatos de fecha y de `costDollars` cuando el proveedor cambia el esquema (hoy se leen de forma defensiva, sin coerción silenciosa).
- Preajustes de `baseUrl` y de cabeceras para despliegues tras un proxy inverso dentro del Sprite.
