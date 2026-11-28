// Tests del adaptador Gemini Decisions API. Sin red: transporte inyectado.
// Ejemplos de request/response tomados de https://aistudio.google.com/docs/decisions-api
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGeminiDecisionsClient } from '../src/adapters/gemini.ts';
import { JevError } from '../src/errors.ts';
import { validateRequestSize } from '../src/limits.ts';
import type { HttpRequest, HttpResponse } from '../src/transport.ts';
import type { JevDiagnostic, SystemOneRequest } from '../src/types.ts';

interface Captura {
  readonly transport: (request: HttpRequest) => Promise<HttpResponse>;
  readonly peticion: () => HttpRequest | undefined;
  readonly llamadas: () => number;
}

function capturar(respuesta: HttpResponse): Captura {
  let ultima: HttpRequest | undefined;
  let total = 0;
  return {
    transport: async (request: HttpRequest): Promise<HttpResponse> => {
      ultima = request;
      total += 1;
      return respuesta;
    },
    peticion: () => ultima,
    llamadas: () => total,
  };
}

function respuestaOk(body: string, status = 200): HttpResponse {
  return { status, headers: { 'content-type': 'application/json' }, body };
}

// Construye una respuesta válida acorde a las preguntas de la solicitud para
// que el parser estricto no estorbe en los tests de request.
function cuerpoValido(solicitud: SystemOneRequest): string {
  const answers: Record<string, unknown> = {};
  for (const [nombre, pregunta] of Object.entries(solicitud.questions)) {
    if (pregunta.type === 'noul') {
      answers[nombre] = { type: 'noul', noul: 0.99, confidence: 0.99 };
    } else if (pregunta.type === 'choice') {
      const claves = Object.keys(pregunta.criteria);
      const probabilities: Record<string, number> = {};
      for (const clave of claves) probabilities[clave] = clave === claves[0] ? 0.9 : 0.1;
      answers[nombre] = { type: 'choice', choice: claves[0] ?? '', probabilities, confidence: 0.9 };
    } else {
      const tope = pregunta.criteria.length - 1;
      const probabilities: Record<string, number> = {};
      const legend: Record<string, unknown> = {};
      for (let i = 0; i <= tope; i += 1) {
        probabilities[String(i)] = i === tope ? 1 : 0;
        legend[String(i)] = pregunta.criteria[i];
      }
      answers[nombre] = { type: 'score', score: tope, legend, probabilities, confidence: 1 };
    }
  }
  return JSON.stringify({ answers, usage: { total_input_tokens: 42, total_output_tokens: 0 } });
}

const solicitudDocumentada: SystemOneRequest = {
  model: 'gemini-decision-1',
  state: 'I was charged twice for my order.',
  questions: {
    is_defect: { type: 'noul', instructions: 'Does `message` describe a hardware defect?' },
    next_action: {
      type: 'choice',
      instructions: 'What is the right resolution given `tier` and `order`?',
      criteria: {
        instant_refund: 'Refund without return. Low value or clear fault.',
        replacement_shipment: 'Ship a replacement. Customer returns the original.',
        troubleshooting_flow: 'The issue may be fixable by the customer.',
        human_escalation: '',
      },
    },
    churn_risk: {
      type: 'score',
      instructions: 'How likely is the customer to churn if the issue is not resolved now?',
      criteria: ['No churn signal', 'Mild frustration', 'Mentions alternatives', 'Threatens to cancel'],
    },
  },
};

const cuerpoDocumentado = JSON.stringify({
  answers: {
    is_defect: { type: 'noul', noul: 0.94, confidence: 0.94 },
    next_action: {
      type: 'choice',
      choice: 'human_escalation',
      probabilities: {
        human_escalation: 0.76,
        replacement_shipment: 0.18,
        troubleshooting_flow: 0.04,
        instant_refund: 0.02,
      },
      confidence: 0.76,
    },
    churn_risk: {
      type: 'score',
      score: 2.99,
      legend: {
        '0': 'No churn signal',
        '1': 'Mild frustration',
        '2': 'Mentions alternatives',
        '3': 'Threatens to cancel',
      },
      probabilities: { '0': 0.0, '1': 0.0, '2': 0.01, '3': 0.99 },
      confidence: 0.99,
    },
  },
  usage: {
    total_input_tokens: 324,
    input_tokens_by_modality: [{ modality: 'text', tokens: 324 }],
    total_output_tokens: 0,
    total_tokens: 324,
  },
});

test('directo: POST a /v1beta/decisions con x-goog-api-key y sin Authorization', async () => {
  const captura = capturar(respuestaOk(cuerpoDocumentado));
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'token', token: 'token-de-prueba' },
    transport: captura.transport,
  });
  await cliente.systemOne(solicitudDocumentada);

  const peticion = captura.peticion();
  assert.ok(peticion !== undefined);
  assert.equal(peticion.method, 'POST');
  assert.equal(peticion.url.toString(), 'https://generativelanguage.googleapis.com/v1beta/decisions');
  assert.equal(peticion.headers['content-type'], 'application/json');
  assert.equal(peticion.headers['x-goog-api-key'], 'token-de-prueba');
  assert.equal(peticion.headers['authorization'], undefined);
});

test('gateway: ruta del connector y solo content-type, sin credenciales', async () => {
  const captura = capturar(respuestaOk(cuerpoDocumentado));
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'gateway', connectionId: 'conn_gemini_1' },
    transport: captura.transport,
  });
  await cliente.systemOne(solicitudDocumentada);

  const peticion = captura.peticion();
  assert.ok(peticion !== undefined);
  assert.equal(peticion.url.toString(), 'https://api.sprites.dev/v1/gateway/gemini/conn_gemini_1/v1beta/decisions');
  assert.equal(peticion.headers['x-goog-api-key'], undefined);
  assert.equal(peticion.headers['authorization'], undefined);
  assert.deepEqual(peticion.headers, { 'content-type': 'application/json' });
});

test('cuerpo: state string se envía tal cual como input', async () => {
  const captura = capturar(respuestaOk(cuerpoValido(solicitudDocumentada)));
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'token', token: 'token-de-prueba' },
    transport: captura.transport,
  });
  await cliente.systemOne(solicitudDocumentada);

  const peticion = captura.peticion();
  assert.ok(peticion !== undefined && peticion.body !== undefined);
  const cuerpo = JSON.parse(peticion.body) as { model: string; input: unknown };
  assert.equal(cuerpo.model, 'gemini-decision-1');
  assert.equal(cuerpo.input, 'I was charged twice for my order.');
});

test('cuerpo: state objeto se serializa como bloque de texto y criteria se adapta', async () => {
  const solicitud: SystemOneRequest = {
    model: 'gemini-decision-1',
    state: { order: { id: '8821', item: 'headphones' }, tier: 'Gold' },
    questions: {
      es_defecto: { type: 'noul', instructions: '¿Es un defecto?', criteria: { true: 'Producto roto', false: 'Preferencia' } },
      solo_verdadero: { type: 'noul', instructions: '¿Está roto?', criteria: { true: 'Producto roto' } },
      sin_criterios: { type: 'noul', instructions: '¿Está roto?' },
      departamento: { type: 'choice', instructions: '¿Qué departamento?', criteria: { billing: 'Pagos', technical: 'Producto' } },
      severidad: { type: 'score', instructions: '¿Gravedad?', criteria: ['Cosmético', 'Bloqueado'] },
    },
  };
  const captura = capturar(respuestaOk(cuerpoValido(solicitud)));
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'token', token: 'token-de-prueba' },
    transport: captura.transport,
  });
  await cliente.systemOne(solicitud);

  const peticion = captura.peticion();
  assert.ok(peticion !== undefined && peticion.body !== undefined);
  const cuerpo = JSON.parse(peticion.body) as {
    input: unknown;
    questions: Record<string, Record<string, unknown>>;
  };
  assert.deepEqual(cuerpo.input, [{ type: 'text', text: JSON.stringify(solicitud.state) }]);

  const esDefecto = cuerpo.questions['es_defecto'];
  assert.ok(esDefecto !== undefined);
  assert.equal(esDefecto['type'], 'noul');
  assert.equal(esDefecto['instructions'], '¿Es un defecto?');
  assert.deepEqual(esDefecto['criteria'], { true_description: 'Producto roto', false_description: 'Preferencia' });

  const soloVerdadero = cuerpo.questions['solo_verdadero'];
  assert.ok(soloVerdadero !== undefined);
  assert.deepEqual(soloVerdadero['criteria'], { true_description: 'Producto roto' });

  const sinCriterios = cuerpo.questions['sin_criterios'];
  assert.ok(sinCriterios !== undefined);
  assert.equal('criteria' in sinCriterios, false);

  const departamento = cuerpo.questions['departamento'];
  assert.ok(departamento !== undefined);
  assert.deepEqual(departamento['criteria'], { billing: 'Pagos', technical: 'Producto' });

  const severidad = cuerpo.questions['severidad'];
  assert.ok(severidad !== undefined);
  assert.deepEqual(severidad['criteria'], ['Cosmético', 'Bloqueado']);
});

test('respuesta documentada: noul/choice/score con confidence y diagnóstico de request', async () => {
  const diagnosticos: JevDiagnostic[] = [];
  const captura = capturar(respuestaOk(cuerpoDocumentado));
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'token', token: 'token-de-prueba' },
    transport: captura.transport,
    onDiagnostic: (evento) => { diagnosticos.push(evento); },
  });
  const respuesta = await cliente.systemOne(solicitudDocumentada);

  assert.equal(respuesta.model, 'gemini-decision-1');
  assert.equal(respuesta.endpoint.provider, 'gemini');
  assert.equal(respuesta.invalid.length, 0);
  assert.deepEqual(respuesta.usage, { inputTokens: 324, outputTokens: 0 });

  const defecto = respuesta.answers['is_defect'];
  assert.ok(defecto !== undefined);
  assert.equal(defecto.kind, 'noul');
  if (defecto.kind === 'noul') {
    assert.equal(defecto.pYes, 0.94);
    assert.equal(defecto.confidence, 0.94);
  }

  const accion = respuesta.answers['next_action'];
  assert.ok(accion !== undefined);
  assert.equal(accion.kind, 'choice');
  if (accion.kind === 'choice') {
    assert.equal(accion.choice, 'human_escalation');
    assert.deepEqual(accion.probabilities, {
      human_escalation: 0.76,
      replacement_shipment: 0.18,
      troubleshooting_flow: 0.04,
      instant_refund: 0.02,
    });
    assert.equal(accion.confidence, 0.76);
  }

  const riesgo = respuesta.answers['churn_risk'];
  assert.ok(riesgo !== undefined);
  assert.equal(riesgo.kind, 'score');
  if (riesgo.kind === 'score') {
    assert.equal(riesgo.score, 2.99);
    assert.equal(riesgo.confidence, 0.99);
    assert.deepEqual(riesgo.probabilities, { '0': 0, '1': 0, '2': 0.01, '3': 0.99 });
    assert.deepEqual(riesgo.legend, {
      '0': 'No churn signal',
      '1': 'Mild frustration',
      '2': 'Mentions alternatives',
      '3': 'Threatens to cancel',
    });
  }

  assert.deepEqual(diagnosticos, [{
    kind: 'request',
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    path: 'https://generativelanguage.googleapis.com/v1beta/decisions',
    model: 'gemini-decision-1',
    requestTokens: validateRequestSize(solicitudDocumentada).requestTokens,
  }]);
});

test('probabilidades infinitas y fuera de rango: unknown registrado, nunca 0 ni null', async () => {
  const diagnosticos: JevDiagnostic[] = [];
  const cuerpo = '{"answers":{' +
    '"infinito":{"type":"noul","noul":1e400,"confidence":0.9},' +
    '"fuera":{"type":"noul","noul":1.5,"confidence":0.9},' +
    '"confianza":{"type":"noul","noul":0.8,"confidence":-0.2}' +
    '},"usage":{"total_input_tokens":7,"total_output_tokens":0}}';
  const captura = capturar(respuestaOk(cuerpo));
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'token', token: 'token-de-prueba' },
    transport: captura.transport,
    onDiagnostic: (evento) => { diagnosticos.push(evento); },
  });
  const solicitud: SystemOneRequest = {
    model: 'gemini-decision-1',
    state: 'Estado de prueba',
    questions: {
      infinito: { type: 'noul', instructions: '¿Infinito?' },
      fuera: { type: 'noul', instructions: '¿Fuera de rango?' },
      confianza: { type: 'noul', instructions: '¿Confianza inválida?' },
    },
  };
  const respuesta = await cliente.systemOne(solicitud);

  for (const nombre of ['infinito', 'fuera', 'confianza']) {
    const answer = respuesta.answers[nombre];
    assert.ok(answer !== undefined);
    assert.equal(answer.kind, 'unknown');
    if (answer.kind === 'unknown') {
      assert.equal('pYes' in answer, false);
      assert.equal('confidence' in answer, false);
      assert.equal('choice' in answer, false);
      assert.equal('score' in answer, false);
    }
  }
  assert.deepEqual(respuesta.invalid.map((entry) => entry.reason), [
    'non_finite_probability',
    'probability_out_of_range',
    'invalid_confidence',
  ]);
  const invalidados = diagnosticos.filter((evento) => evento.kind === 'invalid_answer');
  assert.deepEqual(
    invalidados.map((evento) => (evento.kind === 'invalid_answer' ? evento.answer.question : '')),
    ['infinito', 'fuera', 'confianza'],
  );
  assert.equal(invalidados.length, respuesta.invalid.length);
});

test('probabilidad NaN: unknown registrado en invalid y en onDiagnostic', async () => {
  // JSON no puede representar NaN: se interviene JSON.parse solo para el cuerpo
  // centinela y se restaura en finally, sin tocar la red ni el parser estricto.
  const centinela = '{"__nan__":true}';
  const parseOriginal = JSON.parse;
  (JSON as unknown as { parse: (texto: string) => unknown }).parse = (texto: string): unknown => {
    if (texto === centinela) {
      return {
        answers: { nan: { type: 'noul', noul: Number.NaN, confidence: 0.8 } },
        usage: { total_input_tokens: 3, total_output_tokens: 0 },
      };
    }
    return parseOriginal(texto);
  };
  try {
    const diagnosticos: JevDiagnostic[] = [];
    const captura = capturar(respuestaOk(centinela));
    const cliente = createGeminiDecisionsClient({
      auth: { kind: 'token', token: 'token-de-prueba' },
      transport: captura.transport,
      onDiagnostic: (evento) => { diagnosticos.push(evento); },
    });
    const respuesta = await cliente.systemOne({
      model: 'gemini-decision-1',
      state: 'Estado de prueba',
      questions: { nan: { type: 'noul', instructions: '¿NaN?' } },
    });

    const answer = respuesta.answers['nan'];
    assert.ok(answer !== undefined);
    assert.equal(answer.kind, 'unknown');
    assert.equal(respuesta.invalid[0]?.reason, 'non_finite_probability');
    assert.deepEqual(respuesta.invalid, [
      { question: 'nan', reason: 'non_finite_probability', detail: 'noul inválido', observedType: 'noul' },
    ]);
    assert.equal(diagnosticos.filter((evento) => evento.kind === 'invalid_answer').length, 1);
  } finally {
    JSON.parse = parseOriginal;
  }
});

test('HTTP 400: JevError http con status y sin filtrar la credencial', async () => {
  const token = 'token-de-prueba';
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'token', token },
    transport: async () => respuestaOk('{"error":{"code":"safety","message":"bloqueado"}}', 400),
  });
  await assert.rejects(() => cliente.systemOne(solicitudDocumentada), (error: unknown) => {
    assert.ok(error instanceof JevError);
    assert.equal(error.code, 'http');
    assert.equal(error.status, 400);
    assert.equal(error.message.includes(token), false);
    return true;
  });
});

test('límite de 262k excedido: JevError limit_exceeded sin llamar al transport', async () => {
  const captura = capturar(respuestaOk(cuerpoDocumentado));
  const cliente = createGeminiDecisionsClient({
    auth: { kind: 'token', token: 'token-de-prueba' },
    transport: captura.transport,
    estimateTokens: () => 300_000,
  });
  await assert.rejects(() => cliente.systemOne(solicitudDocumentada), (error: unknown) => {
    assert.ok(error instanceof JevError);
    assert.equal(error.code, 'limit_exceeded');
    return true;
  });
  assert.equal(captura.llamadas(), 0);
});

test('usage sin total_input_tokens numérico: JevError invalid_response, sin coerciones', async () => {
  for (const usage of [
    { total_output_tokens: 0 },
    { total_input_tokens: '100', total_output_tokens: 0 },
    { total_input_tokens: 10 },
  ]) {
    const captura = capturar(respuestaOk(JSON.stringify({
      answers: { is_damaged: { type: 'noul', noul: 0.99, confidence: 0.99 } },
      usage,
    })));
    const cliente = createGeminiDecisionsClient({
      auth: { kind: 'token', token: 'token-de-prueba' },
      transport: captura.transport,
    });
    await assert.rejects(() => cliente.systemOne({
      model: 'gemini-decision-1',
      state: 'The blue mug arrived cracked.',
      questions: { is_damaged: { type: 'noul', instructions: '¿Llegó rota?' } },
    }), (error: unknown) => {
      assert.ok(error instanceof JevError);
      assert.equal(error.code, 'invalid_response');
      return true;
    });
  }
});

test('respuesta malformada: error de API nunca se degrada a unknown', async () => {
  for (const answers of [
    {},
    { is_damaged: { type: 'choice', choice: 'si', probabilities: { si: 1 }, confidence: 1 } },
  ]) {
    const captura = capturar(respuestaOk(JSON.stringify({
      answers,
      usage: { total_input_tokens: 10, total_output_tokens: 0 },
    })));
    const cliente = createGeminiDecisionsClient({
      auth: { kind: 'token', token: 'token-de-prueba' },
      transport: captura.transport,
    });
    await assert.rejects(() => cliente.systemOne({
      model: 'gemini-decision-1',
      state: 'The blue mug arrived cracked.',
      questions: { is_damaged: { type: 'noul', instructions: '¿Llegó rota?' } },
    }), (error: unknown) => {
      assert.ok(error instanceof JevError);
      assert.equal(error.code, 'invalid_response');
      return true;
    });
  }
});

test('listModels: JevError unsupported en directo y en gateway', async () => {
  for (const auth of [
    { kind: 'token' as const, token: 'token-de-prueba' },
    { kind: 'gateway' as const, connectionId: 'conn_gemini_1' },
  ]) {
    const captura = capturar(respuestaOk(cuerpoDocumentado));
    const cliente = createGeminiDecisionsClient({ auth, transport: captura.transport });
    await assert.rejects(() => cliente.listModels(), (error: unknown) => {
      assert.ok(error instanceof JevError);
      assert.equal(error.code, 'unsupported');
      return true;
    });
    assert.equal(captura.llamadas(), 0);
  }
});
