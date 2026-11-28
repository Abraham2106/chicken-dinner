# @chicken-dinner/link-payments

Tarjeta de un solo uso para que un agente pague una compra concreta con aprobación humana. Puerto + adapter del gateway de connectors de Sprites + fake determinista. Sin dependencias: solo Node 24 (`node:*` y `fetch`), ejecutado con type stripping nativo (imports con `.ts`, sin `enum`/`namespace`/parameter properties).

Fuente oficial: [Link Agent Payments — Fly.io docs](https://docs.fly.io/sprites/concepts/link-agent-payments) y [Connectors de Sprites](https://docs.fly.io/sprites/concepts/connectors.md#configuring-access). El gateway documentado es `https://api.sprites.dev/v1/gateway/link/<connection_id>/spend_requests`: el gateway añade y refresca el token de Link, así que el Sprite nunca ve la credencial ni envía `Authorization`.

## Reglas del dominio (según la documentación oficial)

| Regla | Valor |
| --- | --- |
| Contexto de la compra | ≥ 100 caracteres; se valida localmente, nunca se rellena ni se recorta una solicitud inválida |
| Límite por solicitud | $500 (50 000 centavos) |
| Límite por día | $500 |
| Límite por 30 días | $20 000 |
| Ventana de aprobación | 30 minutos desde la creación |
| Vida de la tarjeta | 12 horas desde la aprobación |
| Regiones | Cuentas de Link en EE. UU. y Canadá (`us`, `ca`); monedas `usd`, `cad` |
| Aprobación | **Siempre humana**, en la app de Link. El cliente no tiene método `approve`; el único `approve` del paquete vive en `testing.ts` y simula a la persona en los tests |

La tarjeta está ligada a un `requestId`, a un monto aprobado y a un `expiresAt`. Link aplica el uso único y el tope del monto; este paquete no inventa un "consumo" local que no puede observar. `getCard` es una lectura repetible (útil tras un fallo de escritura) y `writeCardToFile` guarda el JSON sin imprimirlo.

## Uso rápido

```ts
import { createGatewayExecutor, createLinkPayments, cardSummary, writeCardToFile } from '@chicken-dinner/link-payments';

const executor = createGatewayExecutor({
  connectionId: process.env['LINK_CONNECTION_ID']!, // añadido por un humano en el dashboard
});
const link = createLinkPayments({ executor });

const request = await link.create({
  merchant: { name: 'Stripe Press', url: 'https://press.stripe.com' },
  amountCents: 3500,
  currency: 'usd',
  context: "Buying 'Working in Public' for the user, who asked for this book in today's session and set a 40 USD budget for it.",
  test: true,
});

// El agente espera a que la persona apruebe en la app de Link.
const approved = await link.waitForApproval(request.id);
const card = await link.getCard(request.id);
await writeCardToFile('/tmp/link-card.json', card);
console.log(cardSummary(card)); // número y CVC redactados
```

Nunca pongas un token en el código ni en logs. En modo `gateway` no se envía `Authorization`; en modo `direct` (solo desarrollo local) el valor lo produce una función `authorization: () => string` inyectada por el llamador.

### Fakes

```ts
import { createFakeLinkPayments, sampleInput } from '@chicken-dinner/link-payments/testing';

const fake = createFakeLinkPayments();
const request = await fake.client.create(sampleInput());
fake.approve(request.id);              // simula la aprobación HUMANA
fake.clock.advance(12 * 60 * 60_000);  // vencimiento determinista de la tarjeta
```

`createManualClock` y `createManualSleep` hacen que `waitForApproval`, los timeouts y el vencimiento sean instantáneos y reproducibles.

## Arquitectura

```
src/
  types.ts            puertos SpendRequestExecutor / LinkPayments, SingleUseCard, SpendRequest
  constants.ts        límites publicados, monedas, regiones, ventanas de tiempo
  errors.ts           LinkPaymentsError con código estable (22 códigos) y mapeo HTTP
  validation.ts       contexto ≥ 100, monto, moneda, región, merchant, ids
  client.ts           fachada: create / retrieve / waitForApproval / getCard / cancel / list
  limits.ts           cupo local móvil (diario y de 30 días), error 'limit_exceeded'
  parse.ts            normalización estricta de respuestas; conserva rawStatus
  transport.ts        HttpTransport inyectable, URL del gateway, assertStatus, parseJsonBody
  gateway-executor.ts adapter real sobre el gateway (o modo directo)
  card.ts             redacción y escritura segura de la tarjeta a archivo
  testing.ts          executor en memoria, reloj manual y sleep manual (solo tests)
  index.ts            API pública
test/
  contract.ts         suite compartida: memoria y gateway deben pasarla
  *.test.ts           casos específicos de cada adapter y de cada módulo
  fakes/link-server.ts servidor node:http con la ruta del gateway
  package.json        shim para que `node --test <directorio>` funcione en Node 24
  index.ts            importa las suites para ese shim
```

Un error de red, de la API o de parseo **siempre lanza** `LinkPaymentsError` con un `code`; nunca se convierte en `false`, `undefined` ni en una lista vacía. El listado vacío legítimo (`[]`) solo aparece cuando el servidor devuelve efectivamente una lista vacía.

## Pruebas y compuertas

```sh
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/link-payments/tsconfig.json
node --test packages/link-payments/test/
node --test "packages/link-payments/test/**/*.test.ts"
```

Node 24 no descubre tests si se le pasa un directorio a `--test`: intenta cargarlo como módulo. `test/package.json` (`main: index.ts`) y `test/index.ts` hacen que la forma con directorio funcione sin cambiar las suites; el glob sigue ejecutando cada `*.test.ts` por separado.

## Limitaciones conocidas

- La forma exacta campo por campo del JSON de `spend_requests` no está documentada en las páginas públicas de Fly. Se aceptan alias razonables (`amount`/`amount_cents`, `status`/`state`, `card_details`, ...) y se conserva `rawStatus` para no perder información. Los nombres usados (`request_approval`, `merchant_name`, `amount`, `context`) se infieren de los flags documentados de `link-cli`; verificar contra una conexión real antes de depender de ellos en producción.
- `fetchTransport` no impone un timeout propio; el gateway de Sprites tiene su propio límite. El timeout de aprobación es local y no cancela la solicitud en Link: para eso está `cancel`.
- La aprobación no se puede automatizar desde este paquete. Es una decisión de diseño, no una laguna.
- Los límites locales son orientativos: el servidor de Link es la autoridad.

## Trabajo pendiente para el bulk

1. **Contrato HTTP verificado en vivo**: sustituir los alias inferidos por los nombres exactos del API tras ejecutar `link-cli spend-request create|retrieve --format json` contra una conexión real, y añadir tests de contrato que fallen si el servidor cambia el campo `status`.
2. **Cancelación automática al vencer la ventana**: hoy `waitForApproval` lanza `request_expired` pero no cancela la solicitud en Link; añadir una opción `cancelOnTimeout` que llame a `executor.cancel` y documentar que es irreversible.
3. **Persistencia del ledger**: `createSpendLedger` es solo memoria del proceso. Implementar un `SpendLedger` respaldado por `@chicken-dinner/kv` (claves por día y por ventana de 30 días, con expiración) para que un reinicio del Sprite no reinicie los cupos.
4. **Reintentos con backoff en el gateway**: `429` y `5xx` ya se mapean a códigos estables, pero no se reintentan. Añadir un `retry` inyectable con `Retry-After` y jitter, sin reintentar `POST` de creación para no duplicar solicitudes.
5. **Notificación en vez de sondeo**: explorar el webhook o el evento de la app de Link (si existe documentación pública) para reemplazar `waitForApproval` por una espera basada en eventos, manteniendo el `AbortSignal`.
6. **Custodia de la tarjeta**: `writeCardToFile` usa `wx` y modo `0o600` en POSIX; en Windows conviene verificar ACLs del directorio y, si el Sprite es compartido, cifrar el archivo con una clave del entorno (nunca literal en código ni en logs).
