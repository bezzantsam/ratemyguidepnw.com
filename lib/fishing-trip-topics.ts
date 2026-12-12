import {FISHING_TRIP_SLUGS, fishingTripPath, type FishingTripSlug} from './canonical-share';
import type {EvidenceAttribute} from './guide-attributes';
import {attributesFor} from './guide-attributes-server';
import {directoryEntries, type DirectoryEntry} from './directory';

type Topic = {
  title: string;
  region: string;
  description: string;
  planning: string;
  state?: 'OR' | 'WA';
  species?: string[];
  waters?: string[];
};
const salmon = ['salmon', 'chinook salmon', 'coho salmon', 'sockeye salmon', 'pink salmon', 'chum salmon'];
const topics: Record<FishingTripSlug, Topic> = {
  'buoy-10-salmon-guides': {
    title: 'Buoy 10 salmon fishing guides', region: 'Lower Columbia River',
    description: 'Find guided salmon trips in the Columbia River estuary near Astoria. Compare listings that specifically advertise Buoy 10.',
    planning: 'Ask which side of the river you’ll meet on, what launch the guide uses, and which salmon the trip targets on your dates.',
    waters: ['Buoy 10'], species: salmon,
  },
  'umpqua-river-fishing-guides': {
    title: 'Umpqua River fishing guides', region: 'Oregon',
    description: 'Compare guided trips on Oregon’s Umpqua River by target species, from smallmouth bass to steelhead.',
    planning: 'Ask which stretch of the Umpqua the guide fishes for your target species and where you’ll meet.',
    state: 'OR', waters: ['Umpqua River'],
  },
  'oregon-steelhead-guides': {
    title: 'Oregon steelhead fishing guides', region: 'Oregon',
    description: 'Find Oregon guides and businesses that advertise steelhead fishing. See which listings name a river for the trip.',
    planning: 'Ask which river the operator plans to fish on your dates and how changes in river conditions affect the meeting place.',
    state: 'OR', species: ['steelhead'],
  },
  'washington-salmon-guides': {
    title: 'Washington salmon fishing guides', region: 'Washington',
    description: 'Find Washington salmon trips by species and water. Compare listings for Chinook, sockeye and other salmon fishing.',
    planning: 'Choose the salmon you want to target, then confirm the fishing water and dates with the operator. A listing can cover more than one fishery.',
    state: 'WA', species: salmon,
  },
  'washington-walleye-guides': {
    title: 'Washington walleye fishing guides', region: 'Washington',
    description: 'Compare Washington walleye trips on reservoirs and rivers. Each listing shows the water its operator names for walleye.',
    planning: 'Start with the water you want to fish. Ask about the launch, time on the water and whether the operator supplies rods and tackle.',
    state: 'WA', species: ['walleye'],
  },
  'banks-lake-potholes-reservoir-guides': {
    title: 'Banks Lake and Potholes Reservoir fishing guides', region: 'Washington',
    description: 'Find guides for Banks Lake or Potholes Reservoir in Washington. Compare the bass and walleye trips advertised for each water.',
    planning: 'Pick the lake and species together when you contact a guide. Confirm the launch before you plan the drive.',
    state: 'WA', waters: ['Banks Lake', 'Potholes Reservoir'],
  },
};

type Listing = Pick<DirectoryEntry, 'id' | 'name' | 'business' | 'href' | 'testFixture' | 'communityListing'>;
type TripFact = {species: string; water?: string; city?: string; business: boolean};

function tripFact(topic: Topic, row: EvidenceAttribute): TripFact | undefined {
  if (row.evidence_scope !== 'operator_advertises' ||
      !['species', 'method', 'trip_type'].includes(row.kind)) return;
  if (topic.state && (row.fishery_jurisdiction ?? row.location?.state) !== topic.state) return;
  const species = row.relationship?.species ?? (row.kind === 'species' ? row.value : undefined);
  const water = row.relationship?.waterway;
  if (!species || (topic.species && !topic.species.includes(species.toLowerCase()))) return;
  if (topic.waters && (!water || !topic.waters.includes(water))) return;
  return {species, water, city: row.location?.city, business: row.offering_scope === 'operator_business'};
}

export function buildFishingTripTopics(
  listings: Listing[], lookup: (id: string) => EvidenceAttribute[],
) {
  return FISHING_TRIP_SLUGS.flatMap(slug => {
    const topic = topics[slug];
    const guides = listings.flatMap(guide => {
      if (guide.testFixture || guide.communityListing) return [];
      const facts = new Map<string, TripFact>();
      for (const row of lookup(guide.id)) {
        if (row.guide_id !== guide.id) continue;
        const fact = tripFact(topic, row);
        if (fact) facts.set(JSON.stringify(fact).toLowerCase(), fact);
      }
      if (!facts.size) return [];
      return [{name: guide.name, business: guide.business, href: guide.href, facts: [...facts.values()]}];
    }).sort((left, right) => left.name.localeCompare(right.name, 'en') || left.href.localeCompare(right.href));
    // Offer a comparison only when at least two distinct listed businesses or independent guides support it.
    const operators = new Set(guides.map(guide => (guide.business || guide.name).trim().toLowerCase()));
    return operators.size >= 2 ? [{slug, ...topic, href: fishingTripPath(slug), guides}] : [];
  });
}

export const fishingTripTopics = buildFishingTripTopics(directoryEntries, attributesFor);
