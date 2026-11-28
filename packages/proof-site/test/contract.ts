// Contrato HTTP reutilizable: se ejecuta contra el servidor falso de
// node:http y contra el servidor de referencia. Ninguna prueba sale de la
// máquina; todas usan fetch real sobre 127.0.0.1.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml } from '../src/render.ts';
import { FIXTURE_AS_OF, FIXTURE_FAILURE, FIXTURE_INJECTION_FAILURE } from '../src/testing.ts';

export interface SiteUnderTest {
  readonly url: string;
  close(): Promise<void>;
}

export type SiteFactory = () => Promise<SiteUnderTest>;

const ROUTES = [
  '/',
  '/judge',
  '/judge/60s',
  '/judge/3m',
  '/judge/10m',
  '/proof',
  '/ESTADO.md',
] as const;

const BUDGETS = [
  { path: '/judge/60s', title: 'Juez · 60 s' },
  { path: '/judge/3m', title: 'Juez · 3 min' },
  { path: '/judge/10m', title: 'Juez · 10 min' },
] as const;

async function get(site: SiteUnderTest, path: string, init?: RequestInit): Promise<{ response: Response; text: string }> {
  const response = await fetch(`${site.url}${path}`, init);
  return { response, text: await response.text() };
}

export function runProofSiteContract(label: string, makeSite: SiteFactory): void {
  test(`${label}: las siete rutas responden con el tipo correcto`, async () => {
    const site = await makeSite();
    try {
      for (const path of ROUTES) {
        const { response, text } = await get(site, path);
        assert.equal(response.status, 200, `${path} respondió ${response.status}`);
        assert.ok(text.length > 0, `${path} devolvió una respuesta vacía`);
        if (path === '/ESTADO.md') assert.match(response.headers.get('content-type') ?? '', /^text\/markdown/);
        else assert.match(response.headers.get('content-type') ?? '', /^text\/html/);
      }
    } finally {
      await site.close();
    }
  });

  test(`${label}: / enlaza las tres vistas del juez, /proof y ESTADO.md`, async () => {
    const site = await makeSite();
    try {
      const { text } = await get(site, '/');
      for (const path of ['/judge/60s', '/judge/3m', '/judge/10m', '/proof', '/ESTADO.md']) {
        assert.ok(text.includes(`href="${path}"`), `falta el enlace a ${path}`);
      }
      assert.ok(text.includes('FALLIDO'));
    } finally {
      await site.close();
    }
  });

  test(`${label}: los tres presupuestos del juez existen y muestran fallos reales`, async () => {
    const site = await makeSite();
    try {
      for (const budget of BUDGETS) {
        const { text } = await get(site, budget.path);
        assert.ok(text.includes(`<h1>${budget.title}</h1>`), `${budget.path} no tiene su título`);
        assert.ok(text.includes('h-02'), `${budget.path} oculta el hecho fallido`);
        assert.ok(text.includes(FIXTURE_FAILURE.observed), `${budget.path} oculta lo observado`);
        assert.ok(text.includes(FIXTURE_FAILURE.reason), `${budget.path} oculta el motivo`);
      }
      const short = (await get(site, '/judge/60s')).text;
      assert.ok(short.includes('h-06'));
      assert.ok(!short.includes('id="fact-h-04"'), 'el presupuesto de 60 s no debe incluir hechos de 10 min');
      const medium = (await get(site, '/judge/3m')).text;
      assert.ok(medium.includes('id="fact-h-03"'), 'el presupuesto de 3 min debe incluir el pendiente');
      const long = (await get(site, '/judge/10m')).text;
      assert.ok(long.includes(escapeHtml(FIXTURE_INJECTION_FAILURE.observed)));
      assert.ok(!long.includes(FIXTURE_INJECTION_FAILURE.observed));
    } finally {
      await site.close();
    }
  });

  test(`${label}: /proof muestra todos los hechos y no maquilla los fallos`, async () => {
    const site = await makeSite();
    try {
      const { text } = await get(site, '/proof');
      for (const id of ['h-01', 'h-02', 'h-03', 'h-04', 'h-05', 'h-06']) {
        assert.ok(text.includes(`id="fact-${id}"`), `/proof oculta ${id}`);
      }
      assert.ok(text.includes(FIXTURE_FAILURE.expected));
      assert.ok(text.includes(FIXTURE_FAILURE.observed));
      assert.ok(text.includes(FIXTURE_FAILURE.reason));
      assert.ok(text.includes(escapeHtml(FIXTURE_INJECTION_FAILURE.observed)));
      assert.ok(!text.includes(FIXTURE_INJECTION_FAILURE.observed), 'la salida sin escapar es una vulnerabilidad');
      assert.ok(text.includes('Pendiente'));
      assert.ok(text.includes('Sin connector real'));
    } finally {
      await site.close();
    }
  });

  test(`${label}: ESTADO.md declara el estado honesto y la fecha del FACTS.json`, async () => {
    const site = await makeSite();
    try {
      const { response, text } = await get(site, '/ESTADO.md');
      assert.equal(response.status, 200);
      assert.ok(text.startsWith('# ESTADO — '));
      assert.ok(text.includes('- Estado general: **FALLIDO**'));
      assert.ok(!text.includes('- Estado general: **VERIFICADO**'));
      assert.ok(text.includes(`FACTS.json con fecha ${FIXTURE_AS_OF}`));
      assert.ok(text.includes('2 fallidos'));
      assert.ok(text.includes(FIXTURE_FAILURE.expected));
      assert.ok(text.includes(FIXTURE_INJECTION_FAILURE.reason));
      assert.ok(text.includes('Sin connector real'));
    } finally {
      await site.close();
    }
  });

  test(`${label}: las rutas son deterministas entre peticiones`, async () => {
    const site = await makeSite();
    try {
      for (const path of ROUTES) {
        const first = (await get(site, path)).text;
        const second = (await get(site, path)).text;
        assert.equal(second, first, `${path} cambió entre peticiones`);
      }
    } finally {
      await site.close();
    }
  });

  test(`${label}: una ruta desconocida devuelve error tipado, nunca vacío`, async () => {
    const site = await makeSite();
    try {
      const { response, text } = await get(site, '/ruta-que-no-existe');
      assert.equal(response.status, 404);
      const body: unknown = JSON.parse(text) as unknown;
      assert.ok(body !== null && typeof body === 'object' && !Array.isArray(body));
      const record = body as Record<string, unknown>;
      assert.equal(record['error'], 'not_found');
      assert.equal(record['code'], 'not_found');
      assert.equal(record['path'], '/ruta-que-no-existe');
      assert.ok(typeof record['message'] === 'string' && record['message'].length > 0);
    } finally {
      await site.close();
    }
  });

  test(`${label}: un método no soportado devuelve 405 con Allow`, async () => {
    const site = await makeSite();
    try {
      const { response, text } = await get(site, '/proof', { method: 'POST' });
      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'GET, HEAD');
      const record = JSON.parse(text) as Record<string, unknown>;
      assert.equal(record['code'], 'method_not_allowed');
    } finally {
      await site.close();
    }
  });

  test(`${label}: HEAD conserva cabeceras y no envía cuerpo`, async () => {
    const site = await makeSite();
    try {
      const head = await fetch(`${site.url}/proof`, { method: 'HEAD' });
      const full = await fetch(`${site.url}/proof`);
      assert.equal(head.status, 200);
      assert.equal(await head.text(), '');
      assert.equal(head.headers.get('content-type'), full.headers.get('content-type'));
      assert.equal(head.headers.get('content-length'), full.headers.get('content-length'));
    } finally {
      await site.close();
    }
  });

  test(`${label}: la barra final no cambia la página`, async () => {
    const site = await makeSite();
    try {
      const plain = (await get(site, '/proof')).text;
      const trailing = (await get(site, '/proof/')).text;
      assert.equal(trailing, plain);
    } finally {
      await site.close();
    }
  });
}
