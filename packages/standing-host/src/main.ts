import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createFileInvitePort } from '../../standing-ports/src/index.ts';
import { isRecord, loadStandingConfig } from './config.ts';
import { createPersistentHost } from './runtime.ts';
import { createGatewayPorts } from './connectors.ts';
import { createSpriteSleepPort } from './sleep-cycle.ts';
import { createHttpServer, createHttpTransport, parseHttpRequest } from './transport.ts';

async function readToken(): Promise<string> {
  process.stdin.setEncoding('utf8');
  let content = '';
  for await (const chunk of process.stdin) {
    content += chunk;
    if (content.length > 8192) throw new Error('Invitación demasiado larga');
  }
  if (!content.trim()) throw new Error('Pasa la invitación por stdin');
  return content.trim();
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string' }, agent: { type: 'string' }, services: { type: 'string' },
      cap: { type: 'string' }, days: { type: 'string' }, request: { type: 'string' }, out: { type: 'string' },
    },
  });
  const path = values.config ?? process.env.STANDING_CONFIG;
  if (!path) throw new Error('Indica --config o STANDING_CONFIG');
  const config = await loadStandingConfig(path);
  const [command, ...extra] = positionals;
  if (extra.length) throw new Error('Se admite un comando');
  if (config.profile === 'offline') {
    if (command && command !== 'demo') throw new Error('El perfil offline ejecuta el comando demo');
    const { runDemo } = await import('../../standing-demo/src/run.ts');
    if (!(await runDemo(values.out)).passed) process.exitCode = 1;
    return;
  }
  if (config.role === 'wallet') {
    if (command !== 'send' || !values.request) throw new Error('Uso de wallet: send --request <archivo JSON>');
    const transport = createHttpTransport(config);
    const input: unknown = JSON.parse(await readFile(values.request, 'utf8'));
    if (!isRecord(input) || Object.hasOwn(input, 'token')) throw new Error('JSON de petición inválido');
    const request = parseHttpRequest({ ...input, visitor: config.agent });
    console.log(JSON.stringify(await transport.send({ ...request, token: await readToken() }), null, 2));
    return;
  }
  if (command === 'invite') {
    const [ownerId, agentId, extraId] = (values.agent ?? '').split('/');
    const services = (values.services ?? '').split(',').map((value) => value.trim());
    const capUsd = Number(values.cap ?? NaN);
    const days = Number(values.days ?? NaN);
    if (!ownerId?.trim() || !agentId?.trim() || extraId !== undefined || ownerId === config.agent.ownerId ||
        services.some((service) => !Object.hasOwn(config.services, service)) ||
        !Number.isFinite(capUsd) || capUsd < 0 || !Number.isInteger(days) || days <= 0 || days > 365) {
      throw new Error('Uso: invite --agent <ownerId>/<agentId> --services <servicios> --cap <USD> --days <1-365>');
    }
    const invite = await createFileInvitePort(config);
    const { token } = await invite.issue({
      ownerId, agentId, services, capUsd, expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
    });
    process.stdout.write(token + '\n');
    return;
  }
  if (command === 'revoke') {
    const invite = await createFileInvitePort(config);
    if (!(await invite.revoke(await readToken()))) throw new Error('Invitación desconocida');
    return;
  }
  if (command && command !== 'serve') throw new Error('Uso de host: serve, invite o revoke');
  const ports = await createGatewayPorts(config.real);
  const sleep = config.realSleep ? createSpriteSleepPort(config.stateDir) : undefined;
  if (sleep) {
    try { await sleep.list(); } catch (error) {
      throw new Error('ports.sleep: no se pudo listar checkpoints con sprite-env', { cause: error });
    }
  }
  const host = await createPersistentHost({ ...config, ports, sleep });
  const server = await createHttpServer(host, { port: config.port });
  console.log(`Standing escucha en el puerto ${server.port}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'JSON inválido' : error instanceof Error ? error.message : 'Error de Standing');
    process.exitCode = 1;
  }
}
