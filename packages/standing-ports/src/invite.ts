import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { link, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hasFileError, publishPrivateFile } from './local-file.ts';

export type Origin = 'real' | 'seeded' | 'simulated';
export interface Invite { readonly ownerId: string; readonly agentId: string; readonly services: readonly string[]; readonly capUsd: number; readonly expiresAt: string; readonly origin: Origin }
export type InviteResult = { readonly ok: true; readonly invite: Invite } | { readonly ok: false; readonly reason: 'unknown' | 'expired' | 'wrong-service' | 'tampered' | 'revoked' };
export interface InvitePort { issue(input: Omit<Invite, 'origin'>): Promise<{ readonly token: string; readonly invite: Invite }>; verify(token: string, options: { readonly service: string; readonly now: number | Date }): Promise<InviteResult> }
export function createMemoryInvitePort(secret = randomBytes(32)): InvitePort {
  const invites = new Map<string, Invite>();
  const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');
  return {
    async issue(input) {
      const invite: Invite = { ...input, services: [...input.services], origin: 'simulated' };
      const payload = Buffer.from(JSON.stringify(invite)).toString('base64url');
      const token = `${payload}.${sign(payload)}`;
      invites.set(token, invite);
      return { token, invite };
    },
    async verify(token, options) {
      const [payload, signature, extra] = token.split('.');
      if (payload === undefined || signature === undefined || extra !== undefined) return { ok: false, reason: 'unknown' };
      const expected = Buffer.from(sign(payload)); const actual = Buffer.from(signature);
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return invites.has(token) ? { ok: false, reason: 'tampered' } : { ok: false, reason: 'tampered' };
      const invite = invites.get(token); if (invite === undefined) return { ok: false, reason: 'unknown' };
      const now = options.now instanceof Date ? options.now.getTime() : options.now;
      if (now >= Date.parse(invite.expiresAt)) return { ok: false, reason: 'expired' };
      if (!invite.services.includes(options.service)) return { ok: false, reason: 'wrong-service' };
      return { ok: true, invite };
    },
  };
}

export async function createFileInvitePort({ stateDir }: { stateDir: string }): Promise<InvitePort & { revoke(token: string): Promise<boolean> }> {
  const directory = join(stateDir, 'invites');
  const keyPath = join(stateDir, 'invite.key');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const secret = await readFile(keyPath).catch(async (error: unknown) => {
    if (!hasFileError(error, 'ENOENT')) throw error;
    // Publish without replacing a key created by another process.
    await publishPrivateFile(keyPath, randomBytes(32), link).catch((failure: unknown) => {
      if (!hasFileError(failure, 'EEXIST')) throw failure;
    });
    return readFile(keyPath);
  });
  if (secret.length !== 32) throw new Error('invite.key: longitud inválida');
  const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');
  const pathFor = (token: string) => join(directory, createHash('sha256').update(token).digest('hex') + '.json');
  async function lookup(token: string): Promise<Invite | 'unknown' | 'tampered' | 'revoked'> {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return 'unknown';
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return 'tampered';
    try {
      const raw = await readFile(pathFor(token), 'utf8');
      if (raw === 'revoked') return 'revoked';
      if (raw !== payload) throw new Error('Registro de invitación inválido');
      return (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { invite: Invite }).invite;
    } catch (error) {
      if (hasFileError(error, 'ENOENT')) return 'unknown';
      throw error;
    }
  }
  return {
    async issue(input) {
      if (!input.ownerId.trim() || !input.agentId.trim() || !input.services.length || input.services.some((service) => !service.trim()) ||
          !Number.isFinite(input.capUsd) || input.capUsd < 0 || !Number.isFinite(Date.parse(input.expiresAt))) {
        throw new Error('Datos de invitación inválidos');
      }
      const invite: Invite = { ...input, services: [...input.services], origin: 'real' };
      const payload = Buffer.from(JSON.stringify({ invite, nonce: randomBytes(16).toString('hex') })).toString('base64url');
      const token = `${payload}.${sign(payload)}`;
      await publishPrivateFile(pathFor(token), payload);
      return { token, invite };
    },
    async verify(token, { service, now }) {
      const invite = await lookup(token);
      if (typeof invite === 'string') return { ok: false, reason: invite };
      if (Number(now) >= Date.parse(invite.expiresAt)) return { ok: false, reason: 'expired' };
      if (!invite.services.includes(service)) return { ok: false, reason: 'wrong-service' };
      return { ok: true, invite };
    },
    async revoke(token) {
      const invite = await lookup(token);
      if (typeof invite === 'string') return invite === 'revoked';
      await publishPrivateFile(pathFor(token), 'revoked');
      return true;
    },
  };
}
