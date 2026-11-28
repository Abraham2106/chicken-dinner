import type { BoxClient } from '../../box/src/index.ts';
import type { Origin } from './invite.ts';
export interface JournalEntry {readonly at:string;readonly text:string;readonly origin:Origin;readonly cause:string;readonly bond:string}
export interface JournalPort {append(entry:JournalEntry):Promise<void>;read():Promise<readonly string[]>;readCorrections():Promise<readonly ({type:'revert';eventId:string}|{type:'correct';from:string;to:string;value:string})[]>}
export function formatJournalLine(e:JournalEntry):string{const text=e.text.replace(/\s+\[(?:real|seeded|simulated|sembrado|simulado)\]$/,'');return `${text} | ${e.at} | causa: ${e.cause} | lazo: ${e.bond} [${e.origin==='real'?'real':e.origin==='seeded'?'sembrado':'simulado'}]`;}
export function parseCorrections(lines:readonly string[]):Awaited<ReturnType<JournalPort['readCorrections']>>{const out:({type:'revert';eventId:string}|{type:'correct';from:string;to:string;value:string})[]=[];for(const l of lines){const r=/^REVERTIR\s+(\S+)/.exec(l);if(r?.[1]){out.push({type:'revert',eventId:r[1]});continue;}const c=/^CORREGIR\s+(\S+)\s+->\s+(\S+)\s+=\s+(.+)$/.exec(l);if(c?.[1]&&c[2]&&c[3])out.push({type:'correct',from:c[1],to:c[2],value:c[3]});}return out;}
export function createMemoryJournalPort():JournalPort{const lines:string[]=[];return {async append(e){lines.push(formatJournalLine(e));},async read(){return [...lines];},async readCorrections(){return parseCorrections(lines);}};}
export function createBoxJournalAdapter(client:BoxClient,folderId:string,fileName='standing-journal.txt'):JournalPort{
  const prefix = `${fileName}.`;
  async function listEntries(){
    const entries=[];
    let marker:string|undefined;
    do { const page=await client.listFolderPage({folderId,limit:1000,marker}); entries.push(...page.entries); marker=page.nextMarker??undefined; } while(marker!==undefined);
    return entries;
  }
  return {
    async append(entry){
      const journalFiles = (await listEntries()).filter((item)=>item.type==='file'&&(item.name===fileName||item.name.startsWith(prefix)));
      const sequence = String(journalFiles.length + 1).padStart(6,'0');
      await client.uploadNewFile({name:`${prefix}${sequence}`,parentId:folderId,bytes:new TextEncoder().encode(`${formatJournalLine(entry)}\n`)});
    },
    async read(){
      const files=(await listEntries()).filter((item)=>item.type==='file').sort((a,b)=>a.name.localeCompare(b.name));
      const lines:string[]=[];
      for(const item of files){const content=new TextDecoder().decode((await client.downloadFile(item.id)).bytes);const fileLines=content.split(/\r?\n/).filter(Boolean);if(item.name===fileName||item.name.startsWith(prefix)||fileLines.some((line)=>/^REVERTIR\s+\S+/.test(line)||/^CORREGIR\s+\S+\s+->\s+\S+\s+=/.test(line)||line.includes(' | ')&&line.includes(' | causa: ')))lines.push(...fileLines);}
      return lines;
    },
    async readCorrections(){return parseCorrections(await this.read());},
  };
}
