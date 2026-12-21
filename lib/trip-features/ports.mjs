// Departure names for search and trip descriptions; a listing does not imply
// current ramp conditions, public access, or permission to launch.
function sites(state, source, locations) {
  return locations.map(([name, ...aliases]) => ({state, name, aliases, source}));
}

// Town departures describe the named location; they do not identify a particular dock.
const [charleston] = sites('OR', 'https://www.portofcoosbay.com/charleston-marina', [
  ['Charleston', 'Charleston Marina', 'Charleston Harbor', 'Charleston Boat Basin']
]);
export const oregonTownDepartures = [
  charleston,
  ...sites('OR', 'https://cityofrainier.com/boat-launch/', [['Rainier']]),
  ...sites('OR', 'https://www.portland.gov/parks/docks', [['Portland']])
];
const townByName = new Map(oregonTownDepartures.flatMap(town =>
  [town.name, ...town.aliases].map(label => [label.toLowerCase(), town])));
export function oregonDepartureTown(label) {
  return townByName.get(label.trim().toLowerCase());
}
// Only Oregon has town aliases. Washington, and (patch 25c) a national trip's port in any other state, keep the name as entered;
// a call without a state reads as Oregon, as before.
export function canonicalDepartureName(label, state) {
  return state === 'WA' || (state !== undefined && state !== 'OR') ? label : oregonDepartureTown(label)?.name ?? label;
}

const odfw = 'https://myodfw.com/combined-angling-tag-instructions-and-location-codes';
const oregonAccess = 'https://www.oregon.gov/osmb/boater-info/Pages/Opportunities-and-Access.aspx';
const wppa = 'https://www.washingtonports.org/wp-content/uploads/2026/04/2026-WPPA-Recreational-Boating-Facilities-Guide-Final.pdf';
const cleanMarinas = 'https://cleanmarinawashington.org/certified-marinas/';
const wdfwCreel = 'https://wdfw.wa.gov/sites/default/files/publications/02515/wdfw02515.pdf';

export const saltwaterPorts = [
  // ODFW's 20 ocean departure locations, including beaches and bay mouths.
  ...sites('OR', odfw, [
    ['Astoria', 'Port of Astoria'],
    ['Gearhart Beach north to Astoria', 'Gearhart Beach', 'Clatsop beaches'],
    ['Cannon Beach'],
    ['Nehalem Bay'],
    ['Garibaldi', 'Port of Garibaldi', 'Garibaldi Boat Basin', 'Tillamook Bay'],
    ['Netarts Bay'],
    ['Cape Kiwanda (Pacific City dory launch)', 'Cape Kiwanda', 'Pacific City', 'Cape Kiwanda and Pacific City'],
    ['Salmon River mouth', 'Salmon River estuary'],
    ['Siletz Bay', 'Lincoln City'],
    ['Depoe Bay', 'Depoe Bay Harbor'],
    ['Newport', 'Yaquina Bay', 'Port of Newport'],
    ['Waldport', 'Alsea Bay', 'Port of Alsea'],
    ['Florence', 'Siuslaw River mouth', 'Port of Siuslaw'],
    ['Winchester Bay', 'Salmon Harbor Marina', 'Umpqua River mouth'],
    ['Sunset Bay', 'Sunset Bay State Park'],
    ['Bandon', 'Port of Bandon', 'Coquille River mouth'],
    ['Port Orford', 'Port of Port Orford'],
    ['Gold Beach', 'Port of Gold Beach', 'Rogue River mouth'],
    ['Brookings', 'Port of Brookings Harbor', 'Chetco River mouth']
  ]),
  charleston,
  ...sites('OR', 'https://www.portofastoria.com/parking-information', [
    ['Astoria East Mooring Basin', 'East Mooring Basin'],
    ['Astoria West Mooring Basin', 'West Mooring Basin']
  ]),
  ...sites('OR', 'https://www.warrentonoregon.us/81/marinas', [
    ['Hammond Marina', 'Hammond'],
    ['Warrenton Marina', 'Warrenton', 'Skipanon River']
  ]),
  ...sites('OR', 'https://myodfw.com/articles/where-crab-clam-nehalem-bay', [
    ['Nehalem Bay State Park boat ramp', 'Nehalem Bay State Park'],
    ['Nehalem Bay County boat ramp', 'Tideland Road ramp'],
    ['Wheeler Marina', 'Wheeler'],
    ['Brighton Marina', 'Brighton'],
    ['Jetty Fishery', 'Nehalem Jetty Fishery']
  ]),
  ...sites('OR', 'https://www.tillamookcounty.gov/1500/Boat-Launches', [
    ['Memaloose Point boat launch', 'Memaloose boat ramp'],
    ['Netarts Landing', 'Netarts Boat Basin'],
    ['Whalen Island boat launch', 'Sand Lake estuary'],
    ['Pacific City boat ramp (Nestucca River)', 'Sunset Drive boat launch', 'Nestucca Bay']
  ]),
  ...sites('OR', oregonAccess, [
    ['Quatat Marine Park', 'Seaside Quatat Park'],
    ['Cartwright Park boat ramp', 'Seaside Cartwright Park'],
    ['Wheeler Waterfront Park boat launch', 'Wheeler city ramp']
  ]),
  ...sites('OR', 'https://co.lincoln.or.us/1070/Knight-Park', [
    ['Knight Park boat launch', 'Salmon River Knight Park', 'Three Rocks Road']
  ]),
  ...sites('OR', 'https://coyote-rock.com/boating/', [
    ['Coyote Rock Marina', 'Siletz River Coyote Rock']
  ]),
  ...sites('OR', 'https://myodfw.com/articles/where-crab-clam-yaquina-bay', [
    ['South Beach Marina (Newport)', 'Newport South Beach Marina'],
    ["Sawyer's Landing", 'Yaquina Bay boat lift'],
    ['Embarcadero Marina (Newport)', 'Newport Embarcadero']
  ]),
  ...sites('OR', 'https://myodfw.com/articles/where-crab-clam-coos-bay', [
    ['Empire boat ramp (Coos Bay)', 'Empire boat ramp and pier'],
    ['North Spit boat ramp (Coos Bay)', 'Coos Bay BLM boat ramp'],
    ['California Street boat ramp (North Bend)', 'North Bend boat ramp']
  ]),
  ...sites('OR', 'https://myodfw.com/articles/50-places-go-fishing-south-coast', [
    ['Bullards Beach State Park boat ramp', 'Bullards Beach', 'Lower Coquille']
  ]),

  // Marine and coastal estuary facilities in the WPPA guide. The Seattle
  // Ship Canal facilities above the Ballard Locks have freshwater moorage.
  ...sites('WA', wppa, [
    ['Allyn Waterfront Park', 'Port of Allyn', 'Allyn'],
    ['Belfair', 'Port of Allyn Belfair'],
    ['Cap Sante Marina', 'Anacortes', 'Port of Anacortes'],
    ['Blaine Harbor', 'Blaine', 'Blaine Harbor ramp'],
    ['Squalicum Harbor', 'Bellingham', 'Squalicum Harbor ramp'],
    ['Bremerton Marina', 'Bremerton'],
    ['Port Orchard Marina', 'Port Orchard'],
    ['Brownsville Marina', 'Port of Brownsville'],
    ['Coupeville Wharf', 'Coupeville'],
    ['Edmonds Marina', 'Port of Edmonds', 'Edmonds boat sling'],
    ['Port of Everett Marina', 'Everett Marina'],
    ['Friday Harbor Marina', 'Port of Friday Harbor', 'Friday Harbor'],
    ['Hoodsport Public Dock', 'Hoodsport'],
    ['Illahee', 'Port of Illahee'],
    ['Keyport Marina', 'Keyport'],
    ['Kingston Marina', 'Port of Kingston', 'Kingston ramp'],
    ['Manchester boat launch', 'Manchester', 'Port of Manchester'],
    ['Swantown Marina', 'Olympia', 'Port of Olympia'],
    ['Port Angeles Boat Haven', 'Port Angeles', 'Port Angeles West ramp'],
    ['John Wayne Marina', 'Sequim', 'Sequim Bay'],
    ['Point Hudson Marina', 'Port Townsend Point Hudson'],
    ['Port Townsend Boat Haven', 'Port Townsend', 'Port Townsend ramp'],
    ['Herb Beck Marina', 'Quilcene Boat Haven', 'Quilcene'],
    ['Poulsbo Marina', 'Port of Poulsbo', 'Poulsbo'],
    ['Shilshole Bay Marina', 'Shilshole Marina, Seattle'],
    ['Bell Harbor Marina', 'Bell Harbor, Seattle'],
    ['Harbor Island Marina', 'Harbor Island, Seattle'],
    ['Silverdale Waterfront Park', 'Port of Silverdale', 'Silverdale'],
    ['La Conner Marina', 'La Conner', 'Port of Skagit'],
    ['South Whidbey Harbor', 'Langley', 'Port of South Whidbey'],
    ['Port of Chinook', 'Chinook'],
    ['Westport Marina', 'Westport', 'Westport Boat Basin'],
    ['Port of Ilwaco', 'Ilwaco', 'Ilwaco Marina'],
    ['Nahcotta', 'Port of Peninsula', 'Nahcotta boat basin'],
    ['Tokeland Marina', 'Tokeland'],
    ['Bay Center Marina', 'Bay Center'],
    ['Raymond', 'Raymond Waterfront']
  ]),
  ...sites('WA', 'https://makah.com/attractions/marina/', [
    ['Neah Bay', 'Makah Marina', 'Port of Neah Bay']
  ]),
  ...sites('WA', 'https://quileutetribe.com/harbor-marina/', [
    ['La Push', 'Quileute Harbor Marina', 'Quillayute River mouth']
  ]),
  ...sites('WA', 'https://wdfw.wa.gov/fishing/locations/marine-areas/sekiu-pillar-point', [
    ['Sekiu'],
    ['Clallam Bay'],
    ['Pillar Point Recreation Area', 'Pillar Point boat launch']
  ]),
  ...sites('WA', 'https://wdfw.wa.gov/fishing/locations/marine-areas/neah-bay', [
    ['Snow Creek hand launch', 'Snow Creek']
  ]),
  ...sites('WA', 'https://wdfw.wa.gov/fishing/locations/marine-areas/grays-harbor', [
    ['Ocean Shores', 'Ocean Shores Marina'],
    ['Johns River boat launch', 'Johns River']
  ]),
  ...sites('WA', 'https://www.portofgraysharbor.com/public-access-recreation', [
    ['28th Street Landing (Hoquiam)', '28th Street ramp', 'Hoquiam', 'Aberdeen']
  ]),
  ...sites('WA', 'https://wdfw.wa.gov/places-to-go/water-access-sites/south-bend-1774', [
    ['South Bend boat ramp', 'South Bend']
  ]),
  ...sites('WA', 'https://www.clallamcountywa.gov/Facilities/Facility/Details/Freshwater-Bay-County-Park-13', [
    ['Freshwater Bay County Park', 'Freshwater Bay boat ramp']
  ]),
  ...sites('WA', 'https://wdfw.wa.gov/places-to-go/water-access-sites/gardiner-1141', [
    ['Gardiner boat ramp', 'Discovery Bay']
  ]),
  ...sites('WA', wdfwCreel, [
    ['Ediz Hook boat ramp', 'Port Angeles Ediz Hook'],
    ['Birch Bay State Park boat ramp', 'Birch Bay'],
    ['Fairhaven boat ramp', 'Fairhaven, Bellingham'],
    ['Washington Park boat ramp (Anacortes)', 'Washington Park ramp'],
    ['Swinomish Channel boat ramp', 'Swinomish Channel'],
    ['Cornet Bay boat ramp', 'Deception Pass State Park', 'Cornet Bay'],
    ['Maple Grove boat ramp', 'Camano Island Maple Grove'],
    ['Camano Island State Park boat ramp', 'Camano Island State Park'],
    ['Kayak Point boat ramp', 'Kayak Point County Park'],
    ['10th Street boat launch (Everett)', 'Everett 10th Street ramp'],
    ['Mukilteo boat launch', 'Mukilteo'],
    ['Cape George Marina', 'Cape George ramp'],
    ['Fort Flagler State Park boat ramp', 'Fort Flagler'],
    ['Fort Casey State Park boat ramp', 'Fort Casey'],
    ['Salsbury Point boat ramp', 'Salsbury Point County Park'],
    ['Shilshole boat ramp', 'Eddie Vine boat ramp'],
    ['Don Armeni boat ramp', 'West Seattle Don Armeni'],
    ['Seabeck boat ramp', 'Misery Point boat launch'],
    ['Redondo Beach boat ramp', 'Redondo, Des Moines']
  ]),
  ...sites('WA', 'https://wdfw.wa.gov/sites/default/files/about/advisory/psrcsac/10172024-rcsac-final-share.pdf', [
    ['Triton Cove State Park boat ramp', 'Triton Cove'],
    ['Twanoh State Park boat ramp', 'Twanoh']
  ]),
  ...sites('WA', 'https://www.pointrobertsmarina.com/boating-fishing/', [
    ['Point Roberts Marina', 'Point Roberts']
  ]),
  ...sites('WA', 'https://www.portfridayharbor.org/the-port-of-friday-harbor/', [
    ["Jensen's Marina", 'Albert Jensen and Sons Boatyard'],
    ['Jackson Beach boat launch', 'Jackson Beach, Friday Harbor']
  ]),
  ...sites('WA', 'https://cd.kingcounty.gov/en/dept/dnrp/nature-recreation/parks-recreation/king-county-parks/parks/dockton-park-marina', [
    ['Dockton Park Marina', 'Vashon Island', 'Quartermaster Harbor']
  ]),
  ...sites('WA', cleanMarinas, [
    ['Alderbrook Resort Marina', 'Alderbrook, Hood Canal'],
    ['Breakwater Marina', 'Breakwater, Tacoma'],
    ['Chinook Landing Marina (Tacoma)', 'Chinook Landing, Commencement Bay'],
    ['Des Moines Marina', 'Des Moines'],
    ['Deer Harbor Marina', 'Deer Harbor, Orcas Island'],
    ['Delin Docks', 'Delin Docks, Tacoma'],
    ['Dock Street Marina', 'Dock Street, Tacoma'],
    ['Eagle Harbor Marina', 'Bainbridge Island'],
    ['Elliott Bay Marina', 'Elliott Bay, Seattle'],
    ['Fiddlehead Marina', 'Fiddlehead, Olympia'],
    ['Foss Harbor Marina', 'Thea Foss Waterway, Tacoma'],
    ['Foss Landing Marina', 'Foss Landing, Tacoma'],
    ['Gig Harbor Marina', 'Gig Harbor'],
    ['Home Port Marina (Brinnon)', 'Brinnon Home Port'],
    ['Hood Canal Marina', 'Union'],
    ['Islands Marine Center', 'Fisherman Bay, Lopez Island'],
    ['Narrows Marina', 'Tacoma Narrows Marina'],
    ['Oak Harbor Marina', 'Oak Harbor', 'Oak Harbor Marina ramp'],
    ['Oakland Bay Marina', 'Shelton'],
    ['Peninsula Yacht Basin', 'Gig Harbor Peninsula Yacht Basin'],
    ['Pleasant Harbor Marina', 'Brinnon Pleasant Harbor Marina'],
    ['Point Defiance Boathouse Marina', 'Point Defiance, Tacoma'],
    ['Port Hadlock Marina', 'Port Hadlock'],
    ['Port Ludlow Marina', 'Port Ludlow'],
    ['Roche Harbor Marina', 'Roche Harbor, San Juan Island'],
    ['Rosario Resort Marina', 'Rosario, Orcas Island'],
    ['Semiahmoo Marina', 'Semiahmoo'],
    ['Skyline Marine Center', 'Skyline Marina, Anacortes']
  ])
];

export const riverDeparturePorts = [
  ...sites('OR', 'https://fredsmarina.com/', [
    ["Fred's Marina", 'Freds Marina', 'Fred’s Marina']
  ]),
  ...sites('OR', 'https://www.orcity.org/facilities/facility/details/Sportcraft-Boat-Ramp-24', [
    ['Sportcraft Boat Ramp (Oregon City)', 'Sportcraft Boat Ramp', 'Sportcraft Landing', 'Oregon City Sportcraft Landing']
  ]),
  ...sites('OR', 'https://www.oregonmetro.gov/places/chinook-landing-marine-park', [
    ['Chinook Landing Marine Park (Fairview)', 'Chinook Landing Marine Park', 'Fairview Chinook Landing']
  ]),
  ...sites('WA', 'https://portofkalama.com/marina/', [
    ['Port of Kalama Marina', 'Kalama Marina', 'Port of Kalama Boat Launch']
  ])
];

export const tripDeparturePorts = [...saltwaterPorts, ...riverDeparturePorts, ...oregonTownDepartures.filter(port => port !== charleston)];
