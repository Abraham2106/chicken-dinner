import type { OllamaCloudClient } from '../../ollama-cloud/src/index.ts';
import type { Origin } from './invite.ts';
export interface ReasonerPort {reason(input:{readonly instruction:string;readonly privateContext:string}):Promise<{readonly text:string;readonly origin:Origin}>}
export function createMemoryReasonerPort():ReasonerPort{return {async reason({instruction,privateContext}){return {text:`${instruction.trim()} Context summary: ${privateContext.trim().slice(0,240)}`,origin:'simulated'};}};}
export function createOllamaReasonerAdapter(client:OllamaCloudClient,model='gpt-oss:120b-cloud'):ReasonerPort{return {async reason({instruction,privateContext}){const result=await client.chat({model,messages:[{role:'system',content:instruction},{role:'user',content:privateContext}]});return {text:result.content,origin:'real'};}};}
