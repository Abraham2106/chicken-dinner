# @chicken-dinner/route-policy

Políticas de enrutamiento **por conector como datos o como código**, una API de decisión que devuelve `allow` o `deny` **con motivo**, y un adapter HTTP de referencia sobre `node:http` cuyo middleware responde **403** a las rutas denegadas. Cero dependencias: solo módulos `node:*` y type stripping nativo de Node ≥ 24.

Modelo inspirado en los connectors de Sprites: una política de acceso con deny-by-default, prefijo del nombre del Sprite, labels, listas de endpoints permitidos/bloqueados y el gateway sin header `Authorization`. Fuente oficial: https://docs.fly.io/sprites/concepts/connectors.md. Semántica del 403: https://www.rfc-editor.org/rfc/rfc9110#name-403-forbidden y https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/403.

## Uso rápido

```ts
import { createServer } from 'node:http';
import { createDecisionApi, createRoutePolicyMiddleware } from '@chicken-dinner/route-policy';
import { createMemoryRoutePolicyStore } from '@chicken-dinner/route-policy/testing';

const api = createDecisionApi(createMemoryRoutePolicyStore());

await api.setPolicy({
  id: 'box-carter',
  version: 1,
  connector: 'box',
  default: 'deny',
  access: {
    spriteLabels: ['box'],
    namePrefix: 'carter-',
    allowedEndpoints: ['/files/*'],
    blockedEndpoints: ['/files/secret/*'],
  },
  rules: [
    { id: 'leer', effect: 'allow', when: { method: ['GET'], path: '/files/**' }, reason: 'Carpeta de trabajo' },
  ],
});

const decision = await api.decide({
  connector: 'box',
  spriteName: 'carter-agente',
  labels: ['box'],
  method: 'GET',
  path: '/files/reporte.pdf',
});
// { outcome: 'allow', ruleId: 'leer', reasonCode: 'rule_allow', reason: 'Carpeta de trabajo', ... }

const middleware = createRoutePolicyMiddleware(api);
const server = createServer((req, res) => {
  void middleware(req, res, () => {
    res.end('proxy al connector');
  });
});
server.listen(8080, '0.0.0.0');
```

Para un endpoint de decisión JSON, usa `createDecisionHandler(api)`. Acepta `POST` con cuerpo JSON (body > query string > cabeceras) y responde:

- `200` con la decisión cuando la ruta está permitida;
- `403` con `{ error, code, reason, policyId, ruleId }` y cabecera `X-Route-Policy-Reason` cuando la política deniega;
- `400` si la petición es inválida;
- `500` opaco si falla la API o el store. **Un error nunca se disfraza de "no" (403)**.

Las cabeceras leídas son `x-connector`, `x-connection-id`, `x-sprite-name` y `x-sprite-labels` (separadas por comas), además de los parámetros de query `connector`, `connectionId`, `spriteName`, `labels`, `method` y `path`. Nunca se lee ni se escribe `Authorization`: el token vive cifrado en la organización y lo adjunta el gateway de Sprites.

## Semántica de la decisión

1. **Acceso al connector**: `allowAll` lo override todo; si no, exigen `namePrefix` **y** todas las `spriteLabels`. Después se comprueban los `blockedEndpoints` (ganan siempre) y, si hay `allowedEndpoints`, la ruta debe coincidir con alguno. Patrones: exactos (`/repos/acme/issues`) o prefijo con `*` al final (`/repos/*`, `/*`).
2. **Reglas**: `deny` gana siempre; dentro del mismo efecto manda mayor `priority` y, en empate, el orden de declaración. Una regla puede ser dato (`when`) o código (`predicate`), o ambos (AND).
3. **Sin coincidencias**: se aplica `default`, que es `deny` si no se indica lo contrario. Un conector sin política también se deniega (`no_policy`).

Códigos de motivo: `no_policy`, `default_deny`, `explicit_deny`, `sprite_not_authorized`, `endpoint_blocked`, `endpoint_not_allowed`, `rule_allow`, `default_allow`. El `reason` es texto para auditoría: no debe incluir credenciales.

## Estructura

```
src/
  types.ts     contrato: RouteRequest, Decision, reglas, puerto RoutePolicyStore y RouteDecisionApi
  errors.ts    RoutePolicyError con código estable; cause conservado
  validate.ts  validadores estrictos de documentos JSON
  match.ts     compiladores de endpoints (prefijo con *) y globs (*, **, ?)
  engine.ts    parseRequest, compilePolicy, evaluate y decide: motor puro, sin I/O
  api.ts       fachada sobre el store; los errores de API se tipan como decision_failed
  http.ts      middleware y handler node:http; 403 solo para decisiones, 400/500 para errores
  testing.ts   store en memoria, fake con políticas precargadas, store que falla y servidor efímero
  index.ts     API pública
test/
  contract.ts  suite de contrato compartida (incluye los casos 403)
  *.test.ts    motor, API, HTTP con servidor real y fakes
```

## Gates

```bat
node C:/Users/solan/Documents/Personal/Startup/agente-accion-de-gracias/toolchain/node_modules/typescript/bin/tsc -p packages/route-policy/tsconfig.json
node --test packages/route-policy/test/
```

El segundo comando funciona porque `test/package.json` declara `main: index.ts` y `test/index.ts` importa los `*.test.ts`: en Node 24 el runner interpreta una ruta de directorio como módulo de entrada (ver https://nodejs.org/api/test.html#running-tests-from-the-command-line). `npm test` usa el glob `packages/route-policy/test/**/*.test.ts` y ejecuta exactamente los mismos tests, sin el fichero de entrada.

## Trabajo pendiente para el bulk

1. **Store durable con `node:sqlite`**: tabla de políticas por conector con versión y `updatedAt`, carga caliente desde el disco, transacciones y migración desde el store en memoria. Mismo contrato `RoutePolicyStore`, sin tocar el puerto.
2. **Adapter del gateway real**: leer las políticas de connectors de Sprites (`GET /v1/oauth/connections`, `PUT /v1/oauth/connections/:id`) y traducir `access_policy` a `AccessPolicyDocument`. Documentación oficial: https://docs.fly.io/sprites/concepts/connectors.md y https://docs.fly.io/sprites/api/connectors/list-connectors.md. Requiere token de organización fuera del Sprite: no se guarda en este paquete.
3. **Auditoría de decisiones**: registro append-only con hash encadenado (policyId, ruleId, reasonCode, connector, sprite, path, timestamp), reutilizable con `AuditSink` de `@chicken-dinner/policy` sin añadir dependencia (interfaz estructural local).
4. **Condiciones avanzadas**: reglas por franja horaria, riesgo/costo estimado y familiaridad de modelo, con reloj inyectable; hoy solo hay `when` sobre connector, connectionId, method, path, labels, atributos y `predicate` arbitrario.
5. **Hot reload y validación previa**: recargar políticas sin reiniciar el proceso y un CLI `validate` que detecte reglas inalcanzables (deny que tapa allows, listas contradictorias) antes de desplegar.
6. **Métricas y dashboards**: contadores de decisiones por motivo, tasa de 403 y latencia de decisión, exportables como JSON; hoy no hay telemetría.
7. **Pruebas negativas de integración**: servidor gateway falso que devuelva 403 con los dos mensajes documentados ("connection denies all sprites by default" y "endpoint not allowed") y comprobación de que el middleware no reintenta ni filtra el token.
