# @chicken-dinner/apify

Puerto `ApifyClient` con adapters HTTP (token o gateway de Sprites) y fake en memoria para tests. Cero dependencias de runtime: solo `node:*` y `fetch`. TypeScript se ejecuta con el type stripping nativo de Node 24. Diseño de puertos y adapters: el mismo puerto lo implementan el cliente real y `createFakeApify`.

Documentación oficial de partida: https://docs.apify.com/api/v2

## Cliente

```ts
import { createApifyClient } from '@chicken-dinner/apify';

// Modo token: la llave va SOLO en la cabecera Authorization: Bearer, nunca en la URL.
const client = createApifyClient({
  auth: { kind: 'token', token: process.env.APIFY_TOKEN! },
});

// Modo gateway de Sprites: sin cabecera Authorization; el credencial no sale del gateway.
// Forma exacta de la URL: https://api.sprites.dev/v1/gateway/apify/<connection_id>/v2/...
const viaGateway = createApifyClient({
  auth: { kind: 'gateway', connectionId: process.env.SPRITES_CONNECTION_ID! },
});
```

El token se lee siempre del entorno (nunca hardcodeado). Opciones comunes del cliente: `name`, `transport`, `now`, `sleep`, `defaultPollIntervalMs`, `defaultRunTimeoutMs` y `defaultDatasetPageSize`.

## Correr el website-content-crawler

El preset fija un tope de páginas obligatorio: `maxCrawlPages` y `maxResults` se igualan al mismo valor, porque el Actor por defecto usa un número efectivamente ilimitado. Referencia: https://apify.com/apify/website-content-crawler.

```ts
import {
  createApifyClient,
  WEBSITE_CONTENT_CRAWLER_ACTOR,
  websiteContentCrawlerInput,
} from '@chicken-dinner/apify';

const client = createApifyClient({
  auth: { kind: 'token', token: process.env.APIFY_TOKEN! },
});

const input = websiteContentCrawlerInput('https://example.com', {
  maxCrawlPages: 50,
  maxCrawlDepth: 3,
  crawlerType: 'playwright:adaptive',
  respectRobotsTxtFile: true,
});

const run = await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, input, {
  maxItems: 50,
  maxTotalChargeUsd: 1,
  waitForFinish: 0,
});

console.log(run.id, run.status, run.defaultDatasetId);
```

`websiteContentCrawlerInput` acepta una o varias URLs, valida que sean http/https, deduce `maxResults` del tope y permite `includeUrlGlobs`, `excludeUrlGlobs`, `maxConcurrency`, `saveMarkdown`, `useApifyProxy` y `useSitemaps`. El tope máximo del preset es `CRAWLER_PAGE_CAP_MAX = 1000` y el por defecto `CRAWLER_PAGE_CAP_DEFAULT = 25`.

## Esperar, abortar y leer costo y uso

`waitForRun` hace polling hasta un estado terminal, respeta `timeoutMs` y `pollIntervalMs`, y acepta un `AbortSignal`. La corrida se identifica por `run.id`. Referencia: https://docs.apify.com/api/v2/actor-run-get.

```ts
import type { ApifyClient } from '@chicken-dinner/apify';

async function esperarYLeer(client: ApifyClient, runId: string): Promise<void> {
  const controller = new AbortController();

  const finished = await client.waitForRun(runId, {
    timeoutMs: 120_000,
    pollIntervalMs: 1000,
    signal: controller.signal,
  });

  const report = await client.usageOf(finished.id);
  console.log(report.runId, report.status);
  console.log(report.usageTotalUsd, report.computeUnits); // USD totales y compute units
  console.log(report.usage, report.usageUsd, report.chargedEventCounts);

  // Los mismos campos están en la corrida devuelta por getRun/startActor/waitForRun.
  console.log(finished.usageTotalUsd, finished.computeUnits);

  // Abortar una corrida en curso (gracefully envía eventos de persistencia antes de parar).
  const aborted = await client.abortRun(runId, { gracefully: true });
  console.log(aborted.status); // 'ABORTED'
}
```

Un campo ausente en la respuesta se conserva como `null`: nunca se rellena con `0` para fingir que la API reportó consumo. Los estados terminales son `SUCCEEDED`, `FAILED`, `TIMED-OUT` y `ABORTED`.

## Datasets paginados

Referencia: https://docs.apify.com/api/v2/dataset-items-get.

```ts
import type { ApifyClient } from '@chicken-dinner/apify';

async function leerDataset(client: ApifyClient, datasetId: string): Promise<void> {
  const page = await client.listDatasetItems<{ url: string; title?: string }>(datasetId, {
    offset: 0,
    limit: 100,
    clean: true,
    desc: false,
    fields: ['url', 'title'],
  });

  console.log(page.items, page.offset, page.limit, page.count, page.total);

  for await (const item of client.iterateDatasetItems<{ url: string }>(datasetId, {
    pageSize: 100,
    maxItems: 500,
    maxPages: 20,
  })) {
    console.log(item.url);
  }
}
```

`listDatasetItems` devuelve `items`, `offset`, `limit`, `count` (ítems de esa página) y `total` (cabecera `X-Apify-Pagination-Total`, o `null` si no vino). `iterateDatasetItems` recorre con `startOffset`, `pageSize`, `maxItems` y una guardia `maxPages` anti-bucle. El `limit` máximo aceptado es 1000.

## Store y selección con criterio registrado

Referencia: https://docs.apify.com/api/v2/store-get.

```ts
import { chooseStoreActor, type ApifyClient, type SelectionCriterion } from '@chicken-dinner/apify';

async function elegirActor(client: ApifyClient): Promise<void> {
  const results = await client.searchStore({
    search: 'website content crawler',
    limit: 20,
    offset: 0,
  });

  const criterion: SelectionCriterion = {
    minTotalRuns: 1000,
    minTotalUsers: 100,
    minUsers30Days: 10,
    minRating: 4,
    requirePricingModel: 'PAY_PER_EVENT',
    requireVerified: true,
    maxResults: 10,
  };

  const selection = chooseStoreActor(results, criterion);

  console.log(selection.criterion); // el criterio exacto usado, sin reescribir umbrales
  console.log(selection.evaluatedAt, selection.considered);
  if (selection.chosen !== null) {
    const { actor, reasons } = selection.chosen;
    console.log(actor.name, actor.signals, reasons);
  }
  for (const rejected of selection.rejected) {
    console.log(rejected.id, rejected.name, rejected.reasons);
  }
}
```

`chosen === null` significa "ningún candidato pasó el criterio", con los motivos de cada rechazo en `rejected`. Un error de la Store lanza `ApifyError`; nunca se disfraza de lista vacía ni de "no hay candidatos". Con `search`, la API limita el resultado a una sola página de hasta 100 ítems.

## Errores tipados

`ApifyError` expone `code`, `status`, `type` (el `error.type` del cuerpo de Apify), `runId` y `cause`. Los códigos estables son `invalid_input`, `invalid_option`, `auth`, `not_found`, `rate_limited`, `timeout`, `aborted`, `transport`, `parse` y `api` (`APIFY_ERROR_CODES`).

```ts
import { isApifyError, type ApifyClient, type ApifyErrorCode } from '@chicken-dinner/apify';

async function ejemplo(client: ApifyClient): Promise<void> {
  try {
    await client.getRun('run-inexistente');
  } catch (error) {
    if (isApifyError(error)) {
      const code: ApifyErrorCode = error.code;
      console.error(code, error.status, error.type);
    } else {
      throw error;
    }
  }
}
```

Regla: un error de la API **nunca** se trata como "no" ni como lista vacía. `assertStatus` lanza para cualquier respuesta no exitosa; el llamador decide qué hacer con el fallo. `null` solo significa "campo no reportado por la API".

## Transporte inyectable

`HttpTransport` es `(request: HttpRequest) => Promise<HttpResponse>`. `HttpRequest` trae `method`, `url`, `headers` y `body` opcional; `HttpResponse` trae `status`, `headers` (nombres en minúscula) y `body` (texto). El transporte por defecto es `fetchTransport()`.

```ts
import { createApifyClient, type HttpTransport } from '@chicken-dinner/apify';

const transportFalso: HttpTransport = async (req) => {
  if (req.url.includes('/datasets/ds-1/items')) {
    return { status: 200, headers: {}, body: '[{"url":"https://example.com"}]' };
  }
  return {
    status: 404,
    headers: {},
    body: JSON.stringify({ error: { type: 'record-not-found', message: 'no existe' } }),
  };
};

const clientConFake = createApifyClient({
  auth: { kind: 'token', token: process.env.APIFY_TOKEN! },
  transport: transportFalso,
});
```

Con ese transporte, `listDatasetItems('ds-1')` devuelve un ítem y cualquier otra ruta lanza `ApifyError` con `code === 'not_found'`. Para tests completos, `createFakeApify` de `@chicken-dinner/apify/testing` implementa el mismo puerto con reloj manual.

## Tests

```sh
node --test "packages/apify/test/**/*.test.ts"
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/apify/tsconfig.json
```

## Supuestos no verificados contra la API real

- La ruta del gateway de Sprites para Apify (`/v1/gateway/apify/<connection_id>/v2/...`, sin `Authorization`) es una suposición: no la verificamos en vivo. La forma del connector se tomó del convenio usado por otros paquetes del repositorio.
- La ruta canónica para iniciar una corrida es `/v2/actors/{actorId}/runs`; `/v2/acts/...` es la alternativa legacy que aparece en documentación y ejemplos antiguos. Elegimos la forma canónica y no hacemos fallback automático.
- No encontramos documentado un límite numérico máximo para `limit` en ítems de dataset, así que el cliente fija un techo local de 1000 por página. Si la API aceptara más, el cliente no lo pediría.
- `total` de `X-Apify-Pagination-Total` puede estar ausente: se devuelve `null`, no `0`. No asumimos que la cabecera siempre viene.
- En la Store, `sortBy` está deprecado y se ignora: no se envía en la query. El orden se decide en cliente entre los candidatos que pasan el criterio.
- `requireWaitForFinish` valida 0..60 segundos y el mapeo de estados HTTP a códigos (408 → `timeout`, 410 → `not_found`) son convenciones derivadas de la documentación, no comprobadas contra respuestas reales.
- Adicionalmente, la semántica de `clean` en el fake es aproximada: filtra ítems que quedan vacíos tras aplicar `fields`/`omit`, sin replicar las reglas exactas de "clean items" del Actor.

Fuentes consultadas: https://docs.apify.com/api/v2, https://docs.apify.com/api/v2/actor-run-get, https://docs.apify.com/api/v2/dataset-items-get, https://docs.apify.com/api/v2/store-get, https://apify.com/apify/website-content-crawler.
