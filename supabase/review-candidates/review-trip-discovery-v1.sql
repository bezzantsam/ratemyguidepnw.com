-- Install after review-booking-features-v1 and review-trip-details-v2.
-- Keep place IDs durable. An operator catalog refresh can deactivate an old
-- ID for new writes and discovery while preserving the author's stored value.
CREATE TABLE rmg_private.review_trip_discovery_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rmg_private.review_trip_discovery_control_v1 DEFAULT VALUES;
CREATE TABLE rmg_private.review_trip_places_v1 (
 id text PRIMARY KEY,
 state text NOT NULL CHECK(state IN ('OR','WA')),
 name text NOT NULL,
 is_named_water boolean NOT NULL,
 active boolean NOT NULL DEFAULT true
);
CREATE TABLE rmg_private.review_trip_ports_v1 (
 state text NOT NULL CHECK(state IN ('OR','WA')),
 match_name text NOT NULL,
 name text NOT NULL,
 PRIMARY KEY(state,match_name)
);
CREATE TABLE rmg_private.review_trip_species_v1 (name text PRIMARY KEY);

ALTER TABLE rmg_private.review_trip_discovery_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.review_trip_places_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.review_trip_ports_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE rmg_private.review_trip_species_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rmg_private.review_trip_discovery_control_v1,rmg_private.review_trip_places_v1,
 rmg_private.review_trip_ports_v1,rmg_private.review_trip_species_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Canonical IDs, labels and state from catalog 6e43601. Port aliases are accepted
-- only when they identify one canonical port within the same state.
INSERT INTO rmg_private.review_trip_places_v1(id,state,name,is_named_water) VALUES
 ('or-alsea-bay','OR','Alsea Bay',true),
 ('or-alsea-river','OR','Alsea River',true),
 ('or-buoy-10','OR','Buoy 10',true),
 ('or-chetco-river','OR','Chetco River',true),
 ('or-clackamas-river','OR','Clackamas River',true),
 ('or-columbia-river','OR','Columbia River',true),
 ('or-columbia-river-estuary','OR','Columbia River estuary',true),
 ('or-cook-creek-nehalem','OR','Cook Creek (Nehalem River)',true),
 ('or-coos-bay','OR','Coos Bay',true),
 ('or-coos-river','OR','Coos River',true),
 ('or-coquille-river','OR','Coquille River',true),
 ('or-crane-prairie-reservoir','OR','Crane Prairie Reservoir',true),
 ('or-crooked-river','OR','Crooked River',true),
 ('or-deschutes-river','OR','Deschutes River',true),
 ('or-east-lake','OR','East Lake',true),
 ('or-elk-river','OR','Elk River',true),
 ('or-fall-river','OR','Fall River',true),
 ('or-grande-ronde-river','OR','Grande Ronde River',true),
 ('or-john-day-river','OR','John Day River',true),
 ('or-kilchis-river','OR','Kilchis River',true),
 ('or-klamath-river','OR','Klamath River',true),
 ('or-lake-billy-chinook','OR','Lake Billy Chinook',true),
 ('or-lake-creek-siuslaw-river','OR','Lake Creek (Siuslaw River)',true),
 ('or-lower-columbia-river','OR','Lower Columbia River',true),
 ('or-lower-deschutes-river','OR','Lower Deschutes River',true),
 ('or-mckenzie-river','OR','McKenzie River',true),
 ('or-middle-fork-willamette-river','OR','Middle Fork Willamette River',true),
 ('or-multnomah-channel','OR','Multnomah Channel',true),
 ('or-nehalem-bay','OR','Nehalem Bay',true),
 ('or-nehalem-river','OR','Nehalem River',true),
 ('or-nestucca-bay','OR','Nestucca Bay',true),
 ('or-nestucca-river','OR','Nestucca River',true),
 ('or-north-santiam-river','OR','North Santiam River',true),
 ('or-north-umpqua-river','OR','North Umpqua River',true),
 ('or-owyhee-river','OR','Owyhee River',true),
 ('or-pacific-ocean','OR','Pacific Ocean',true),
 ('or-rogue-river','OR','Rogue River',true),
 ('or-sandy-river','OR','Sandy River',true),
 ('or-santiam-river','OR','Santiam River',true),
 ('or-siletz-river','OR','Siletz River',true),
 ('or-siuslaw-river','OR','Siuslaw River',true),
 ('or-siuslaw-river-estuary','OR','Siuslaw River estuary',true),
 ('or-sixes-river','OR','Sixes River',true),
 ('or-smith-river-umpqua-basin','OR','Smith River (Umpqua basin)',true),
 ('or-snake-river','OR','Snake River',true),
 ('or-south-fork-coquille-river','OR','South Fork Coquille River',true),
 ('or-south-umpqua-river','OR','South Umpqua River',true),
 ('or-three-creeks-lake','OR','Three Creeks Lake',true),
 ('or-tillamook-bay','OR','Tillamook Bay',true),
 ('or-trask-river','OR','Trask River',true),
 ('or-umpqua-river','OR','Umpqua River',true),
 ('or-umpqua-river-estuary','OR','Umpqua River estuary',true),
 ('or-upper-klamath-lake','OR','Upper Klamath Lake',true),
 ('or-wallowa-river','OR','Wallowa River',true),
 ('or-willamette-river','OR','Willamette River',true),
 ('or-williamson-river','OR','Williamson River',true),
 ('or-wilson-river','OR','Wilson River',true),
 ('or-winchester-bay','OR','Winchester Bay',true),
 ('or-yaquina-river','OR','Yaquina River',true),
 ('wa-alder-lake','WA','Alder Lake',true),
 ('wa-american-lake','WA','American Lake',true),
 ('wa-baker-lake','WA','Baker Lake',true),
 ('wa-banks-lake','WA','Banks Lake',true),
 ('wa-billy-clapp-lake','WA','Billy Clapp Lake',true),
 ('wa-bogachiel-river','WA','Bogachiel River',true),
 ('wa-boundary-reservoir','WA','Boundary Reservoir',true),
 ('wa-box-canyon-reservoir','WA','Box Canyon Reservoir',true),
 ('wa-brewster-pool','WA','Brewster Pool',true),
 ('wa-bumping-lake','WA','Bumping Lake',true),
 ('wa-buoy-10','WA','Buoy 10',true),
 ('wa-calawah-river','WA','Calawah River',true),
 ('wa-cascade-river','WA','Cascade River',true),
 ('wa-cedar-river-lake-washington','WA','Cedar River (Lake Washington)',true),
 ('wa-chehalis-river','WA','Chehalis River',true),
 ('wa-chelan-river','WA','Chelan River',true),
 ('wa-cle-elum-lake','WA','Cle Elum Lake',true),
 ('wa-columbia-river','WA','Columbia River',true),
 ('wa-columbia-river-estuary','WA','Columbia River estuary',true),
 ('wa-cook-creek-quinault','WA','Cook Creek (Quinault Reservation)',true),
 ('wa-cowlitz-river','WA','Cowlitz River',true),
 ('wa-curlew-lake','WA','Curlew Lake',true),
 ('wa-deer-lake-stevens-county','WA','Deer Lake (Stevens County)',true),
 ('wa-deschutes-river','WA','Deschutes River',true),
 ('wa-dosewallips-river','WA','Dosewallips River',true),
 ('wa-drano-lake','WA','Drano Lake',true),
 ('wa-dry-falls-lake','WA','Dry Falls Lake',true),
 ('wa-duckabush-river','WA','Duckabush River',true),
 ('wa-dungeness-river','WA','Dungeness River',true),
 ('wa-dusty-lake-grant-county','WA','Dusty Lake (Grant County)',true),
 ('wa-duwamish-river','WA','Duwamish River',true),
 ('wa-east-fork-lewis-river','WA','East Fork Lewis River',true),
 ('wa-elwha-river','WA','Elwha River',true),
 ('wa-entiat-river','WA','Entiat River',true),
 ('wa-evergreen-reservoir','WA','Evergreen Reservoir',true),
 ('wa-grande-ronde-river','WA','Grande Ronde River',true),
 ('wa-grays-harbor','WA','Grays Harbor',true),
 ('wa-green-river-duwamish-basin','WA','Green River (Duwamish basin)',true),
 ('wa-grimes-lake','WA','Grimes Lake',true),
 ('wa-hanford-reach','WA','Hanford Reach',true),
 ('wa-hoh-river','WA','Hoh River',true),
 ('wa-humptulips-river','WA','Humptulips River',true),
 ('wa-icicle-creek','WA','Icicle Creek',true),
 ('wa-kachess-lake','WA','Kachess Lake',true),
 ('wa-kalama-river','WA','Kalama River',true),
 ('wa-keechelus-lake','WA','Keechelus Lake',true),
 ('wa-kettle-river','WA','Kettle River',true),
 ('wa-klickitat-river','WA','Klickitat River',true),
 ('wa-klickitat-river-mouth','WA','Klickitat River mouth',true),
 ('wa-lake-cavanaugh','WA','Lake Cavanaugh',true),
 ('wa-lake-chelan','WA','Lake Chelan',true),
 ('wa-lake-crescent','WA','Lake Crescent',true),
 ('wa-lake-cushman','WA','Lake Cushman',true),
 ('wa-lake-entiat','WA','Lake Entiat',true),
 ('wa-lake-lenore','WA','Lake Lenore',true),
 ('wa-lake-merwin','WA','Lake Merwin',true),
 ('wa-lake-ozette','WA','Lake Ozette',true),
 ('wa-lake-pateros','WA','Lake Pateros',true),
 ('wa-lake-quinault','WA','Lake Quinault',true),
 ('wa-lake-roosevelt','WA','Lake Roosevelt',true),
 ('wa-lake-sammamish','WA','Lake Sammamish',true),
 ('wa-lake-shannon','WA','Lake Shannon',true),
 ('wa-lake-spokane','WA','Lake Spokane',true),
 ('wa-lake-stevens','WA','Lake Stevens',true),
 ('wa-lake-tapps','WA','Lake Tapps',true),
 ('wa-lake-umatilla','WA','Lake Umatilla',true),
 ('wa-lake-union','WA','Lake Union',true),
 ('wa-lake-wallula','WA','Lake Wallula',true),
 ('wa-lake-washington','WA','Lake Washington',true),
 ('wa-lake-wenatchee','WA','Lake Wenatchee',true),
 ('wa-lake-whatcom','WA','Lake Whatcom',true),
 ('wa-lewis-river','WA','Lewis River',true),
 ('wa-loon-lake-stevens-county','WA','Loon Lake (Stevens County)',true),
 ('wa-lower-columbia-river','WA','Lower Columbia River',true),
 ('wa-mason-lake-mason-county','WA','Mason Lake (Mason County)',true),
 ('wa-mayfield-lake','WA','Mayfield Lake',true),
 ('wa-medical-lake','WA','Medical Lake',true),
 ('wa-methow-river','WA','Methow River',true),
 ('wa-moses-lake','WA','Moses Lake',true),
 ('wa-naches-river','WA','Naches River',true),
 ('wa-naselle-river','WA','Naselle River',true),
 ('wa-newman-lake','WA','Newman Lake',true),
 ('wa-nisqually-river','WA','Nisqually River',true),
 ('wa-nooksack-river','WA','Nooksack River',true),
 ('wa-okanogan-river','WA','Okanogan River',true),
 ('wa-olympic-peninsula','WA','Olympic Peninsula',false),
 ('wa-osoyoos-lake','WA','Osoyoos Lake',true),
 ('wa-pacific-ocean','WA','Pacific Ocean',true),
 ('wa-palmer-lake-okanogan-county','WA','Palmer Lake (Okanogan County)',true),
 ('wa-palouse-river','WA','Palouse River',true),
 ('wa-pend-oreille-river','WA','Pend Oreille River',true),
 ('wa-potholes-reservoir','WA','Potholes Reservoir',true),
 ('wa-puget-sound','WA','Puget Sound',true),
 ('wa-puyallup-river','WA','Puyallup River',true),
 ('wa-queets-river','WA','Queets River',true),
 ('wa-queets-river-quinault-reservation','WA','Queets River (Quinault Reservation)',true),
 ('wa-quillayute-river','WA','Quillayute River',true),
 ('wa-quinault-reservation','WA','Quinault Reservation',false),
 ('wa-quinault-river','WA','Quinault River',true),
 ('wa-quinault-river-quinault-reservation','WA','Quinault River (Quinault Reservation)',true),
 ('wa-riffe-lake','WA','Riffe Lake',true),
 ('wa-rimrock-lake','WA','Rimrock Lake',true),
 ('wa-rock-lake-whitman-county','WA','Rock Lake (Whitman County)',true),
 ('wa-ross-lake','WA','Ross Lake',true),
 ('wa-rufus-woods-lake','WA','Rufus Woods Lake',true),
 ('wa-sammamish-river','WA','Sammamish River',true),
 ('wa-sanpoil-river','WA','Sanpoil River',true),
 ('wa-satsop-river','WA','Satsop River',true),
 ('wa-sauk-river','WA','Sauk River',true),
 ('wa-silver-lake-cowlitz-county','WA','Silver Lake (Cowlitz County)',true),
 ('wa-skagit-river','WA','Skagit River',true),
 ('wa-skokomish-river','WA','Skokomish River',true),
 ('wa-skookumchuck-river','WA','Skookumchuck River',true),
 ('wa-skykomish-river','WA','Skykomish River',true),
 ('wa-snake-river','WA','Snake River',true),
 ('wa-snohomish-river','WA','Snohomish River',true),
 ('wa-snoqualmie-river','WA','Snoqualmie River',true),
 ('wa-sol-duc-river','WA','Sol Duc River',true),
 ('wa-southwest-washington','WA','Southwest Washington',false),
 ('wa-spada-lake','WA','Spada Lake',true),
 ('wa-spokane-river','WA','Spokane River',true),
 ('wa-sprague-lake','WA','Sprague Lake',true),
 ('wa-stillaguamish-river','WA','Stillaguamish River',true),
 ('wa-strait-of-juan-de-fuca','WA','Strait of Juan de Fuca',true),
 ('wa-suiattle-river','WA','Suiattle River',true),
 ('wa-sullivan-lake','WA','Sullivan Lake',true),
 ('wa-swift-reservoir','WA','Swift Reservoir',true),
 ('wa-toutle-river','WA','Toutle River',true),
 ('wa-tucannon-river','WA','Tucannon River',true),
 ('wa-vancouver-lake','WA','Vancouver Lake',true),
 ('wa-walla-walla-river','WA','Walla Walla River',true),
 ('wa-washougal-river','WA','Washougal River',true),
 ('wa-wenatchee-river','WA','Wenatchee River',true),
 ('wa-white-salmon-river','WA','White Salmon River',true),
 ('wa-willapa-river','WA','Willapa River',true),
 ('wa-wind-river','WA','Wind River',true),
 ('wa-wynoochee-lake','WA','Wynoochee Lake',true),
 ('wa-wynoochee-river','WA','Wynoochee River',true),
 ('wa-yakima-river','WA','Yakima River',true),
 ('wa-yale-reservoir','WA','Yale Reservoir',true);

INSERT INTO rmg_private.review_trip_ports_v1(state,match_name,name) VALUES
 ('OR','alsea bay','Waldport'),
 ('OR','astoria','Astoria'),
 ('OR','astoria east mooring basin','Astoria East Mooring Basin'),
 ('OR','astoria west mooring basin','Astoria West Mooring Basin'),
 ('OR','bandon','Bandon'),
 ('OR','brighton','Brighton Marina'),
 ('OR','brighton marina','Brighton Marina'),
 ('OR','brookings','Brookings'),
 ('OR','bullards beach','Bullards Beach State Park boat ramp'),
 ('OR','bullards beach state park boat ramp','Bullards Beach State Park boat ramp'),
 ('OR','california street boat ramp (north bend)','California Street boat ramp (North Bend)'),
 ('OR','cannon beach','Cannon Beach'),
 ('OR','cape kiwanda','Cape Kiwanda (Pacific City dory launch)'),
 ('OR','cape kiwanda (pacific city dory launch)','Cape Kiwanda (Pacific City dory launch)'),
 ('OR','cape kiwanda and pacific city','Cape Kiwanda (Pacific City dory launch)'),
 ('OR','cartwright park boat ramp','Cartwright Park boat ramp'),
 ('OR','charleston','Charleston'),
 ('OR','charleston boat basin','Charleston'),
 ('OR','charleston marina','Charleston'),
 ('OR','chetco river mouth','Brookings'),
 ('OR','clatsop beaches','Gearhart Beach north to Astoria'),
 ('OR','coos bay blm boat ramp','North Spit boat ramp (Coos Bay)'),
 ('OR','coquille river mouth','Bandon'),
 ('OR','coyote rock marina','Coyote Rock Marina'),
 ('OR','depoe bay','Depoe Bay'),
 ('OR','depoe bay harbor','Depoe Bay'),
 ('OR','east mooring basin','Astoria East Mooring Basin'),
 ('OR','embarcadero marina (newport)','Embarcadero Marina (Newport)'),
 ('OR','empire boat ramp (coos bay)','Empire boat ramp (Coos Bay)'),
 ('OR','empire boat ramp and pier','Empire boat ramp (Coos Bay)'),
 ('OR','florence','Florence'),
 ('OR','garibaldi','Garibaldi'),
 ('OR','garibaldi boat basin','Garibaldi'),
 ('OR','gearhart beach','Gearhart Beach north to Astoria'),
 ('OR','gearhart beach north to astoria','Gearhart Beach north to Astoria'),
 ('OR','gold beach','Gold Beach'),
 ('OR','hammond','Hammond Marina'),
 ('OR','hammond marina','Hammond Marina'),
 ('OR','jetty fishery','Jetty Fishery'),
 ('OR','knight park boat launch','Knight Park boat launch'),
 ('OR','lincoln city','Siletz Bay'),
 ('OR','lower coquille','Bullards Beach State Park boat ramp'),
 ('OR','memaloose boat ramp','Memaloose Point boat launch'),
 ('OR','memaloose point boat launch','Memaloose Point boat launch'),
 ('OR','nehalem bay','Nehalem Bay'),
 ('OR','nehalem bay county boat ramp','Nehalem Bay County boat ramp'),
 ('OR','nehalem bay state park','Nehalem Bay State Park boat ramp'),
 ('OR','nehalem bay state park boat ramp','Nehalem Bay State Park boat ramp'),
 ('OR','nehalem jetty fishery','Jetty Fishery'),
 ('OR','nestucca bay','Pacific City boat ramp (Nestucca River)'),
 ('OR','netarts bay','Netarts Bay'),
 ('OR','netarts boat basin','Netarts Landing'),
 ('OR','netarts landing','Netarts Landing'),
 ('OR','newport','Newport'),
 ('OR','newport embarcadero','Embarcadero Marina (Newport)'),
 ('OR','newport south beach marina','South Beach Marina (Newport)'),
 ('OR','north bend boat ramp','California Street boat ramp (North Bend)'),
 ('OR','north spit boat ramp (coos bay)','North Spit boat ramp (Coos Bay)'),
 ('OR','pacific city','Cape Kiwanda (Pacific City dory launch)'),
 ('OR','pacific city boat ramp (nestucca river)','Pacific City boat ramp (Nestucca River)'),
 ('OR','port of alsea','Waldport'),
 ('OR','port of astoria','Astoria'),
 ('OR','port of bandon','Bandon'),
 ('OR','port of brookings harbor','Brookings'),
 ('OR','port of garibaldi','Garibaldi'),
 ('OR','port of gold beach','Gold Beach'),
 ('OR','port of newport','Newport'),
 ('OR','port of port orford','Port Orford'),
 ('OR','port of siuslaw','Florence'),
 ('OR','port orford','Port Orford'),
 ('OR','quatat marine park','Quatat Marine Park'),
 ('OR','rogue river mouth','Gold Beach'),
 ('OR','salmon harbor marina','Winchester Bay'),
 ('OR','salmon river estuary','Salmon River mouth'),
 ('OR','salmon river knight park','Knight Park boat launch'),
 ('OR','salmon river mouth','Salmon River mouth'),
 ('OR','sand lake estuary','Whalen Island boat launch'),
 ('OR','sawyer''s landing','Sawyer''s Landing'),
 ('OR','seaside cartwright park','Cartwright Park boat ramp'),
 ('OR','seaside quatat park','Quatat Marine Park'),
 ('OR','siletz bay','Siletz Bay'),
 ('OR','siletz river coyote rock','Coyote Rock Marina'),
 ('OR','siuslaw river mouth','Florence'),
 ('OR','skipanon river','Warrenton Marina'),
 ('OR','south beach marina (newport)','South Beach Marina (Newport)'),
 ('OR','sunset bay','Sunset Bay'),
 ('OR','sunset bay state park','Sunset Bay'),
 ('OR','sunset drive boat launch','Pacific City boat ramp (Nestucca River)'),
 ('OR','three rocks road','Knight Park boat launch'),
 ('OR','tideland road ramp','Nehalem Bay County boat ramp'),
 ('OR','tillamook bay','Garibaldi'),
 ('OR','umpqua river mouth','Winchester Bay'),
 ('OR','waldport','Waldport'),
 ('OR','warrenton','Warrenton Marina'),
 ('OR','warrenton marina','Warrenton Marina'),
 ('OR','west mooring basin','Astoria West Mooring Basin'),
 ('OR','whalen island boat launch','Whalen Island boat launch'),
 ('OR','wheeler','Wheeler Marina'),
 ('OR','wheeler city ramp','Wheeler Waterfront Park boat launch'),
 ('OR','wheeler marina','Wheeler Marina'),
 ('OR','wheeler waterfront park boat launch','Wheeler Waterfront Park boat launch'),
 ('OR','winchester bay','Winchester Bay'),
 ('OR','yaquina bay','Newport'),
 ('OR','yaquina bay boat lift','Sawyer''s Landing'),
 ('WA','10th street boat launch (everett)','10th Street boat launch (Everett)'),
 ('WA','28th street landing (hoquiam)','28th Street Landing (Hoquiam)'),
 ('WA','28th street ramp','28th Street Landing (Hoquiam)'),
 ('WA','aberdeen','28th Street Landing (Hoquiam)'),
 ('WA','albert jensen and sons boatyard','Jensen''s Marina'),
 ('WA','alderbrook resort marina','Alderbrook Resort Marina'),
 ('WA','alderbrook, hood canal','Alderbrook Resort Marina'),
 ('WA','allyn','Allyn Waterfront Park'),
 ('WA','allyn waterfront park','Allyn Waterfront Park'),
 ('WA','anacortes','Cap Sante Marina'),
 ('WA','bainbridge island','Eagle Harbor Marina'),
 ('WA','bay center','Bay Center Marina'),
 ('WA','bay center marina','Bay Center Marina'),
 ('WA','belfair','Belfair'),
 ('WA','bell harbor marina','Bell Harbor Marina'),
 ('WA','bell harbor, seattle','Bell Harbor Marina'),
 ('WA','bellingham','Squalicum Harbor'),
 ('WA','birch bay','Birch Bay State Park boat ramp'),
 ('WA','birch bay state park boat ramp','Birch Bay State Park boat ramp'),
 ('WA','blaine','Blaine Harbor'),
 ('WA','blaine harbor','Blaine Harbor'),
 ('WA','blaine harbor ramp','Blaine Harbor'),
 ('WA','breakwater marina','Breakwater Marina'),
 ('WA','breakwater, tacoma','Breakwater Marina'),
 ('WA','bremerton','Bremerton Marina'),
 ('WA','bremerton marina','Bremerton Marina'),
 ('WA','brinnon home port','Home Port Marina (Brinnon)'),
 ('WA','brinnon pleasant harbor marina','Pleasant Harbor Marina'),
 ('WA','brownsville marina','Brownsville Marina'),
 ('WA','camano island maple grove','Maple Grove boat ramp'),
 ('WA','camano island state park','Camano Island State Park boat ramp'),
 ('WA','camano island state park boat ramp','Camano Island State Park boat ramp'),
 ('WA','cap sante marina','Cap Sante Marina'),
 ('WA','cape george marina','Cape George Marina'),
 ('WA','cape george ramp','Cape George Marina'),
 ('WA','chinook','Port of Chinook'),
 ('WA','chinook landing marina (tacoma)','Chinook Landing Marina (Tacoma)'),
 ('WA','chinook landing, commencement bay','Chinook Landing Marina (Tacoma)'),
 ('WA','clallam bay','Clallam Bay'),
 ('WA','cornet bay','Cornet Bay boat ramp'),
 ('WA','cornet bay boat ramp','Cornet Bay boat ramp'),
 ('WA','coupeville','Coupeville Wharf'),
 ('WA','coupeville wharf','Coupeville Wharf'),
 ('WA','deception pass state park','Cornet Bay boat ramp'),
 ('WA','deer harbor marina','Deer Harbor Marina'),
 ('WA','deer harbor, orcas island','Deer Harbor Marina'),
 ('WA','delin docks','Delin Docks'),
 ('WA','delin docks, tacoma','Delin Docks'),
 ('WA','des moines','Des Moines Marina'),
 ('WA','des moines marina','Des Moines Marina'),
 ('WA','discovery bay','Gardiner boat ramp'),
 ('WA','dock street marina','Dock Street Marina'),
 ('WA','dock street, tacoma','Dock Street Marina'),
 ('WA','dockton park marina','Dockton Park Marina'),
 ('WA','don armeni boat ramp','Don Armeni boat ramp'),
 ('WA','eagle harbor marina','Eagle Harbor Marina'),
 ('WA','eddie vine boat ramp','Shilshole boat ramp'),
 ('WA','ediz hook boat ramp','Ediz Hook boat ramp'),
 ('WA','edmonds boat sling','Edmonds Marina'),
 ('WA','edmonds marina','Edmonds Marina'),
 ('WA','elliott bay marina','Elliott Bay Marina'),
 ('WA','elliott bay, seattle','Elliott Bay Marina'),
 ('WA','everett 10th street ramp','10th Street boat launch (Everett)'),
 ('WA','everett marina','Port of Everett Marina'),
 ('WA','fairhaven boat ramp','Fairhaven boat ramp'),
 ('WA','fairhaven, bellingham','Fairhaven boat ramp'),
 ('WA','fiddlehead marina','Fiddlehead Marina'),
 ('WA','fiddlehead, olympia','Fiddlehead Marina'),
 ('WA','fisherman bay, lopez island','Islands Marine Center'),
 ('WA','fort casey','Fort Casey State Park boat ramp'),
 ('WA','fort casey state park boat ramp','Fort Casey State Park boat ramp'),
 ('WA','fort flagler','Fort Flagler State Park boat ramp'),
 ('WA','fort flagler state park boat ramp','Fort Flagler State Park boat ramp'),
 ('WA','foss harbor marina','Foss Harbor Marina'),
 ('WA','foss landing marina','Foss Landing Marina'),
 ('WA','foss landing, tacoma','Foss Landing Marina'),
 ('WA','freshwater bay boat ramp','Freshwater Bay County Park'),
 ('WA','freshwater bay county park','Freshwater Bay County Park'),
 ('WA','friday harbor','Friday Harbor Marina'),
 ('WA','friday harbor marina','Friday Harbor Marina'),
 ('WA','gardiner boat ramp','Gardiner boat ramp'),
 ('WA','gig harbor','Gig Harbor Marina'),
 ('WA','gig harbor marina','Gig Harbor Marina'),
 ('WA','gig harbor peninsula yacht basin','Peninsula Yacht Basin'),
 ('WA','harbor island marina','Harbor Island Marina'),
 ('WA','harbor island, seattle','Harbor Island Marina'),
 ('WA','herb beck marina','Herb Beck Marina'),
 ('WA','home port marina (brinnon)','Home Port Marina (Brinnon)'),
 ('WA','hood canal marina','Hood Canal Marina'),
 ('WA','hoodsport','Hoodsport Public Dock'),
 ('WA','hoodsport public dock','Hoodsport Public Dock'),
 ('WA','hoquiam','28th Street Landing (Hoquiam)'),
 ('WA','illahee','Illahee'),
 ('WA','ilwaco','Port of Ilwaco'),
 ('WA','ilwaco marina','Port of Ilwaco'),
 ('WA','islands marine center','Islands Marine Center'),
 ('WA','jackson beach boat launch','Jackson Beach boat launch'),
 ('WA','jackson beach, friday harbor','Jackson Beach boat launch'),
 ('WA','jensen''s marina','Jensen''s Marina'),
 ('WA','john wayne marina','John Wayne Marina'),
 ('WA','johns river','Johns River boat launch'),
 ('WA','johns river boat launch','Johns River boat launch'),
 ('WA','kayak point boat ramp','Kayak Point boat ramp'),
 ('WA','kayak point county park','Kayak Point boat ramp'),
 ('WA','keyport','Keyport Marina'),
 ('WA','keyport marina','Keyport Marina'),
 ('WA','kingston marina','Kingston Marina'),
 ('WA','kingston ramp','Kingston Marina'),
 ('WA','la conner','La Conner Marina'),
 ('WA','la conner marina','La Conner Marina'),
 ('WA','la push','La Push'),
 ('WA','langley','South Whidbey Harbor'),
 ('WA','makah marina','Neah Bay'),
 ('WA','manchester','Manchester boat launch'),
 ('WA','manchester boat launch','Manchester boat launch'),
 ('WA','maple grove boat ramp','Maple Grove boat ramp'),
 ('WA','misery point boat launch','Seabeck boat ramp'),
 ('WA','mukilteo','Mukilteo boat launch'),
 ('WA','mukilteo boat launch','Mukilteo boat launch'),
 ('WA','nahcotta','Nahcotta'),
 ('WA','nahcotta boat basin','Nahcotta'),
 ('WA','narrows marina','Narrows Marina'),
 ('WA','neah bay','Neah Bay'),
 ('WA','oak harbor','Oak Harbor Marina'),
 ('WA','oak harbor marina','Oak Harbor Marina'),
 ('WA','oak harbor marina ramp','Oak Harbor Marina'),
 ('WA','oakland bay marina','Oakland Bay Marina'),
 ('WA','ocean shores','Ocean Shores'),
 ('WA','ocean shores marina','Ocean Shores'),
 ('WA','olympia','Swantown Marina'),
 ('WA','peninsula yacht basin','Peninsula Yacht Basin'),
 ('WA','pillar point boat launch','Pillar Point Recreation Area'),
 ('WA','pillar point recreation area','Pillar Point Recreation Area'),
 ('WA','pleasant harbor marina','Pleasant Harbor Marina'),
 ('WA','point defiance boathouse marina','Point Defiance Boathouse Marina'),
 ('WA','point defiance, tacoma','Point Defiance Boathouse Marina'),
 ('WA','point hudson marina','Point Hudson Marina'),
 ('WA','point roberts','Point Roberts Marina'),
 ('WA','point roberts marina','Point Roberts Marina'),
 ('WA','port angeles','Port Angeles Boat Haven'),
 ('WA','port angeles boat haven','Port Angeles Boat Haven'),
 ('WA','port angeles ediz hook','Ediz Hook boat ramp'),
 ('WA','port angeles west ramp','Port Angeles Boat Haven'),
 ('WA','port hadlock','Port Hadlock Marina'),
 ('WA','port hadlock marina','Port Hadlock Marina'),
 ('WA','port ludlow','Port Ludlow Marina'),
 ('WA','port ludlow marina','Port Ludlow Marina'),
 ('WA','port of allyn','Allyn Waterfront Park'),
 ('WA','port of allyn belfair','Belfair'),
 ('WA','port of anacortes','Cap Sante Marina'),
 ('WA','port of brownsville','Brownsville Marina'),
 ('WA','port of chinook','Port of Chinook'),
 ('WA','port of edmonds','Edmonds Marina'),
 ('WA','port of everett marina','Port of Everett Marina'),
 ('WA','port of friday harbor','Friday Harbor Marina'),
 ('WA','port of illahee','Illahee'),
 ('WA','port of ilwaco','Port of Ilwaco'),
 ('WA','port of kingston','Kingston Marina'),
 ('WA','port of manchester','Manchester boat launch'),
 ('WA','port of neah bay','Neah Bay'),
 ('WA','port of olympia','Swantown Marina'),
 ('WA','port of peninsula','Nahcotta'),
 ('WA','port of poulsbo','Poulsbo Marina'),
 ('WA','port of silverdale','Silverdale Waterfront Park'),
 ('WA','port of skagit','La Conner Marina'),
 ('WA','port of south whidbey','South Whidbey Harbor'),
 ('WA','port orchard','Port Orchard Marina'),
 ('WA','port orchard marina','Port Orchard Marina'),
 ('WA','port townsend','Port Townsend Boat Haven'),
 ('WA','port townsend boat haven','Port Townsend Boat Haven'),
 ('WA','port townsend point hudson','Point Hudson Marina'),
 ('WA','port townsend ramp','Port Townsend Boat Haven'),
 ('WA','poulsbo','Poulsbo Marina'),
 ('WA','poulsbo marina','Poulsbo Marina'),
 ('WA','quartermaster harbor','Dockton Park Marina'),
 ('WA','quilcene','Herb Beck Marina'),
 ('WA','quilcene boat haven','Herb Beck Marina'),
 ('WA','quileute harbor marina','La Push'),
 ('WA','quillayute river mouth','La Push'),
 ('WA','raymond','Raymond'),
 ('WA','raymond waterfront','Raymond'),
 ('WA','redondo beach boat ramp','Redondo Beach boat ramp'),
 ('WA','redondo, des moines','Redondo Beach boat ramp'),
 ('WA','roche harbor marina','Roche Harbor Marina'),
 ('WA','roche harbor, san juan island','Roche Harbor Marina'),
 ('WA','rosario resort marina','Rosario Resort Marina'),
 ('WA','rosario, orcas island','Rosario Resort Marina'),
 ('WA','salsbury point boat ramp','Salsbury Point boat ramp'),
 ('WA','salsbury point county park','Salsbury Point boat ramp'),
 ('WA','seabeck boat ramp','Seabeck boat ramp'),
 ('WA','sekiu','Sekiu'),
 ('WA','semiahmoo','Semiahmoo Marina'),
 ('WA','semiahmoo marina','Semiahmoo Marina'),
 ('WA','sequim','John Wayne Marina'),
 ('WA','sequim bay','John Wayne Marina'),
 ('WA','shelton','Oakland Bay Marina'),
 ('WA','shilshole bay marina','Shilshole Bay Marina'),
 ('WA','shilshole boat ramp','Shilshole boat ramp'),
 ('WA','shilshole marina, seattle','Shilshole Bay Marina'),
 ('WA','silverdale','Silverdale Waterfront Park'),
 ('WA','silverdale waterfront park','Silverdale Waterfront Park'),
 ('WA','skyline marina, anacortes','Skyline Marine Center'),
 ('WA','skyline marine center','Skyline Marine Center'),
 ('WA','snow creek','Snow Creek hand launch'),
 ('WA','snow creek hand launch','Snow Creek hand launch'),
 ('WA','south bend','South Bend boat ramp'),
 ('WA','south bend boat ramp','South Bend boat ramp'),
 ('WA','south whidbey harbor','South Whidbey Harbor'),
 ('WA','squalicum harbor','Squalicum Harbor'),
 ('WA','squalicum harbor ramp','Squalicum Harbor'),
 ('WA','swantown marina','Swantown Marina'),
 ('WA','swinomish channel','Swinomish Channel boat ramp'),
 ('WA','swinomish channel boat ramp','Swinomish Channel boat ramp'),
 ('WA','tacoma narrows marina','Narrows Marina'),
 ('WA','thea foss waterway, tacoma','Foss Harbor Marina'),
 ('WA','tokeland','Tokeland Marina'),
 ('WA','tokeland marina','Tokeland Marina'),
 ('WA','triton cove','Triton Cove State Park boat ramp'),
 ('WA','triton cove state park boat ramp','Triton Cove State Park boat ramp'),
 ('WA','twanoh','Twanoh State Park boat ramp'),
 ('WA','twanoh state park boat ramp','Twanoh State Park boat ramp'),
 ('WA','union','Hood Canal Marina'),
 ('WA','vashon island','Dockton Park Marina'),
 ('WA','washington park boat ramp (anacortes)','Washington Park boat ramp (Anacortes)'),
 ('WA','washington park ramp','Washington Park boat ramp (Anacortes)'),
 ('WA','west seattle don armeni','Don Armeni boat ramp'),
 ('WA','westport','Westport Marina'),
 ('WA','westport boat basin','Westport Marina'),
 ('WA','westport marina','Westport Marina');

INSERT INTO rmg_private.review_trip_species_v1(name) VALUES
 ('Albacore tuna'),
 ('American shad'),
 ('Bass'),
 ('Bluegill'),
 ('Brook trout'),
 ('Brown trout'),
 ('Bull trout'),
 ('Burbot'),
 ('Cabezon'),
 ('Carp'),
 ('Catfish'),
 ('Channel catfish'),
 ('Chinook Salmon'),
 ('Chum Salmon'),
 ('Clamming'),
 ('Coho Salmon'),
 ('Crabbing'),
 ('Crappie'),
 ('Cutthroat trout'),
 ('Dungeness crab'),
 ('Flatfish'),
 ('Flounder'),
 ('Greenling'),
 ('Halibut'),
 ('Hybrid striped bass'),
 ('Kelp greenling'),
 ('Kokanee'),
 ('Lake trout'),
 ('Largemouth bass'),
 ('Lingcod'),
 ('Pacific cod'),
 ('Panfish'),
 ('Perch'),
 ('Pink Salmon'),
 ('Rainbow trout'),
 ('Redband trout'),
 ('Redtail surfperch'),
 ('Rockfish'),
 ('Sablefish (black cod)'),
 ('Salmon'),
 ('Sea-run cutthroat'),
 ('Smallmouth bass'),
 ('Sockeye Salmon'),
 ('Sole'),
 ('Spot shrimp'),
 ('Spotted bass'),
 ('Squid'),
 ('Starry flounder'),
 ('Steelhead'),
 ('Striped bass'),
 ('Sturgeon'),
 ('Surfperch'),
 ('Tiger muskie'),
 ('Trout'),
 ('Tuna'),
 ('Walleye'),
 ('White sturgeon'),
 ('Whitefish'),
 ('Yellow perch');

ALTER TABLE public.reviews ADD COLUMN trip_waterway_id text REFERENCES rmg_private.review_trip_places_v1(id);
ALTER TABLE rmg_private.review_revisions ADD COLUMN trip_waterway_id text REFERENCES rmg_private.review_trip_places_v1(id),
 ADD COLUMN trip_waterway_specified boolean NOT NULL DEFAULT false;
GRANT SELECT(trip_waterway_id) ON public.reviews TO anon,authenticated;

-- Append the new reviewed field without changing existing column ordinals,
-- invoker behavior or predicates. The corrected photo lane uses its own view.
DO $$
DECLARE definition text:=pg_get_viewdef('public.public_angler_reviews'::regclass,true);
 relation text; anchor text; split integer;
BEGIN
 anchor:=substring(definition FROM E'(?m)^[ \t]*FROM (?:public\\.)?reviews(?:[ \t]+r(?=[ \t\r\n]))?');
 IF anchor IS NULL THEN RAISE EXCEPTION 'Unsupported public review projection'; END IF;
 relation:=CASE WHEN right(anchor,2)=' r' THEN 'r' ELSE 'reviews' END;
 split:=strpos(definition,anchor);
 EXECUTE 'CREATE OR REPLACE VIEW public.public_angler_reviews WITH (security_invoker=true) AS '||
  rtrim(left(definition,split-1),E' \n\r\t')||format(', %I.trip_waterway_id%s',relation,chr(10))||
  substr(definition,split);
END $$;

-- The shared author DTO adds explicit methods, gear and month only to review features.
CREATE OR REPLACE FUNCTION rmg_private.valid_booking_trip_features_v1(doc jsonb, feature_role text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE field text; entries jsonb; item jsonb;
BEGIN
 IF jsonb_typeof(doc) IS DISTINCT FROM 'object'
  OR (doc-ARRAY['boat','rods','reels','ports','filleting','bagging','price','limitReached','methodIds','gearIds','fishedMonth'])<>'{}'::jsonb
  OR octet_length(doc::text)>14000
  OR feature_role IS NULL OR feature_role NOT IN ('angler','guide') THEN RETURN false; END IF;
 IF doc ?| ARRAY['methodIds','gearIds','fishedMonth'] AND (
  feature_role<>'angler'
  OR (doc ? 'methodIds' AND NOT rmg_private.offering_choices_v1(doc->'methodIds',
   ARRAY['trolling','backtrolling','jigging','vertical-jigging','squid-jigging','deep-dropping','bottom-fishing','mooching','casting-lures','live-bait-fishing','float-fishing','drift-fishing','side-drifting','back-bouncing','plunking','fly-fishing','dry-fly-fishing','nymphing','swinging-flies','pot-fishing','crab-ring-fishing','clam-digging'],1,22))
  OR (doc ? 'gearIds' AND NOT rmg_private.offering_choices_v1(doc->'gearIds',
   ARRAY['electric-fishing-reels','downriggers','manual-downriggers','electric-downriggers','pot-pullers','electric-pot-pullers','manual-pot-pullers','crab-pots','shrimp-pots','crab-rings','clam-guns','clam-shovels','clam-rakes','fly-tackle','two-handed-fly-rods','spinning-tackle','baitcasting-tackle','squid-jigs','fishfinders','gps-anchor','forward-facing-sonar'],1,21))
  OR (doc ? 'fishedMonth' AND (jsonb_typeof(doc->'fishedMonth') IS DISTINCT FROM 'number'
   OR doc->>'fishedMonth' !~ '^([1-9]|1[0-2])$'))) THEN RETURN false; END IF;
 IF doc ? 'limitReached' AND (feature_role<>'angler'
  OR NOT coalesce(doc->>'limitReached' IN ('yes','no','unsure','not_applicable'),false)) THEN RETURN false; END IF;
 IF doc ? 'boat' AND NOT rmg_private.valid_booking_equipment_v1(doc->'boat') THEN RETURN false; END IF;
 IF doc ? 'price' AND NOT rmg_private.valid_booking_money_v1(doc->'price',false) THEN RETURN false; END IF;
 FOREACH field IN ARRAY ARRAY['filleting','bagging'] LOOP
  IF NOT doc ? field THEN CONTINUE; END IF;
  item:=doc->field;
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR (item-ARRAY['status','fee'])<>'{}'::jsonb
   OR NOT coalesce(item->>'status' IN ('included','extra','unavailable','unsure'),false)
   OR (item ? 'fee' AND (item->>'status'<>'extra'
       OR NOT rmg_private.valid_booking_money_v1(item->'fee',true))) THEN RETURN false; END IF;
 END LOOP;
 FOREACH field IN ARRAY ARRAY['rods','reels','ports'] LOOP
  IF NOT doc ? field THEN CONTINUE; END IF;
  entries:=doc->field;
  IF jsonb_typeof(entries) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(entries) NOT BETWEEN 1 AND (CASE WHEN field='ports' THEN 16 ELSE 8 END)
   THEN RETURN false; END IF;
  IF field='ports' THEN
   IF EXISTS (SELECT 1 FROM jsonb_array_elements(entries) AS e(port)
     WHERE jsonb_typeof(port) IS DISTINCT FROM 'object' OR (port-ARRAY['state','name'])<>'{}'::jsonb
      OR NOT coalesce(port->>'state' IN ('OR','WA'),false)
      OR NOT rmg_private.valid_booking_feature_name_v1(port->'name'))
    OR (SELECT count(DISTINCT (port->>'state', lower(port->>'name'))) FROM jsonb_array_elements(entries) AS e(port))
      <>jsonb_array_length(entries) THEN RETURN false; END IF;
  ELSE
   IF EXISTS (SELECT 1 FROM jsonb_array_elements(entries) AS e(gear)
    WHERE NOT rmg_private.valid_booking_equipment_v1(gear))
    OR (SELECT count(DISTINCT (lower(gear->>'brand'),lower(gear->>'model'))) FROM jsonb_array_elements(entries) AS e(gear))
      <>jsonb_array_length(entries) THEN RETURN false; END IF;
  END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE FUNCTION rmg_private.review_observations_v1(doc jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object('methodIds',doc->'methodIds',
  'gearIds',doc->'gearIds','fishedMonth',doc->'fishedMonth'));
$$;
REVOKE ALL ON FUNCTION rmg_private.review_observations_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION rmg_private.publish_author_revision_v1(p_review_id uuid,p_revision_id uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE proposal rmg_private.review_revisions%ROWTYPE;
BEGIN
 SELECT * INTO proposal FROM rmg_private.review_revisions
 WHERE id=p_revision_id AND review_id=p_review_id AND submitter_id=p_actor AND status='pending'
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Revision unavailable' USING ERRCODE='P0001'; END IF;
 UPDATE public.reviews AS original SET
  quality=proposal.quality,intensity=proposal.intensity,would_book_again=proposal.would_book_again,
  trip_features=CASE WHEN proposal.trip_features_specified THEN proposal.trip_features ELSE original.trip_features END,
  trip_waterway_id=CASE WHEN proposal.trip_waterway_specified THEN proposal.trip_waterway_id ELSE original.trip_waterway_id END,
  body=proposal.body,relationship_disclosure=proposal.relationship_disclosure,trip_responses=proposal.trip_responses,
  trip_month=CASE WHEN proposal.trip_month_specified THEN proposal.trip_month ELSE original.trip_month END,
  communication=CASE WHEN proposal.ratings ? 'communication' THEN (proposal.ratings->>'communication')::numeric::smallint ELSE original.communication END,
  professionalism=CASE WHEN proposal.ratings ? 'professionalism' THEN (proposal.ratings->>'professionalism')::numeric::smallint ELSE original.professionalism END,
  safety=CASE WHEN proposal.ratings ? 'safety' THEN (proposal.ratings->>'safety')::numeric::smallint ELSE original.safety END,
  equipment=CASE WHEN proposal.ratings ? 'equipment' THEN (proposal.ratings->>'equipment')::numeric::smallint ELSE original.equipment END,
  knowledge=CASE WHEN proposal.ratings ? 'knowledge' THEN (proposal.ratings->>'knowledge')::numeric::smallint ELSE original.knowledge END,
  effort=CASE WHEN proposal.ratings ? 'effort' THEN (proposal.ratings->>'effort')::numeric::smallint ELSE original.effort END,
  value_rating=CASE WHEN proposal.ratings ? 'value' THEN (proposal.ratings->>'value')::numeric::smallint ELSE original.value_rating END
 WHERE original.id=p_review_id;
 UPDATE rmg_private.review_revisions SET status='approved',decided_at=now(),decided_by=NULL
 WHERE id=p_revision_id;
 INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
 VALUES(p_actor,'review',p_review_id,'published','published','Published by author; revision '||p_revision_id::text);
END $$;
CREATE OR REPLACE FUNCTION public.rmg_instant_review_v1(p_operation text,p_request_id uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=rmg_private.require_actor();
 previous rmg_private.instant_review_receipts_v1%ROWTYPE;
 original public.reviews%ROWTYPE;
 payload_hash bytea;
 staged jsonb;
 gid uuid;
 rid uuid;
 revision_id uuid;
 quality smallint:=(p_input->>'p_quality')::smallint;
 intensity smallint:=(p_input->>'p_intensity')::smallint;
 rebook boolean:=(p_input->>'p_rebook')::boolean;
 firsthand boolean;
 relationship text:=p_input->>'p_relationship';
 body text:=p_input->>'p_body';
 month text:=p_input->>'p_trip_month';
 survey jsonb:=nullif(p_input->'p_trip_responses','null'::jsonb);
 ratings jsonb:=p_input->'p_ratings';
 water_specified boolean:=p_input ? 'p_trip_waterway_id';
 water_id text:=p_input->>'p_trip_waterway_id';
 features_specified boolean:=p_input ? 'p_trip_features';
 features jsonb:=nullif(p_input->'p_trip_features','null'::jsonb);
BEGIN
 PERFORM rmg_private.lock_launch_for_write_v1();
 PERFORM 1 FROM rmg_private.instant_review_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Instant reviews paused' USING ERRCODE='P5030'; END IF;
 IF p_operation IS NULL OR p_operation NOT IN ('submit_review','submit_revision','publish_pending_review')
  OR p_request_id IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
  OR octet_length(p_input::text)>32768 OR p_input->'p_firsthand' IS DISTINCT FROM 'true'::jsonb THEN
  RAISE EXCEPTION 'Invalid instant review request' USING ERRCODE='22023';
 END IF;
 firsthand:=true;

 -- One transaction owns the key, and failed requests leave no receipt.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text,84015));
 payload_hash:=pg_catalog.sha256(convert_to(jsonb_build_array(p_operation,p_input)::text,'UTF8'));
 SELECT * INTO previous FROM rmg_private.instant_review_receipts_v1
 WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF previous.request_hash<>payload_hash THEN
   RAISE EXCEPTION 'Request already used for different content' USING ERRCODE='P0001';
  END IF;
  rid:=previous.review_id;
  revision_id:=previous.revision_id;
 END IF;
 IF previous.request_id IS NULL AND water_specified THEN
  IF p_operation='publish_pending_review'
   OR (water_id IS NULL AND p_operation<>'submit_revision')
   OR (water_id IS NOT NULL AND (jsonb_typeof(p_input->'p_trip_waterway_id')<>'string' OR NOT EXISTS
    (SELECT 1 FROM rmg_private.review_trip_places_v1 WHERE id=water_id AND active))) THEN
   RAISE EXCEPTION 'Invalid review fishing place' USING ERRCODE='22023';
  END IF;
 END IF;
 IF previous.request_id IS NULL AND features_specified THEN
  IF p_operation='publish_pending_review'
   OR (features IS NULL AND p_operation<>'submit_revision')
   OR (features IS NOT NULL AND NOT rmg_private.valid_booking_trip_features_v1(features,'angler')) THEN
   RAISE EXCEPTION 'Invalid review trip features' USING ERRCODE='22023';
  END IF;
 END IF;

 IF previous.request_id IS NULL AND p_operation='submit_review' THEN
  staged:=rmg_private.submit_review_v3(p_input->>'p_jurisdiction',p_input->>'p_source_id',
   quality,intensity,rebook,body,firsthand,relationship,survey,month,coalesce(ratings,'{}'::jsonb));
  rid:=(staged->>'id')::uuid;
 ELSIF previous.request_id IS NULL THEN
  rid:=(p_input->>'p_review_id')::uuid;
  IF p_operation='submit_revision' THEN
   IF ratings IS NULL THEN
    staged:=rmg_private.submit_revision_v2(rid,quality,intensity,rebook,body,firsthand,relationship,survey,
     (p_input->>'p_trip_month_specified')::boolean,month);
   ELSE
    staged:=rmg_private.submit_revision_v3(rid,quality,intensity,rebook,body,firsthand,relationship,survey,
     (p_input->>'p_trip_month_specified')::boolean,month,ratings);
   END IF;
   revision_id:=(staged->>'id')::uuid;
  END IF;
 END IF;

 SELECT guide_id INTO gid FROM public.reviews WHERE id=rid AND author_id=actor;
 IF gid IS NULL THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 IF p_operation IN ('submit_review','publish_pending_review') AND gid IS DISTINCT FROM
    rmg_private.review_target_for_write_v1(p_input->>'p_jurisdiction',p_input->>'p_source_id') THEN
  RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002';
 END IF;
 PERFORM rmg_private.lock_review_guide_v1(gid);
 PERFORM 1 FROM public.guides WHERE id=gid FOR UPDATE;
 SELECT * INTO original FROM public.reviews WHERE id=rid AND author_id=actor AND guide_id=gid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
 IF EXISTS (SELECT 1 FROM public.guide_claims WHERE guide_id=gid AND claimant_id=actor AND status='approved') THEN
  RAISE EXCEPTION 'Owner cannot review own guide' USING ERRCODE='42501';
 END IF;

 IF previous.request_id IS NOT NULL THEN
  IF original.status<>'published' THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001'; END IF;
 ELSE
  IF water_specified OR (features_specified AND
   rmg_private.review_observations_v1(features)<>rmg_private.review_observations_v1(original.trip_features)) THEN
   PERFORM 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND enabled FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Trip discovery paused' USING ERRCODE='P5032'; END IF;
  END IF;
  IF water_specified AND water_id IS NOT NULL THEN
   PERFORM 1 FROM rmg_private.review_trip_places_v1 WHERE id=water_id AND active FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid review fishing place' USING ERRCODE='22023'; END IF;
  END IF;
  IF features_specified THEN PERFORM rmg_private.lock_booking_trip_features_v1(); END IF;
  IF p_operation='submit_revision' THEN
   IF original.status<>'published' THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0001'; END IF;
   IF features_specified THEN
    UPDATE rmg_private.review_revisions SET trip_features=features,trip_features_specified=true
    WHERE id=revision_id AND review_id=rid AND submitter_id=actor AND status='pending';
   END IF;
   IF water_specified THEN
    UPDATE rmg_private.review_revisions SET trip_waterway_id=water_id,trip_waterway_specified=true
    WHERE id=revision_id AND review_id=rid AND submitter_id=actor AND status='pending';
   END IF;
   PERFORM rmg_private.publish_author_revision_v1(rid,revision_id,actor);
  ELSE
   IF original.status<>'pending'
    OR original.firsthand_attested IS DISTINCT FROM true
    OR original.relationship_disclosure IS NULL
    OR original.relationship_disclosure NOT IN ('none','personal','financial','other') THEN
    RAISE EXCEPTION 'Pending review unavailable for publication' USING ERRCODE='P0001';
   END IF;
   UPDATE public.reviews SET status='published',published_at=now(),
    trip_features=CASE WHEN features_specified THEN features ELSE trip_features END,
    trip_waterway_id=CASE WHEN water_specified THEN water_id ELSE trip_waterway_id END WHERE id=rid;
   INSERT INTO public.moderation_audit(actor_id,target_type,target_id,old_status,new_status,reason)
   VALUES(actor,'review',rid,CASE WHEN p_operation='publish_pending_review' THEN 'pending' END,
    'published','Published by author');
  END IF;
  INSERT INTO rmg_private.instant_review_receipts_v1 VALUES(actor,p_request_id,payload_hash,rid,revision_id);
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('id',rid,'status','published','revisionId',revision_id));
END $$;


-- One row per distinct set of structured facts from a single public review.
-- This intentionally omits identifiers and narrative from the review itself.
CREATE FUNCTION public.rmg_public_trip_evidence_v1(
 p_jurisdiction text,p_after_cursor text,p_limit integer,p_wa_sources jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE source_pattern text; cursor_source text; cursor_key text; result jsonb;
BEGIN
 source_pattern:=CASE p_jurisdiction WHEN 'OR' THEN 'OG[.][0-9]{7}([.][A-Z0-9&]+)?'
  WHEN 'WA' THEN 'wa-[0-9]{3,9}' END;
 IF source_pattern IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  OR (p_after_cursor IS NOT NULL AND (length(p_after_cursor)>165 OR
   p_after_cursor !~ ('^'||source_pattern||'~[0-9a-f]{64}$')))
  OR jsonb_typeof(p_wa_sources) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Invalid evidence page' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_wa_sources)>256 OR octet_length(p_wa_sources::text)>24000
  OR (p_jurisdiction='OR' AND p_wa_sources<>'[]'::jsonb)
  OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_wa_sources) item
    WHERE jsonb_typeof(item)<>'string' OR item#>>'{}' !~ '^wa-[0-9]{3,9}@(catalog:)?[0-9a-f]{64}$') THEN
  RAISE EXCEPTION 'Invalid Washington versions' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM rmg_private.launch_control WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT 1 FROM rmg_private.review_trip_discovery_control_v1 WHERE singleton AND enabled) THEN
  RETURN jsonb_build_object('items','[]'::jsonb,'nextCursor',NULL);
 END IF;
 cursor_source:=split_part(coalesce(p_after_cursor,''),'~',1);
 cursor_key:=split_part(coalesce(p_after_cursor,''),'~',2);

 WITH current_sources AS MATERIALIZED (
  SELECT m.source_id,m.guide_id
  FROM rmg_private.guide_identity_map m JOIN public.guides g ON g.id=m.guide_id AND g.listing_status='published'
  WHERE p_jurisdiction='OR' AND m.jurisdiction='OR' AND m.source_id~('^'||source_pattern||'$')
   AND length(m.source_id)<=100 AND m.source_id COLLATE pg_catalog."C">=cursor_source COLLATE pg_catalog."C"
  UNION
  SELECT split_part(input.version,'@',1),
   CASE WHEN position('@catalog:' IN input.version)>0
    THEN rmg_private.wa_catalog_review_target_v1(input.version,NULL)
    ELSE rmg_private.wa_listed_review_target_v1(input.version,NULL) END
  FROM jsonb_array_elements_text(p_wa_sources) AS input(version)
  WHERE p_jurisdiction='WA'
   AND split_part(input.version,'@',1) COLLATE pg_catalog."C">=cursor_source COLLATE pg_catalog."C"
 ), observations AS (
  SELECT DISTINCT s.source_id, jsonb_build_object('jurisdiction',coalesce(place.state,p_jurisdiction),
   'species',species.names,'waterwayId',place.id,
   'waters',CASE WHEN place.is_named_water THEN jsonb_build_array(place.name) ELSE '[]'::jsonb END,
   'areas',CASE WHEN place.is_named_water=false THEN jsonb_build_array(place.name) ELSE '[]'::jsonb END,
   'methodIds',coalesce((SELECT jsonb_agg(value ORDER BY value COLLATE pg_catalog."C")
    FROM jsonb_array_elements_text(r.trip_features->'methodIds')),'[]'::jsonb),
   'gearIds',coalesce((SELECT jsonb_agg(value ORDER BY value COLLATE pg_catalog."C") FROM (
    SELECT value FROM jsonb_array_elements_text(r.trip_features->'gearIds')
    UNION
    SELECT 'forward-facing-sonar' WHERE r.trip_responses#>>'{answers,forward_sonar,state}'='answered'
     AND r.trip_responses#>>'{answers,forward_sonar,value}' IN ('used','unused')
   ) gear),'[]'::jsonb),
   'months',CASE WHEN r.trip_features ? 'fishedMonth' THEN jsonb_build_array((r.trip_features->>'fishedMonth')::integer)
    WHEN r.trip_month IS NOT NULL THEN jsonb_build_array(extract(month FROM r.trip_month)::integer) ELSE '[]'::jsonb END,
   'ports',ports.items) AS trip
  FROM current_sources s JOIN public.reviews r ON r.guide_id=s.guide_id
   AND r.status='published' AND r.published_at IS NOT NULL
  LEFT JOIN rmg_private.review_trip_places_v1 place ON place.id=r.trip_waterway_id AND place.active
  CROSS JOIN LATERAL (
   SELECT coalesce(jsonb_agg(allowed.name ORDER BY allowed.name COLLATE pg_catalog."C"),'[]'::jsonb) AS names
   FROM rmg_private.review_trip_species_v1 allowed
   WHERE r.trip_responses#>>'{answers,target_species,state}'='answered'
    AND CASE jsonb_typeof(r.trip_responses#>'{answers,target_species,value}')
      WHEN 'array' THEN (r.trip_responses#>'{answers,target_species,value}') ? allowed.name
      WHEN 'string' THEN allowed.name=CASE r.trip_responses#>>'{answers,target_species,value}'
       WHEN 'chinook' THEN 'Chinook Salmon' WHEN 'coho' THEN 'Coho Salmon' WHEN 'steelhead' THEN 'Steelhead' END
      ELSE false
     END
  ) species
  CROSS JOIN LATERAL (
   SELECT coalesce(jsonb_agg(jsonb_build_object('state',state,'name',name)
    ORDER BY state COLLATE pg_catalog."C",name COLLATE pg_catalog."C"),'[]'::jsonb) AS items
   FROM (
    SELECT DISTINCT allowed.state,allowed.name
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.trip_features->'ports')='array'
      THEN r.trip_features->'ports' ELSE '[]'::jsonb END) entry
    JOIN rmg_private.review_trip_ports_v1 allowed ON allowed.state=entry->>'state'
     AND allowed.match_name=lower(entry->>'name')
   ) matched
  ) ports
  WHERE place.id IS NOT NULL OR species.names<>'[]'::jsonb OR ports.items<>'[]'::jsonb OR r.trip_month IS NOT NULL
   OR r.trip_features ?| ARRAY['methodIds','gearIds','fishedMonth']
   OR (r.trip_responses#>>'{answers,forward_sonar,state}'='answered'
    AND r.trip_responses#>>'{answers,forward_sonar,value}' IN ('used','unused'))
 ), keyed AS (
  SELECT source_id,trip,encode(sha256(convert_to(trip::text,'UTF8')),'hex') AS trip_key FROM observations
 ), page AS MATERIALIZED (
  SELECT * FROM keyed
  WHERE (source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C")>
   (cursor_source COLLATE pg_catalog."C",cursor_key COLLATE pg_catalog."C")
  ORDER BY source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C" LIMIT p_limit+1
 ), visible AS (
  SELECT * FROM page ORDER BY source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C" LIMIT p_limit
 )
 SELECT jsonb_build_object('items',coalesce((
   SELECT jsonb_agg(jsonb_build_object('sourceJurisdiction',p_jurisdiction,'sourceId',source_id,'trip',trip)
    ORDER BY source_id COLLATE pg_catalog."C",trip_key COLLATE pg_catalog."C") FROM visible),'[]'::jsonb),
  'nextCursor',CASE WHEN (SELECT count(*) FROM page)>p_limit THEN (
   SELECT source_id||'~'||trip_key FROM visible ORDER BY source_id COLLATE pg_catalog."C" DESC,
    trip_key COLLATE pg_catalog."C" DESC LIMIT 1) ELSE NULL END)
 INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.rmg_public_trip_evidence_v1(text,text,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rmg_public_trip_evidence_v1(text,text,integer,jsonb) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
