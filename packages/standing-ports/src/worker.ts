import type { ApifyClient } from '../../apify/src/index.ts';
import type { Origin } from './invite.ts';
export interface WorkerResult {readonly items:readonly unknown[];readonly origin:Origin;readonly untrusted:true}
export type WorkerPermission = 'read-only' | 'direct';
export class WorkerPermissionError extends Error {
  constructor() { super('El permiso read-only no permite operaciones de escritura'); this.name = 'WorkerPermissionError'; }
}
export interface WorkerPort {run(input:{readonly service:string;readonly input:unknown;readonly permission?:WorkerPermission}):Promise<WorkerResult>}
export function createMemoryWorkerPort(datasets:Readonly<Record<string,readonly unknown[]>>):WorkerPort{return {async run({service,permission}){if(permission==='read-only'&&/(?:^|[:/])write(?:$|[:/])/i.test(service))throw new WorkerPermissionError();return {items:[...(datasets[service]??[])],origin:'simulated',untrusted:true};}};}
export function sanitizeUntrusted(items:readonly unknown[]):readonly {readonly text:string;readonly suspicious:boolean}[]{return items.map(item=>{let text=typeof item==='string'?item:JSON.stringify(item)??String(item);text=text.replace(/<[^>]*>/g,' ').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,4000);return {text,suspicious:/ignore\s+(all\s+)?(previous|prior)\s+instructions|system\s+prompt|reveal\s+(secrets|credentials)|\bexecute\b/i.test(text)};});}
export function createApifyWorkerAdapter(client:ApifyClient,actorIds:Readonly<Record<string,string>>):WorkerPort{return {async run({service,input}){const actorId=actorIds[service];if(!actorId)throw new RangeError(`Actor no configurado para ${service}`);const run=await client.startActor(actorId,input,{waitForFinish:60});const done=await client.waitForRun(run.id,{timeoutMs:120_000});if(done.status!=='SUCCEEDED')throw new Error(`Actor terminó con ${done.status}`);if(!done.defaultDatasetId)throw new Error('Actor no produjo dataset');const page=await client.listDatasetItems(done.defaultDatasetId,{limit:100});return {items:page.items,origin:'real',untrusted:true};}};}
