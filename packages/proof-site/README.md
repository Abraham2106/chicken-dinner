# @chicken-dinner/proof-site

Genera tres vistas del juez (`60 s`, `3 min`, `10 min`), una página `/proof` con los fallos reales y un `ESTADO.md` con el estado honesto, todo a partir de un `FACTS.json` validado. Cero dependencias: solo Node 24 y módulos `node:*`, con type stripping nativo de TypeScript.

## Principio

Un sitio de prueba que maquilla sus fallos no prueba nada. Por eso:

- Los fallos se muestran con **esperado, observado y motivo**; nunca se resumen en «no» ni se omiten.
- `ESTADO.md` solo dice `VERIFICADO` cuando no hay fallos ni pendientes. Con cualquier fallo dice `FALLIDO`.
- La salida es determinista: el orden de los hechos y de los presupuestos se canoniza, y nunca se consulta el reloj, el azar ni el entorno. La única fecha es la declarada en `FACTS.json`.
- Un error de API (archivo ausente, HTTP 503, JSON inválido) es un error tipado, no una lista vacía ni una respuesta que parece válida.

## FACTS.json

```json
{
  "schema": 1,
  "project": "Agente de accion de gracias",
  "asOf": "2026-11-27T12:00:00.000Z",
  "facts": [
    {
      "id": "h-01",
      "claim": "El agente corre en un Sprite de Fly.io",
      "status": "verificado",
      "budgets": ["60s", "3m", "10m"],
      "evidence": [
        {
          "kind": "test",
          "ref": "test/sprite-runtime.test.ts",
          "detail": "El test comprueba el service",
          "observedAt": "2026-11-27T11:58:00.000Z"
        }
      ]
    },
    {
      "id": "h-02",
      "claim": "El conector publica el archivo",
      "status": "fallido",
      "budgets": ["60s", "3m", "10m"],
      "evidence": [
        {
          "kind": "comando",
          "ref": "node --test packages/box/test/",
          "detail": "Salida de la corrida",
          "observedAt": "2026-11-27T11:59:00.000Z"
        }
      ],
      "failure": {
        "expected": "0 fallos",
        "observed": "2 tests fallidos",
        "reason": "El gateway devolvió HTTP 503"
      }
    }
  ],
  "limitations": ["Sin connector real en esta corrida"]
}
```

- `status`: `verificado` | `pendiente` | `fallido`.
- `budgets`: subconjunto no vacío y sin repetidos de `60s`, `3m`, `10m`.
- `kind`: `comando` | `archivo` | `url` | `test`.
- Un hecho `verificado` o `fallido` necesita al menos una evidencia; uno `pendiente` puede no tenerla. Un hecho `fallido` **debe** traer `failure`; los demás **no pueden** traerlo.
- `asOf` y `observedAt` son fechas ISO 8601 en UTC (sufijo `Z`). Se canonizan a milisegundos.
- Claves desconocidas, tipos incorrectos, ids repetidos, fechas imposibles y caracteres de control se rechazan con `ProofSiteError('invalid_facts')` y la ruta del campo (`$.facts[1].failure`).
- `limitations` es opcional; `facts` puede estar vacío (el estado entonces es `SIN HECHOS`).

## Uso rápido

```ts
import { readFile } from 'node:fs/promises';
import { startProofSiteServer, parseFactsJson } from '@chicken-dinner/proof-site';

const document = parseFactsJson(await readFile('FACTS.json', 'utf8'));
const server = await startProofSiteServer({ facts: document, port: 8080 });
console.log(server.url); // http://127.0.0.1:8080
```

También puede cargarse directamente desde disco o por HTTP con transporte inyectable:

```ts
import { createFileFactsSource, createHttpFactsSource, loadFacts } from '@chicken-dinner/proof-site';

const local = await loadFacts(createFileFactsSource('FACTS.json'));
const remoto = await loadFacts(createHttpFactsSource({
  url: 'https://mi-sprite.sprites.app/FACTS.json',
  // transport: miTransporte,  // firma HttpTransport; por omisión usa fetch
}));
```

Para generar archivos estáticos (las rutas se replican como `judge/60s/index.html`, `proof/index.html` y `ESTADO.md`):

```ts
import { writeSiteArtifacts } from '@chicken-dinner/proof-site';

await writeSiteArtifacts(local, 'dist');
```

## Rutas

| Ruta | Contenido |
|---|---|
| `/` | Índice con el estado general y enlaces a todo el sitio. |
| `/judge` | Índice de los tres presupuestos con recuentos. |
| `/judge/60s` | Hechos asignados a 60 s, con sus fallos. |
| `/judge/3m` | Hechos asignados a 3 min, con sus fallos. |
| `/judge/10m` | Hechos asignados a 10 min, con sus fallos. |
| `/proof` | Todos los hechos; los fallos primero, con esperado/observado/motivo y limitaciones. |
| `/ESTADO.md` | Markdown con el estado general, los fallos, pendientes, verificados y limitaciones. |

Solo `GET` y `HEAD`. Una ruta desconocida responde 404 con un `ProofSiteError` tipado en el cuerpo JSON; un método distinto responde 405 con `Allow: GET, HEAD`. La barra final se normaliza. Todo el HTML escapa el contenido del FACTS.json.

## Errores

| Código | Significado |
|---|---|
| `invalid_facts` | El FACTS.json no cumple el esquema estricto. |
| `invalid_option` | Una opción de API o del servidor no es válida. |
| `not_found` / `method_not_allowed` | Ruta o método no soportado. |
| `io` / `transport` / `remote` | Archivo ilegible, fallo de red o respuesta HTTP no 2xx. |
| `internal` | Fallo no previsto; se informa, no se oculta. |

## Arquitectura

| Archivo | Rol |
|---|---|
| `src/types.ts` | Modelo del FACTS.json, presupuestos, estados y puertos. |
| `src/errors.ts` | `ProofSiteError` con `code`, `path` y `status`. |
| `src/validate.ts` | Parser estricto de `unknown` sin `any`. |
| `src/facts.ts` | Consultas ordenadas y resumen honesto. |
| `src/render.ts` | HTML y markdown puros, con escapado. |
| `src/site.ts` | `buildSite`: única fuente de verdad de las siete rutas. |
| `src/http.ts` | Transporte inyectable y ciclo de vida `node:http`. |
| `src/source.ts` | Fuentes de memoria, archivo y HTTP. |
| `src/server.ts` | Handler y servidor de referencia. |
| `src/artifacts.ts` | Escritura de archivos estáticos. |
| `src/testing.ts` | Fakes con servidores `node:http` reales y fixture válida. |
| `src/index.ts` | API pública. |

## Pruebas

```sh
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/proof-site/tsconfig.json
node --test packages/proof-site/test/
```

`test/contract.ts` se ejecuta dos veces: contra `startFakeProofSiteServer` (servidor `node:http` real con datos en memoria) y contra `startProofSiteServer`. El resto cubre validación, renderizado, fuentes, artefactos y opciones. No se hacen peticiones a Internet.

## Trabajo pendiente para el bulk

- Publicar el sitio generado como service de Sprite en `:8080` y verificar el acceso desde `*.sprites.app`.
- Añadir una fuente que reconstruya `FACTS.json` desde connectors reales (Box para evidencia, GitHub para tests) con la política de rutas del Sprite.
- Firmar el `ESTADO.md` con sha256 del FACTS.json y del commit para poder auditar qué versión se juzgó.
- Añadir un cronómetro de presupuesto en el navegador que no modifique el contenido determinista (solo la interfaz).
- Generar un índice de búsqueda de hechos por id/etiqueta y un feed de cambios cuando `asOf` avance.
- Añadir un adaptador que publique los artefactos a Box maintaining el guardia anti-sobrescritura.
