# @chicken-dinner/sprites-gateway

Transporte HTTP para los conectores de Fly.io Sprites. Cero dependencias de runtime: solo Node 24 (`fetch`, `node:*`) y TypeScript con type stripping nativo.

Documentación oficial consultada:

- Connectors: https://docs.fly.io/sprites/concepts/connectors
- Referencia de la API (esquemas `Connection`, `setup_url`, `usage_snippet`): https://docs.fly.io/sprites/api/connectors/list-connectors.md
- OpenAPI de Sprites: https://docs.fly.io/sprites/api/openapi.json
- Página de productos: https://fly.io/connectors/

El paquete es autónomo: no importa otros paquetes del monorepo. Dos modos:

| Modo | URL | Credencial |
| --- | --- | --- |
| `gateway` | `https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>` | Sin `Authorization`: el gateway identifica al Sprite y adjunta el token |
| `direct` | URL base inyectada, por defecto **loopback** | `Authorization: Bearer <token>` inyectado por el llamador, solo para desarrollo local |

## Uso rápido

```ts
import {
  GatewayTransport,
  DirectTransport,
  listConnectors,
  permissionFor,
  UsageLedger,
  summarizeUsage,
} from '@chicken-dinner/sprites-gateway';

const ledger = new UsageLedger();

// 1) Descubrir qué hay disponible dentro del Sprite.
const catalog = await listConnectors({ ledger });
for (const connector of catalog.connected) {
  console.log(connector.provider, connector.gatewayBaseUrl, connector.scopes);
}

// 2) Si falta un conector o le faltan scopes, se lo pedimos al humano.
const permission = permissionFor(catalog, 'github');
if (permission !== null) {
  console.log(permission.message); // contiene setup_url / request_scopes_url
}

// 3) Llamar al proveedor por el gateway (sin token).
const github = new GatewayTransport('github', 'conn_gh789abc012', { ledger });
const issue = await github.json<{ number: number }>('/repos/acme/website/issues', {
  method: 'POST',
  body: JSON.stringify({ title: 'Flaky test en CI' }),
});
console.log(issue.number);

// 4) Registro de uso: proveedor, ruta, bytes, ms, estado.
console.log(JSON.stringify(ledger.toJSON()));
console.log(summarizeUsage(ledger.entries));
```

Modo directo, solo para probar contra un servidor local:

```ts
const local = new DirectTransport('http://127.0.0.1:8080/api', process.env.MI_TOKEN ?? '');
const result = await local.request('/health');
// Para una URL no local hace falta autorización explícita:
const remote = new DirectTransport('https://api.ejemplo.test', token, { allowNonLoopback: true });
```

> El token nunca se guarda ni se imprime: vive en la cabecera de la petición. Los errores y el registro de uso contienen solo código, ruta (sin query), estado, request id, bytes y duración.

## Configuración

```ts
const transport = new GatewayTransport('github', 'conn_1', {
  timeoutMs: 15_000,        // por intento; por defecto 120_000 (timeout del gateway)
  retry: {
    maxAttempts: 4,         // 1 = sin reintentos
    baseDelayMs: 200,
    maxDelayMs: 5_000,
    factor: 2,
    jitter: true,
    respectRetryAfter: true,
  },
  transport: miHttpTransport, // inyectable; por defecto fetch global
  ledger,
});

const controller = new AbortController();
const response = await transport.request('/user', { signal: controller.signal });
```

- **Timeout**: se compone con el `AbortSignal` del llamador; al vencer se lanza `GatewayError('timeout')` y se reintenta.
- **Reintentos**: solo `429`, `408`, `5xx`, errores de red y timeouts. `Retry-After` (segundos o fecha HTTP, limitado por `maxDelayMs`) gana sobre el backoff exponencial con jitter. Un aborto externo nunca se reintenta. El temporizador impone el timeout aunque el transporte inyectado ignore `AbortSignal`.
- **Errores**: `401`, `403`, `404` y cualquier otro `4xx` se lanzan de inmediato. Ningún error se convierte en `false`, `null` ni lista vacía.

```ts
import { isGatewayError } from '@chicken-dinner/sprites-gateway';

try {
  await transport.request('/repos/acme/private');
} catch (error) {
  if (isGatewayError(error)) {
    console.error(error.code, error.status, error.requestId, error.attempts);
    // error.toJSON() es seguro para logs: no incluye cause ni stack.
  } else {
    throw error;
  }
}
```

## Servidor falso y contrato

```ts
import { startFakeServer, scriptedTransport, createManualClock } from '@chicken-dinner/sprites-gateway/testing';

const server = await startFakeServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end('{"ok":true}');
});
// ... usar server.url como base del modo directo
await server.close();

const script = scriptedTransport([
  { kind: 'response', status: 429, headers: { 'retry-after': '1' } },
  { kind: 'response', status: 200, body: 'ok' },
]);
```

`test/contract.ts` define una suite que ejecutan tanto `GatewayTransport` como `DirectTransport`: ruta y request id, 404 tipado, reintentos, agotamiento y registro de uso.

## Supuestos no verificados contra la API real

1. **Forma exacta de `/v1/gateway/list`.** La documentación describe `connections` con `gateway_base_url`, `usage_snippet`, `scopes` y `display_name`, y proveedores sin configurar con `setup_url` y `request_scopes_url`, pero el endpoint no aparece en el OpenAPI público. El parser acepta esas claves y variantes `camelCase` en `connections`, `providers`, `available` y `available_providers`. Si llega un cuerpo sin alguna de esas claves se lanza `GatewayError('parse')`, nunca una lista vacía.
2. **`connection_id`.** Cuando el item no trae el campo, se deriva del tercer segmento de `gateway_base_url` (`/v1/gateway/<provider>/<connection_id>/...`). Verificado contra los ejemplos de la documentación, no contra una respuesta en vivo.
3. **Request id.** Se buscan `x-request-id`, `fly-request-id`, `x-amzn-requestid` y `request-id`, y en el cuerpo `request_id` / `requestId`. Los nombres reales del gateway pueden ser otros; en ese caso `requestId` es `null` pero el error sigue siendo tipado.
4. **`Retry-After`.** Se interpreta según RFC 9110 (segundos o fecha HTTP) y se topa con `maxDelayMs` para no dormir días. No hay garantía documentada de que el gateway lo envíe; sin él se usa backoff exponencial.
5. **Timeout de 120 s.** Viene del contexto del hackathon y de la documentación del gateway, no de una medición propia. Es por intento, no presupuesto total.
6. **Modo directo.** La restricción a loopback es una guardia de esta librería, no una regla de la API de Sprites. `allowNonLoopback: true` la levanta explícitamente.
7. **Permisos.** `setup_url` y `request_scopes_url` se devuelven al llamador para que los abra un humano; este módulo no crea conectores ni gestiona OAuth.
8. **Políticas de endpoint.** Los patrones allow/block del gateway no se evalúan aquí: eso pertenece al módulo de políticas de rutas. Un `403` se reporta como `forbidden`, con su request id.

## Verificación

```bash
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/sprites-gateway/tsconfig.json
node --test "packages/sprites-gateway/test/**/*.test.ts"
```

## Trabajo pendiente

- Persistir el `UsageLedger` en disco (`node:fs/promises`) con rotación de archivos, sin acoplar el transporte al filesystem.
- Tipar variantes de respuesta del listado cuando se observe tráfico real del gateway.
- Añadir un adaptador de permit-list de rutas que comparta el parser de este paquete con el módulo de políticas.
