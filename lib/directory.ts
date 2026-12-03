import {oregonGuides,guideSlug} from './registry';
import {washingtonGuides} from './washington';
import {washingtonRecordForOregon} from './washington-reconciled';
import {advertisedWaterwayNames,guideSearchTerms} from './guide-enrichment';

export type DirectoryEntry={
  id:string;
  name:string;
  business:string|null;
  states:('Oregon'|'Washington')[];
  /** The original state of the public source record; not an affiliated state label. */
  sourceState:'Oregon'|'Washington';
  /** True only because this record is included in the public directory dataset. */
  publicVisible:true;
  /** Source-imported broad registration zones, NOT verified launch locations. */
  areas:string[];
  /** Independently displayed category: operating waters named in public sources. */
  advertisedWaters:string[];
  /** Search terms from named, publicly linked sources; NOT legal identity verification. */
  searchAliases:string[];
  /** Separate people associated with saltwater trips; never captain identity aliases. */
  href:string;
  source:string;
};

export const directoryEntries:DirectoryEntry[]=[
 ...oregonGuides.map(g=>({
   id:g.registration,name:g.name,business:g.business,
   states:(washingtonRecordForOregon(g.registration)?['Oregon','Washington']:['Oregon']) as ('Oregon'|'Washington')[],
   sourceState:'Oregon' as const,publicVisible:true as const,
   areas:g.areas,
   advertisedWaters:advertisedWaterwayNames(g.registration),
   searchAliases:guideSearchTerms(g.registration),
   href:'/guides/'+guideSlug(g),source:'Oregon registry',
 })),
 ...washingtonGuides.map(g=>({
   id:g.id,name:g.name,business:g.business,
   states:['Washington'] as ('Oregon'|'Washington')[],
   sourceState:'Washington' as const,publicVisible:true as const,
   areas:g.notes?[g.notes]:[],advertisedWaters:advertisedWaterwayNames(g.id),searchAliases:guideSearchTerms(g.id),
   href:'/washington/'+g.id,source:g.source,
 }))
];

export function getDirectoryEntry(id:string){return directoryEntries.find(g=>g.id===id)}
