// Adapter HTTP de referencia sobre servidores node:http reales (puerto efímero)
// y fetch. Casos negativos explícitos: 403 con motivo, y 400/500 que nunca se
// confunden con un 403. Sin red externa ni secretos en las respuestas.

import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDecisionApi,
  createDecisionHandler,
  createRoutePolicyMiddleware,
  type RoutePolicyDocument,
} from '../src/index.ts';
import {
  createFakeDecisionApi,
  startFakeServer,
  throwingRoutePolicyStore,
} from '../src/testing.ts';

const BOX: RoutePolicyDocument = {
  id: 'carter-box',
  version: 1,
  connector: 'box',
  default: 'deny',
  access: {
    namePrefix: 'carter-',
    spriteLabels: ['box'],
    allowedEndpoints: ['/files/*'],
    blockedEndpoints: ['/files/secret/*'],
  },
  rules: [
    { id: 'leer-archivos', effect: 'allow', when: { method: 'GET', path: '/files/**' }, reason: 'Carpeta de trabajo permitida' },
  ],
};

interface ErrorBody {
  error: string;
  code: string;
  reason?: string;
  message?: string;
}

it('middleware devuelve 403 con motivo y no llama a next', async () => {
  const middleware = createRoutePolicyMiddleware(createFakeDecisionApi([BOX]));
  let reached = false;
  const server = await startFakeServer((req, res) => {
    void middleware(req, res, () => {
      reached = true;
      res.end('proxy-box');
    });
  });
  try {
    const response = await fetch(`${server.url}/files/reporte.pdf`, {
      headers: {
        'x-connector': 'box',
        'x-sprite-name': 'intruso',
        'x-sprite-labels': 'box',
      },
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('x-route-policy-reason'), 'sprite_not_authorized');
    const body = await response.json() as ErrorBody;
    assert.equal(body.error, 'forbidden');
    assert.equal(body.code, 'sprite_not_authorized');
    assert.match(body.reason ?? '', /intruso/);
    assert.equal(reached, false);
  } finally {
    await server.close();
  }
});

it('middleware permite la ruta autorizada y delega en next', async () => {
  const middleware = createRoutePolicyMiddleware(createFakeDecisionApi([BOX]));
  const server = await startFakeServer((req, res) => {
    void middleware(req, res, () => {
      res.end('proxy-box');
    });
  });
  try {
    const response = await fetch(`${server.url}/files/reporte.pdf`, {
      headers: {
        'x-connector': 'box',
        'x-sprite-name': 'carter-agente',
        'x-sprite-labels': 'box',
      },
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'proxy-box');
  } finally {
    await server.close();
  }
});

it('middleware sin next responde la decisión como endpoint', async () => {
  const middleware = createRoutePolicyMiddleware(createFakeDecisionApi([BOX]));
  const server = await startFakeServer((req, res) => {
    void middleware(req, res);
  });
  try {
    const response = await fetch(`${server.url}/files/reporte.pdf`, {
      headers: {
        'x-connector': 'box',
        'x-sprite-name': 'carter-agente',
        'x-sprite-labels': 'box',
      },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { allowed: boolean; reasonCode: string; reason: string };
    assert.equal(body.allowed, true);
    assert.equal(body.reasonCode, 'rule_allow');
    assert.match(body.reason, /Carpeta de trabajo permitida/);
  } finally {
    await server.close();
  }
});

it('endpoint de decisión devuelve 403 para endpoint bloqueado', async () => {
  const handler = createDecisionHandler(createFakeDecisionApi([BOX]));
  const server = await startFakeServer((req, res) => {
    void handler(req, res);
  });
  try {
    const response = await fetch(`${server.url}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        connector: 'box',
        spriteName: 'carter-agente',
        labels: ['box'],
        path: '/files/secret/llave',
      }),
    });
    assert.equal(response.status, 403);
    const body = await response.json() as ErrorBody;
    assert.equal(body.code, 'endpoint_blocked');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  } finally {
    await server.close();
  }
});

it('el cuerpo JSON manda sobre la query string', async () => {
  const handler = createDecisionHandler(createFakeDecisionApi([BOX]));
  const server = await startFakeServer((req, res) => {
    void handler(req, res);
  });
  try {
    const response = await fetch(`${server.url}/decide?connector=desconocido`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        connector: 'box',
        spriteName: 'carter-agente',
        labels: ['box'],
        method: 'GET',
        path: '/files/reporte.pdf',
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { reasonCode: string };
    assert.equal(body.reasonCode, 'rule_allow');
  } finally {
    await server.close();
  }
});

it('petición sin connector es 400, nunca 403', async () => {
  const handler = createDecisionHandler(createFakeDecisionApi([BOX]));
  const server = await startFakeServer((req, res) => {
    void handler(req, res);
  });
  try {
    const response = await fetch(`${server.url}/decide`);
    assert.equal(response.status, 400);
    const body = await response.json() as ErrorBody;
    assert.equal(body.error, 'invalid_request');
  } finally {
    await server.close();
  }
});

it('cuerpo JSON inválido o demasiado grande es 400', async () => {
  const handler = createDecisionHandler(createFakeDecisionApi([BOX]), { maxBodyBytes: 32 });
  const server = await startFakeServer((req, res) => {
    void handler(req, res);
  });
  try {
    const invalid = await fetch(`${server.url}/decide`, { method: 'POST', body: '{no-json' });
    assert.equal(invalid.status, 400);
    assert.equal(((await invalid.json()) as ErrorBody).code, 'invalid_http_request');

    const large = await fetch(`${server.url}/decide`, {
      method: 'POST',
      body: JSON.stringify({ connector: 'box', spriteName: 'carter-agente', path: '/files/x' }),
    });
    assert.equal(large.status, 400);
    assert.equal(((await large.json()) as ErrorBody).code, 'invalid_http_request');
  } finally {
    await server.close();
  }
});

it('fallo del store es 500 opaco: no se convierte en deny ni filtra secretos', async () => {
  const api = createDecisionApi(throwingRoutePolicyStore(new Error('secreto-del-store')));
  const handler = createDecisionHandler(api);
  const middleware = createRoutePolicyMiddleware(api);
  const server = await startFakeServer((req, res) => {
    if (req.url?.startsWith('/decide')) void handler(req, res);
    else void middleware(req, res);
  });
  try {
    const headers = { authorization: 'Bearer token-que-no-debe-aparecer' };
    for (const path of ['/decide', '/files/reporte.pdf']) {
      const response = await fetch(`${server.url}${path}`, {
        headers: { ...headers, 'x-connector': 'box', 'x-sprite-name': 'carter-agente', path: '/files/x' },
      });
      assert.equal(response.status, 500);
      const text = await response.text();
      assert.equal(text.includes('token-que-no-debe-aparecer'), false);
      assert.equal(text.includes('secreto-del-store'), false);
      assert.match(text, /decision_failed/);
    }
  } finally {
    await server.close();
  }
});
