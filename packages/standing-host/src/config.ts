import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { AgentRef } from '../../standing-core/src/index.ts';
import type { ServiceCatalog } from '../../standing-ports/src/index.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isAgent(value: unknown): value is AgentRef {
  return isRecord(value) && nonempty(value.ownerId) && nonempty(value.agentId);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export type RealConnectors = {
  continuity?: { provider: 'pinecone'; connectionId: string; indexName: string };
  judge?: { provider: string; connectionId: string; model: string };
  journal?: { provider: 'box'; connectionId: string; folderId: string };
  worker?: { provider: 'apify'; connectionId: string; actors: Record<string, string>; startUrl: string };
  reasoner?: { provider: 'ollama'; connectionId: string; model: string };
};

type StandingConfig =
  | { profile: 'offline' }
  | { profile: 'live'; role: 'wallet'; agent: AgentRef; hostUrl: string }
  | { profile: 'live'; role: 'host'; agent: AgentRef; port: number; stateDir: string; services: ServiceCatalog; real: RealConnectors; realSleep: boolean };

function rejectTokenAuth(value: unknown): void {
  if (Array.isArray(value)) value.forEach(rejectTokenAuth);
  if (!isRecord(value)) return;
  if (isRecord(value.auth) && value.auth.kind === 'token') throw new Error('auth: token no está permitido');
  Object.values(value).forEach(rejectTokenAuth);
}

function requiredText(section: unknown, key: string, label: string): string {
  const value = isRecord(section) && Object.hasOwn(section, key) ? section[key] : undefined;
  if (!nonempty(value)) throw new Error(`${label} es obligatorio`);
  return value;
}

export function parseStandingConfig(value: unknown, directory: string): StandingConfig {
  if (!isRecord(value)) throw new Error('Configuración: se requiere un objeto');
  rejectTokenAuth(value);
  const { profile, role, agent, stateDir, listen, hostUrl, services, ports } = value;
  if (profile !== 'offline' && profile !== 'live') throw new Error('profile debe ser offline o live');
  if (profile === 'offline') {
    if (Object.keys(value).length !== 1) throw new Error('profile offline solo admite el campo profile');
    return { profile };
  }
  const supported = ['profile', 'role', 'agent', 'stateDir', 'listen', 'hostUrl', 'services', 'ports',
    'connectors', 'pinecone', 'box', 'apify', 'ollama', 'jev'];
  for (const key of Object.keys(value)) {
    if (!supported.includes(key)) throw new Error(`Campo de configuración no admitido: ${key}`);
  }
  if (!isAgent(agent)) throw new Error('agent requiere ownerId y agentId');
  if (ports !== undefined) {
    if (!isRecord(ports)) throw new Error('ports debe ser un objeto');
    for (const [name, mode] of Object.entries(ports)) {
      if (!['invite', 'continuity', 'judge', 'journal', 'worker', 'reasoner', 'payments', 'sleep'].includes(name) ||
          (mode !== 'double' && !(name !== 'payments' && mode === 'real' && role === 'host')) ||
          (name === 'invite' && role === 'host' && mode !== 'real')) {
        throw new Error(`Modo no admitido en ports.${name}`);
      }
    }
  }
  if (role === 'wallet') {
    if (!nonempty(hostUrl)) throw new Error('hostUrl es obligatorio para wallet');
    return { profile, role, agent, hostUrl };
  }
  if (role !== 'host') throw new Error('role debe ser host o wallet');
  const modes = isRecord(ports) ? ports : {};
  const real: RealConnectors = {};
  const connection = <T extends string>(provider: T) => ({
    provider, connectionId: requiredText(value.connectors, provider, `connectors.${provider}`),
  });
  if (modes.judge === 'real') {
    const provider = requiredText(value.jev, 'provider', 'jev.provider');
    if (!['typesafe', 'openrouter', 'ollama'].includes(provider)) throw new Error('jev.provider no admitido');
    real.judge = { ...connection(provider), model: requiredText(value.jev, 'model', 'jev.model') };
  }
  if (modes.continuity === 'real') real.continuity = { ...connection('pinecone'), indexName: requiredText(value.pinecone, 'indexName', 'pinecone.indexName') };
  if (modes.journal === 'real') real.journal = { ...connection('box'), folderId: requiredText(value.box, 'folderId', 'box.folderId') };
  if (modes.reasoner === 'real') real.reasoner = { ...connection('ollama'), model: requiredText(value.ollama, 'model', 'ollama.model') };
  if (!nonempty(stateDir)) throw new Error('stateDir es obligatorio para host');
  if (!isRecord(listen) || typeof listen.port !== 'number' || !Number.isInteger(listen.port) || listen.port < 0 || listen.port > 65535) {
    throw new Error('listen.port debe ser un puerto entre 0 y 65535');
  }
  if (!isRecord(services) || !Object.keys(services).length ||
      Object.values(services).some((mode) => mode !== 'read' && mode !== 'write')) {
    throw new Error('services requiere un catálogo de servicios read o write');
  }
  if (modes.worker === 'real') {
    const actors = isRecord(value.apify) ? value.apify.actors : undefined;
    if (!isRecord(actors) || Object.keys(services).some((name) => !Object.hasOwn(actors, name) ||
        actors[name] !== 'apify/website-content-crawler')) throw new Error('apify.actors requiere website-content-crawler para cada servicio');
    const startUrl = requiredText(value.apify, 'startUrl', 'apify.startUrl');
    let url: URL;
    try { url = new URL(startUrl); } catch { throw new Error('apify.startUrl inválida'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('apify.startUrl requiere HTTPS sin credenciales');
    real.worker = { ...connection('apify'), actors: actors as Record<string, string>, startUrl };
  }
  return {
    profile, role, agent, port: listen.port, stateDir: resolve(directory, stateDir),
    services: services as ServiceCatalog, real, realSleep: modes.sleep === 'real',
  };
}

export async function loadStandingConfig(path: string) {
  return parseStandingConfig(JSON.parse(await readFile(path, 'utf8')), dirname(resolve(path)));
}
