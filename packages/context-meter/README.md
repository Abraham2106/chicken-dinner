# @chicken-dinner/context-meter

Medidor de contexto para corridas de agente: tokens por corrida/modelo/proveedor/tool, porcentaje de ventana con alerta al 40 %, caché **medida** (nunca estimada) y costo por corrida calculado desde afuera con una tabla de precios inyectada en USD por millón de tokens. Cero dependencias: solo Node 24 y módulos `node:*`, ejecutado con type stripping nativo de TypeScript. Sin secretos: ningún token, llave ni credencial entra al paquete ni a sus reportes.

## Uso rápido

```ts
import { createContextMeter } from '@chicken-dinner/context-meter';
import { createStaticPriceTable } from '@chicken-dinner/context-meter';
import { createAlertRecorder, createManualClock } from '@chicken-dinner/context-meter/testing';

const alertas = createAlertRecorder();
const meter = createContextMeter({
  windowTokens: 200_000,
  clock: createManualClock(),
  alertSink: alertas,
});

// La evidencia de caché la trae el llamador desde la respuesta real del proveedor.
await meter.record({
  runId: 'run-1',
  provider: 'anthropic',
  model: 'claude',
  tool: 'buscar',
  input: 15_000,
  output: 2_000,
  cache: { source: 'provider:anthropic', reads: 80_000, writes: 3_000, at: new Date().toISOString() },
});

console.log(meter.window({ runId: 'run-1' })); // { percent: 50, state: 'alert', ... }

// Los precios NO están en el paquete: los inyecta el llamador.
const precios = createStaticPriceTable([
  {
    provider: 'anthropic', model: 'claude',
    price: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  },
]);
console.log(meter.cost(precios).usd);
console.log(meter.toMarkdown({ prices: precios }));
```

## Modelo

- **Tokens**: cuatro clases acumulables — `input` (sin caché), `output`, `cacheRead` y `cacheWrite`. `snapshot(filter?)` filtra por `runId`, `provider`, `model` y `tool`; devuelve copias aisladas. `totalTokens` suma las cuatro clases.
- **% de ventana**: `window(filter?)` devuelve `usedTokens`, `windowTokens`, `ratio`, `percent`, `threshold`, `state` (`ok` | `alert`) y `crossedAt`. La regla del 40 % es el umbral por omisión (`DEFAULT_ALERT_THRESHOLD = 0.4`): la alerta se emite al **alcanzar** el umbral, una sola vez por corrida. El denominador se inyecta con `windowTokens` o con `windows` (reglas por proveedor/modelo con comodín `*`, precedencia: exacto > proveedor > modelo > global). Sin denominador aplicable falla con error tipado; nunca se inventa uno.
- **Caché medida**: la única forma de contar `cacheRead`/`cacheWrite` es una `CacheMeasurement` con `source`, `reads`, `writes` y `at`, entregada en el evento o devuelta por una `CacheProbe` inyectada. Sin evidencia, la operación se marca `measured: false` y `cacheCoverage` baja; el medidor **no rellena** ceros ni estimaciones. `cacheHitRate = cacheRead / (input + cacheRead)` y es `null` sin denominador.
- **Costo desde afuera**: `cost(prices, filter?)` y `report({ prices })` usan una `PriceTable` inyectada. `calculateCost` aplica `(tokens × USD por millón) / 1_000_000` a las cuatro clases y agrupa por corrida, proveedor, modelo y tool. Si no hay precio aplicable se lanza `missing_price`: un precio ausente **nunca** se convierte en USD 0 ni en un reporte vacío.

## Puertos

| Puerto | Contrato | Implementación de referencia |
| --- | --- | --- |
| `Clock` | `now(): string` (ISO) | `systemClock`; `createManualClock()` en `/testing` |
| `CacheProbe` | `measure(input): CacheMeasurement \| null` | `createFakeCacheProbe(muestras)` en `/testing` |
| `AlertSink` | `emit(alert): void \| Promise<void>` | `createAlertRecorder()` en `/testing` |
| `PriceTable` | `lookup(ref): PricePerMillion \| null` | `createStaticPriceTable(entries)` |

`createContextMeter({ windowTokens?, windows?, alertThreshold?, clock?, cacheProbe?, alertSink?, idGenerator? })`. Un error de sonda se propaga como `measurement_failed` y un error del destino de alertas como `sink_failed`: ninguno se disfraza de "sin caché", "sin alerta" ni lista vacía.

## Reportes

`report(options?)` construye un `MeterReport` serializable (`schema: 1`). `toJson(report)` y `toMarkdown(report)` son deterministas y escapan el texto libre (`|`, backticks, saltos de línea) para no romper tablas. El costo aparece como `null` en el reporte solo cuando el llamador **no** inyectó precios; con tabla inyectada, un precio faltante es un error.

## Errores

`ContextMeterError` lleva un `code` estable y se distingue con `isContextMeterError(error, code?)`:

| Código | Significado |
| --- | --- |
| `invalid_option` | Configuración, filtro o fecha inválida |
| `invalid_usage` | Conteo de tokens inválido (negativo, fraccionario, no numérico) |
| `invalid_measurement` | Evidencia de caché incompleta o falsa |
| `invalid_price` | Tabla o precio mal formado |
| `missing_price` | No hay precio inyectado para ese proveedor/modelo |
| `not_found` | No hay ventana definida para ese proveedor/modelo |
| `measurement_failed` | La sonda de caché lanzó un error |
| `sink_failed` | El destino de alertas lanzó un error |

## Tests

```sh
node --test packages/context-meter/test/
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/context-meter/tsconfig.json
```

La suite de contrato (`test/contract.ts`) se ejecuta contra `createContextMeter` y verifica acumulación, filtros, caché medida/no medida, alerta del 40 %, costo inyectado, determinismo de reportes y reinicio. Los relojes, sondas y alertas son fakes deterministas: no se hace red ni se contacta a proveedores. `test/package.json` da el `main` que Node 24 necesita para `node --test <directorio>`; los `*.test.ts` siguen siendo la única fuente de pruebas.

## Supuestos no verificados

- La regla del 40 % se toma como política del proyecto (`docs/MODULOS-HACKSGIVING.md`), no como un estándar externo medido: el umbral es inyectable y su valor por omisión es una decisión, no una verdad empírica.
- El convenio `input` sin caché + `cacheRead`/`cacheWrite` separados sigue la forma de reportes de uso de proveedores; el mapeo concreto de campos lo hace el llamador al construir `CacheMeasurement`, porque este paquete no habla con ninguna API.
- Los USD por millón son decimales del llamador; no se aplica redondeo contable a centavos, solo a nueve decimales (`roundUsd`).

## Trabajo pendiente para el bulk

La base cumple el contrato: fachada, puertos, contador por corrida/modelo/proveedor/tool, alerta del 40 %, caché con evidencia, costos con tabla inyectada, reportes JSON/Markdown, fakes y suite de contrato. Ampliaciones previstas:

- Adapter de `CacheProbe` que lea contadores reales de caché KV de un proveedor concreto a través del gateway de Sprites, sin credenciales en el proceso.
- Persistencia del acumulador y del latch de alertas en SQLite (`node:sqlite`) para sobrevivir a cold wakes del Sprite.
- Ventanas móviles por tiempo (minuto/hora/día) además de la acumulación por corrida, reutilizando el mismo `WindowSpec`.
- Presupuesto de USD por corrida que consuma `CostBreakdown` y corte el loop antes de cruzar el umbral, con aprobación humana para subirlo.
- Reporte de tendencias (tokens/costo por corrida a lo largo de varias corridas) con exportación a `FACTS.json` para el proof site.
