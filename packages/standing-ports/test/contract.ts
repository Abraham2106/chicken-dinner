import assert from 'node:assert/strict';
import type { InvitePort, PaymentsPort, ContinuityPort, JudgePort, JournalPort, WorkerPort, ReasonerPort, SleepPort } from '../src/index.ts';
import { MissingJudgmentError } from '../src/index.ts';
import { JevError } from '../../jev/src/index.ts';

export async function inviteContract(factory: () => InvitePort | Promise<InvitePort>, origin = 'simulated'): Promise<void> {
  const port = await factory();
  const args = { ownerId: 'owner', agentId: 'agent', services: ['search'], capUsd: 4, expiresAt: '2026-12-01T00:00:00.000Z' };
  const { token, invite } = await port.issue(args);
  const now = new Date('2026-11-28T00:00:00Z');
  assert.equal(invite.origin, origin);
  assert.equal((await port.verify(token, { service: 'search', now })).ok, true);
  assert.deepEqual(await port.verify(`${token}x`, { service: 'search', now }), { ok: false, reason: 'tampered' });
  assert.deepEqual(await port.verify(token, { service: 'other', now }), { ok: false, reason: 'wrong-service' });
  assert.deepEqual(await port.verify(token, { service: 'search', now: Date.parse(args.expiresAt) }), { ok: false, reason: 'expired' });
}
export async function paymentsContract(factory:()=>PaymentsPort):Promise<void>{const p=factory();const result=await p.requestApproval({counterparty:'shop',amountUsd:2,description:'purchase'});assert.ok(['approved','denied','pending'].includes(result.status));const entry=await p.recordAutoPayment({counterparty:'shop',amountUsd:1,reason:'under cap'});assert.equal(entry.origin,'simulated');}
export async function continuityContract(factory:()=>ContinuityPort):Promise<void>{const p=factory();await p.remember('r','order a book about gardening','req-1');const similar=await p.check('r','please find a gardening book order',0.5);assert.equal(similar.flagged,false);const different=await p.check('r','rotate database credentials and delete records',0.5);assert.equal(different.flagged,true);assert.deepEqual(different.comparedTo,['req-1']);}
export async function judgeContract(factory:()=>JudgePort,missingError:typeof MissingJudgmentError|typeof TypeError|typeof JevError|null=MissingJudgmentError,validInteractionId='known'):Promise<void>{const p=factory();if(missingError!==null)await assert.rejects(()=>p.judge({interactionId:'missing',service:'x',resultSummary:'',adopted:false}),missingError);const result=await p.judge({interactionId:validInteractionId,service:'lookup',resultSummary:'found item',adopted:true});assert.ok(result.r>=0&&result.r<=1);assert.equal(typeof result.failed,'boolean');assert.ok(result.rationale.trim().length>0);}
export async function journalContract(factory:()=>JournalPort):Promise<void>{const p=factory();await p.append({at:'2026-11-28T00:00:00Z',text:'REVERTIR event-1',origin:'seeded',cause:'human correction',bond:'r'});await p.append({at:'2026-11-28T00:00:01Z',text:'REVERT event-2',origin:'seeded',cause:'human correction',bond:'r'});const lines=await p.read();assert.match(lines[0]??'',/\[seeded\]$/);assert.deepEqual(await p.readCorrections(),[{type:'revert',eventId:'event-1'},{type:'revert',eventId:'event-2'}]);}
export async function workerContract(factory:()=>WorkerPort):Promise<void>{const p=factory();const r=await p.run({service:'crawl',input:{},permission:'read-only',catalog:{crawl:'read'}});assert.equal(r.untrusted,true);}
export async function reasonerContract(factory:()=>ReasonerPort):Promise<void>{const r=await factory().reason({instruction:'summarize',privateContext:'history'});assert.ok(r.text.length>0);assert.ok(r.origin);}
export async function sleepContract(factory:()=>SleepPort):Promise<void>{const p=factory();const {id}=await p.checkpoint('night','{"w":0.4}');assert.deepEqual(await p.read(id),'{"w":0.4}');assert.equal((await p.list()).length,1);}
