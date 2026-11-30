import { createHash } from 'node:crypto';
import type { PineconeClient, RecordsClient } from '../../pinecone/src/index.ts';
import type { Origin } from './invite.ts';
export interface ContinuityResult { readonly similarity:number; readonly flagged:boolean; readonly comparedTo:readonly string[]; readonly origin:Origin }
export interface ContinuityPort { remember(relation:string,requestText:string,id:string):Promise<void>; check(relation:string,requestText:string,threshold:number,knownIds?:readonly string[]):Promise<ContinuityResult> }
export function embedText(text:string,dims=128):number[] { if(!Number.isInteger(dims)||dims<1) throw new RangeError('dims must be positive'); const v=Array<number>(dims).fill(0); for(const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]){let h=2166136261;for(const c of word)h=Math.imul(h^c.charCodeAt(0),16777619);const i=(h>>>0)%dims;v[i]=(v[i]??0)+1;} const n=Math.hypot(...v);return n===0?v:v.map(x=>x/n); }
export function cosine(a:readonly number[],b:readonly number[]):number { if(a.length!==b.length)throw new RangeError('dimension mismatch');const den=Math.hypot(...a)*Math.hypot(...b);return den===0?0:a.reduce((s,x,i)=>s+x*(b[i]??0),0)/den; }
export function createMemoryContinuityPort():ContinuityPort { const history=new Map<string,{id:string;text:string}[]>();return {async remember(r,t,id){const a=history.get(r)??[];a.push({id,text:t});history.set(r,a);},async check(r,t,threshold){const a=history.get(r)??[];if(!a.length)return {similarity:1,flagged:false,comparedTo:[],origin:'simulated'};const scored=a.map(x=>({id:x.id,score:cosine(embedText(t),embedText(x.text))}));const similarity=Math.max(...scored.map(x=>x.score));return {similarity,flagged:similarity<threshold,comparedTo:scored.map(x=>x.id),origin:'simulated'};}}; }
export function createPineconeContinuityAdapter(client: PineconeClient, indexName?: string): ContinuityPort {
  const known = new Map<string, Set<string>>();
  const ensure = () => client.ensureIndex(indexName === undefined ? undefined : { name: indexName });
  return {
    async remember(relation, text, id) {
      await ensure();
      const report = await client.upsert([{ id, text, provenance: {
        file: 'standing-request', sha1: '0000000000000000000000000000000000000000',
        runId: id, model: 'standing-continuity', permission: 'relation-private',
      } }], { namespace: relation });
      if (report.upsertedCount !== 1) throw new Error('Pinecone did not acknowledge the document');
      const ids = known.get(relation) ?? new Set<string>();
      ids.add(id);
      known.set(relation, ids);
    },
    async check(relation, text, threshold, knownIds) {
      await ensure();
      const { hits } = await client.search(text, { namespace: relation, mode: 'dense', topK: 100 });
      const ids = hits.length > 0 ? hits.map((hit) => hit.id) : [...(knownIds ?? known.get(relation) ?? [])];
      const similarity = hits[0]?.score ?? 0;
      return { similarity, flagged: ids.length > 0 && similarity < threshold, comparedTo: ids, origin: 'real' };
    },
  };
}

// Adaptador sobre la API de records (2025-04), la que acepta el conector Pinecone
// del gateway de Sprites. El adaptador de arriba usa la API de documents 2026-07,
// que el conector rechaza con 403; sigue sirviendo en modo directo con token.
// La relación ("dueño/agente->dueño/agente") contiene "/" y ">", así que el
// namespace es un hash estable de la relación: sin colisiones y sin caracteres
// que el gateway pueda rechazar en la ruta.
export function relationNamespace(relation: string): string {
  return `rel-${createHash('sha256').update(relation).digest('hex').slice(0, 40)}`;
}
export function createPineconeRecordsContinuityAdapter(client: RecordsClient): ContinuityPort {
  const known = new Map<string, Set<string>>();
  return {
    async remember(relation, text, id) {
      const report = await client.upsert([{ id, text }], { namespace: relationNamespace(relation) });
      if (report.upsertedCount !== 1) throw new Error('Pinecone did not acknowledge the record');
      const ids = known.get(relation) ?? new Set<string>();
      ids.add(id);
      known.set(relation, ids);
    },
    async check(relation, text, threshold, knownIds) {
      const { hits } = await client.search(text, { namespace: relationNamespace(relation), topK: 100 });
      // Pinecone indexa con retraso: si todavía no devuelve nada pero ya hay ids
      // recordados, la petición se compara contra ellos y queda marcada (similitud 0).
      const ids = hits.length > 0 ? hits.map((hit) => hit.id) : [...(knownIds ?? known.get(relation) ?? [])];
      const similarity = hits[0]?.score ?? 0;
      return { similarity, flagged: ids.length > 0 && similarity < threshold, comparedTo: ids, origin: 'real' };
    },
  };
}
