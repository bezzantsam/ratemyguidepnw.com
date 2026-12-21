import DirectoryIndex from '@/components/DirectoryIndex';
import FishingTripLinks from '@/components/FishingTripLinks';
import {publicPageMetadata} from '@/lib/canonical-share';
import Link from 'next/link';
import WashingtonSearch from '@/components/WashingtonSearch';
import {washingtonGuides,oregonWashingtonMatches} from '@/lib/washington';
import {directoryEntries} from '@/lib/directory';
import ConditionsNow from '@/components/ConditionsNow';
import {Crumbs,Hero,Places,PopularSpecies} from '@/components/StateParts';
import {directoryOverview} from '@/lib/state-directory';
import {guideCount} from '@/lib/state-page';

export const metadata = publicPageMetadata(
  '/washington', 'Washington fishing guides and charters | Rate Your Guide',
  'Washington fishing guides and charters on Rate Your Guide, each with its own profile page. Search by name, area or species.',
);

export default function Page(){
 const listings=directoryEntries.filter(entry=>entry.states.includes('Washington')||entry.operatingStates?.includes('Washington')).map(entry=>{
  const localSource=entry.states.includes('Washington');
  const waters=entry.fisheryOfferings?.filter(item=>item.state==='WA').map(item=>item.relationship?.waterway).filter(Boolean)??[];
  return {name:entry.name,business:entry.business,href:entry.href,
   area:localSource?entry.areas.join(' · '):[...new Set(waters)].join(' · '),
   label:localSource?'Source listing':'Washington trips',source:entry.source};
 });
 const overview=directoryOverview('washington','Washington');
 return <main id="top">
 <Crumbs state="Washington" path="/washington"/>
 <Hero eyebrow="WASHINGTON FISHING OPERATORS" title="Fishing guides and charters in Washington" subtitle={overview.subtitle} scope="washington" state="Washington"/>
 <div className="state-results">
  <h2 id="results">{guideCount(overview.total)} in Washington</h2>
  <p className="muted">Search the Washington listings, and the guides who offer trips here, by name, area or species.</p>
  <PopularSpecies chips={overview.chips} state="Washington"/>
 </div>
 <Places tiles={overview.tiles} state="Washington"/>
 <ConditionsNow place="washington"/>
 <WashingtonSearch guides={listings}/>
 <FishingTripLinks state="WA"/>
 <DirectoryIndex state="Washington"/>
 {oregonWashingtonMatches.length>0&&<section className="section"><h2>Reviewed cross-state links</h2><div className="grid">{oregonWashingtonMatches.map(c=><Link className="card" key={c.oregonRegistration} href={`/guides/${c.oregonRegistration.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`}><h3>{c.name}</h3><p>{c.source.business}</p><p>Oregon + Washington source listings →</p></Link>)}</div></section>}
 </main>}
