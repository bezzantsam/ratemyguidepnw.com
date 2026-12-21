import records from './oregon-guides.json';
export type RegistryGuide=(typeof records)[number] & {publicName?:string};
// Names used with anglers can differ from the historical registration used for identity checks.
export const oregonGuides:RegistryGuide[]=records.map(guide =>
  guide.registration==='OG.0004049' && guide.name==='Edwin Snyder' && guide.business==='Big Energy Guide Service LLC'
    ? {...guide,publicName:'EJ Snyder'} : guide
);
export function guideSlug(g:RegistryGuide){return g.registration.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,'')}
// Distinguish public namesakes without treating a shared business as a shared identity.
const publicName = (guide: RegistryGuide) => (guide.publicName ?? guide.name).trim().toLowerCase();
const names = new Map<string, RegistryGuide[]>();
for (const guide of oregonGuides) {
  const key = publicName(guide);
  names.set(key, [...(names.get(key) ?? []), guide]);
}

export function oregonNameQualifier(guide: RegistryGuide): string | undefined {
  const matches = names.get(publicName(guide)) ?? [];
  if (matches.length < 2) return undefined;
  const business = guide.business?.trim();
  return business && !matches.some(other => other.registration !== guide.registration &&
    other.business?.trim().toLowerCase() === business.toLowerCase()) ? business : guide.registration;
}

export function findGuide(slug:string){return oregonGuides.find(g=>guideSlug(g)===slug)}
export function areaMatch(g:RegistryGuide,slug:string){const mapping:Record<string,string[]>={'columbia-river-buoy-10':['Lower Columbia River'],'lower-willamette-sandy-clackamas':['Mid-Willamette','Upper Willamette'],'north-oregon-coast':['North Coast','Mid-Coast']};return (mapping[slug]||[]).some(a=>g.areas.includes(a))}
