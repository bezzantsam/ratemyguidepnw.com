import records from './oregon-guides.json';
export type RegistryGuide=(typeof records)[number] & {publicName?:string};
// Names used with anglers can differ from the historical registration used for identity checks.
export const oregonGuides:RegistryGuide[]=records.map(guide =>
  guide.registration==='OG.0004049' && guide.name==='Edwin Snyder' && guide.business==='Big Energy Guide Service LLC'
    ? {...guide,publicName:'EJ Snyder'} : guide
);
export function guideSlug(g:RegistryGuide){return g.registration.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,'')}
export function findGuide(slug:string){return oregonGuides.find(g=>guideSlug(g)===slug)}
export function areaMatch(g:RegistryGuide,slug:string){const mapping:Record<string,string[]>={'columbia-river-buoy-10':['Lower Columbia River'],'lower-willamette-sandy-clackamas':['Mid-Willamette','Upper Willamette'],'north-oregon-coast':['North Coast','Mid-Coast']};return (mapping[slug]||[]).some(a=>g.areas.includes(a))}
