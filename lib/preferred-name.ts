import type {DirectoryEntry} from './directory';
import type {PreferredName} from './launch-client';


/** Replace only overlaid entries so cached search indexes never retain old names. */
export function applyPreferredNames(entries:DirectoryEntry[],names:PreferredName[]):DirectoryEntry[]{
 if(!names.length)return entries;
 const byId=new Map(names.filter(name=>name.jurisdiction==='OR').map(name=>[`${name.jurisdiction}:${name.sourceId}`,name]));
 return entries.map(entry=>{const jurisdiction=entry.id.startsWith('OG.')?'OR':'WA';const preferred=byId.get(`${jurisdiction}:${entry.id}`);return preferred?{...entry,displayName:preferredDisplayName(entry.name,preferred.name),preferredName:{name:preferred.name,provenance:preferred.provenance},searchAliases:[...entry.searchAliases,preferred.name]}:entry});
}

/** Display-only overlay; source IDs, canonical names and relationships never change. */
export function preferredDisplayName(listed:string,preferred:string|null|undefined):string {
 const name=preferred?.trim();if(!name||name.toLocaleLowerCase()===listed.trim().toLocaleLowerCase())return listed;
 if(/\s/u.test(name))return name;
 const parts=listed.trim().match(/^(\S+)\s+(.+)$/u);
 return parts?`${parts[1]} “${name}” ${parts[2]}`:name;
}

/** Read Oregon search aliases in bounded groups before applying any overlay. */
export async function loadPreferredNames(entries:DirectoryEntry[],fetchBatch:(ids:string[])=>Promise<PreferredName[]>):Promise<PreferredName[]>{
 const ids=[...new Set(entries.filter(entry=>entry.href.startsWith('/guides/')&&entry.id.startsWith('OG.')).map(entry=>entry.id))];
 const groups=Array.from({length:Math.ceil(ids.length/100)},(_,i)=>ids.slice(i*100,(i+1)*100));
 if(!groups.length)return [];
 const names=await fetchBatch(groups[0]);
 for(let i=1;i<groups.length;i+=3){
  names.push(...(await Promise.all(groups.slice(i,i+3).map(fetchBatch))).flat());
 }
 return names;
}
