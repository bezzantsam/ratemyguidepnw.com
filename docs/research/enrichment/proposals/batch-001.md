# Enrichment proposal batch-001

Review-only snapshot. `publication_approved` is false for the batch and every record.

Counts: 25 records; 68 proposed additions; 0 conflicts; 107 unchanged fields.

## wa-001 — Aaron Berg

State: WA; web presence: `social_only`; publication approved: false.

Proposed additions:
- `advertised_species`: ["Coho salmon", "Steelhead"] — fill_empty — https://www.wetflyswing.com/fly-fishing-southwest-washington-and-alaska-with-aaron-berg/
- `advertised_waters`: ["Chehalis River", "Humptulips River", "Wynoochee River", "Satsop River"] — fill_empty — https://www.wetflyswing.com/fly-fishing-southwest-washington-and-alaska-with-aaron-berg/
- `advertised_locations`: ["Southwest Washington"] — fill_empty — https://www.wetflyswing.com/fly-fishing-southwest-washington-and-alaska-with-aaron-berg/
- `advertised_trip_types`: ["Drift boat"] — fill_empty — https://www.wetflyswing.com/fly-fishing-southwest-washington-and-alaska-with-aaron-berg/
- `description`: "Aaron Berg is listed by the Washington State Guides Association as Bergsandsons Guided Fishing, and a 2025 interview identifies his guiding business as Forest Road Outfitters. The interview describes fall coho and winter steelhead guiding on the Chehalis system, including the Humptulips, Wynoochee, and Satsop, mostly from a drift boat. No public phone number was verified." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source

- Note: WSGA website link is a Facebook profile. forestroadoutfitters.com was named in the interview but could not be loaded from this environment, so the website field was left null.
- Note: Do not use Aaron's Angling Adventures pages; those describe a different operator.

## wa-003 — Andrew Morton

State: WA; web presence: `no_website`; publication approved: false.

Proposed additions:
- `description`: "Andrew Morton is listed by the Washington State Guides Association under the business name Rugged Country Outdoors. The member directory publishes an email contact and does not list a website." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Aggregator phone numbers from business-filing scrapes were not used.
- Note: NACO directory page returned an error and was not used.

## wa-006 — Anthony Marrese

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://highpeaksrep.com/" — fill_empty — https://waguidesassociation.org/our-members/
- `phone`: "(206) 963-8990" — fill_empty — https://highpeaksrep.com/
- `advertised_locations`: ["Newcastle, WA"] — fill_empty — https://duckworthboats.com/ambassadors/anthony-marrese/
- `description`: "Anthony Marrese is listed by the Washington State Guides Association as High Peak, and the linked site is High Peaks Representation, a tackle representation business he owns. A Duckworth Boats ambassador page says he previously guided on the Yakima, in the Columbia basin, and on the Klickitat, and that he now sells fishing tackle to retailers. No current guided-trip offerings were published on the pages reviewed." — fill_empty — https://highpeaksrep.com/

Conflicts:
- None.

Unchanged:
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Past guiding waters were not copied into advertised_species or advertised_waters because the current public pages do not offer guide trips.

## wa-011 — Brandon Powers

State: WA; web presence: `http_or_dated`; publication approved: false.

Proposed additions:
- None.

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source
- `description`: null — unchanged — no new source

- Note: WSGA publishes a website URL, but the site could not be loaded from this environment. The URL was not treated as dead, and no trip facts were taken from search snippets.
- Note: Published URL is HTTP and the page could not be retrieved, so the website field stays null and the site was not classified as dead.

## wa-012 — Brett Wedeking

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://www.tailoutanglers.com/" — fill_empty — https://www.tailoutanglers.com/
- `description`: "Brett Wedeking is listed by the Washington State Guides Association as Tailout Anglers. The Tailout Anglers website says the business is no longer guiding in Washington and that Brett works in the shop at Lost Coast Outfitters for visitors to the Bay Area." — fill_empty — https://www.tailoutanglers.com/

Conflicts:
- None.

Unchanged:
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: No current Washington trip facts were proposed because the operator site says guiding in Washington has stopped.
- Note: WDFW advisory roster lists Brett Wedeking with Tailout Anglers LLC and an email; that roster was not used as a phone or trip source.

## wa-014 — Brock Kelly

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://www.fishermansgold.com/" — fill_empty — https://waguidesassociation.org/our-members/
- `advertised_locations`: ["Everett, WA"] — fill_empty — https://www.fishermansgold.com/
- `description`: "Brock Kelly is listed by the Washington State Guides Association as Fishermans Gold, and the linked website is Fisherman's Gold. That site describes a small tackle business that hand-pours weights, jigs, and plastics in Everett, Washington. The pages reviewed do not advertise guided fishing trips." — fill_empty — https://www.fishermansgold.com/

Conflicts:
- None.

Unchanged:
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: The fetched site does not name Brock Kelly. Identity rests on the WSGA website link.

## wa-015 — Bruce Gipple

State: WA; web presence: `http_or_dated`; publication approved: false.

Proposed additions:
- `website`: "http://horizonwestguides.com/" — fill_empty — http://horizonwestguides.com/horizon_west.php
- `description`: "Bruce Gipple is listed by the Washington State Guides Association as Horizon Guides, but the directory website link opens an unrelated travel site. A dated HTTP site for Horizon West Guides and Outfitters names Bruce Gipple and says the business no longer maintains the primary lodge and fishing fleet in Sitka, Alaska." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Contact and other-fisheries pages on the dated HTTP site list phones and older Washington river trips. Those facts were not proposed because the home page says the Sitka operation has ended and the pages appear dated.
- Note: HTTPS to horizonwestguides.com failed; HTTP succeeded.

## wa-019 — Caylen Phegley

State: WA; web presence: `no_website`; publication approved: false.

Proposed additions:
- `phone`: "360-477-2133" — fill_empty — https://troutbeads.com/guide-page/
- `advertised_locations`: ["Forks, WA", "Olympic Peninsula"] — fill_empty — https://troutbeads.com/guide-page/
- `description`: "Caylen Phegley is listed by the Washington State Guides Association as River Journey Guide Service. TroutBeads lists the service on the Olympic Peninsula in Forks, Washington, and both TroutBeads and Western Fishing Operations publish the same phone number. No current species or river list was verified from an operator website." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: riverjourneyguideservice.com could not be loaded, so it was not proposed as a website and was not classified as dead.
- Note: Business-filing scrapes were not used.

## wa-020 — Chance Clymer

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://articulatedguideservice.com/" — fill_empty — https://articulatedguideservice.com/
- `phone`: "360-393-1492" — fill_empty — https://articulatedguideservice.com/
- `advertised_species`: ["Coho salmon", "Pink salmon", "Chum salmon", "Steelhead"] — fill_empty — https://articulatedguideservice.com/
- `advertised_locations`: ["North Puget Sound"] — fill_empty — https://articulatedguideservice.com/
- `advertised_trip_types`: ["Drift boat", "Fly fishing"] — fill_empty — https://articulatedguideservice.com/
- `description`: "Chance Clymer operates Articulated Guide Service, a guide-owned business that books drift-boat trips in the North Puget Sound region. The operator site describes fly fishing with articulated flies, winter steelhead trips, and fall salmon trips for coho, pink, and chum. The site lists a booking phone number and does not name specific rivers." — fill_empty — https://articulatedguideservice.com/

Conflicts:
- None.

Unchanged:
- `advertised_waters`: null — unchanged — no new source

- Note: Specific river names were not published on the home page, so advertised_waters was left null.

## wa-022 — Clayton Dietz

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://www.wetnetoutdoors.com/" — fill_empty — https://www.wetnetoutdoors.com/
- `advertised_species`: ["Chinook salmon", "Coho salmon", "Steelhead", "Kokanee", "Sturgeon", "Walleye"] — fill_empty — https://www.wetnetoutdoors.com/pages/booking
- `advertised_waters`: ["Columbia River", "Lower Columbia River", "Drano Lake", "Wind River"] — fill_empty — https://www.wetnetoutdoors.com/pages/booking
- `advertised_trip_types`: ["Guided boat trip"] — fill_empty — https://www.wetnetoutdoors.com/pages/booking
- `description`: "Clayton Dietz hosts the Wet Net Outdoors podcast and, according to the operator booking page, began offering licensed guided fishing trips in spring 2025. The booking page lists Columbia River trips for Chinook, coho, and steelhead, plus kokanee, catch-and-release sturgeon, and walleye, including water at Drano Lake and the Wind River. No phone number was published on the pages reviewed." — fill_empty — https://www.wetnetoutdoors.com/

Conflicts:
- None.

Unchanged:
- `phone`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source

- Note: A phone number appeared only on a third-party Facebook scrape and was not used.
- Note: Longview was not named on the operator pages reviewed, so it was not added as a location.

## wa-023 — Clinton Fretz

State: WA; web presence: `no_website`; publication approved: false.

Proposed additions:
- `description`: "Clinton Fretz is listed by the Washington State Guides Association under the business name Clints Custom Fishing Trips. The member directory publishes an email contact and does not list a website." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: A Blogger profile for Clint F. was not treated as this guide. No trip facts were verified.

## wa-032 — Eamon Hoffman

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `advertised_waters`: ["Upper Columbia River", "Klickitat River", "Yakima River"] — fill_empty — https://theeveninghatch.com/eamon-hoffman
- `advertised_locations`: ["Olympic Peninsula"] — fill_empty — https://theeveninghatch.com/eamon-hoffman
- `advertised_trip_types`: ["Fly fishing"] — fill_empty — https://theeveninghatch.com/staff
- `description`: "Eamon Hoffman is listed by the Washington State Guides Association and has a guide profile on The Evening Hatch website. That profile says he has guided in Washington and Alaska, and it links Upper Columbia, Klickitat, Olympic Peninsula, and Yakima trips. The shop phone numbers on that site were not treated as his personal number." — fill_empty — https://theeveninghatch.com/eamon-hoffman

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source

- Note: Species were not filled from the shop home page because Hoffman's own profile does not name target species.
- Note: No personal website was published.

## wa-033 — Eric Linde

State: WA; web presence: `broken_or_dead`; publication approved: false.

Proposed additions:
- `description`: "Eric Linde is listed by the Washington State Guides Association as Linde's Sportfishing. The website linked from that directory currently shows unrelated casino content rather than a fishing guide site. No current trip facts or phone number were verified." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: The former guide domain appears hijacked or replaced. No replacement site was verified.

## wa-035 — Greg Kain

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://kainsfishingadventures.com/" — fill_empty — https://kainsfishingadventures.com/
- `phone`: "800-926-7932" — fill_empty — https://kainsfishingadventures.com/about/
- `advertised_species`: ["Chinook salmon", "Coho salmon", "Halibut", "Rockfish"] — fill_empty — https://kainsfishingadventures.com/
- `advertised_waters`: ["Sitka Sound"] — fill_empty — https://kainsfishingadventures.com/
- `advertised_locations`: ["Sitka, AK"] — fill_empty — https://kainsfishingadventures.com/about/
- `advertised_trip_types`: ["Saltwater charter", "Fishing lodge"] — fill_empty — https://kainsfishingadventures.com/
- `description`: "Greg Kain owns and operates Kain's Fishing Adventures, a saltwater charter and lodge business in Sitka, Alaska. The operator site says the current trips target king salmon, silver salmon, halibut, and rockfish from Sitka. The about page says he previously guided steelhead trips on Washington rivers, including the Cowlitz, and those Washington trips are not presented as the current offering." — fill_empty — https://kainsfishingadventures.com/about/

Conflicts:
- None.

Unchanged:
- None.

- Note: Current advertised waters and locations are in Alaska even though the directory listing is in the Washington file.
- Note: Cowlitz River was not added as a current advertised water.

## wa-038 — Jackson Phillip

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://www.misspenny.com/" — fill_empty — https://waguidesassociation.org/our-members/
- `phone`: "305-290-1404" — fill_empty — https://www.misspenny.com/contact/
- `description`: "Jackson Phillip is listed by the Washington State Guides Association as Miss Penny Sportfishing, and the linked site is a charter business in Islamorada, Florida. The contact page names the owner as Jack Philip and lists a Florida phone number. A Washington page on that site refers visitors to a different outfitter and does not describe trips run by this listing." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Identity needs review: the directory spelling is Jackson Phillip and the operator site says Jack Philip.
- Note: Florida species, waters, and Islamorada were not copied onto this Washington listing as advertised trip facts.
- Note: The charter site says the boat and business are for sale.

## wa-045 — John Thiel

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `phone`: "253-881-6667" — fill_empty — https://troutbeads.com/guide-page/
- `advertised_locations`: ["Forks, WA"] — fill_empty — https://troutbeads.com/guide-page/
- `description`: "John Thiel is listed by the Washington State Guides Association as Alpha Angler Charters. TroutBeads lists that charter in Forks, Washington, with a website and phone number. The operator website could not be loaded in this review, so species and trip types were not filled from search snippets." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: alphaanglercharters.com could not be loaded, so the website field was left null and the site was not classified as dead. Web presence is provisional because a website URL is published but the page was not retrieved.
- Note: A different phone number appeared only in search snippets and was not used.

## wa-048 — Kohl Baxter

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://kbcustomtackle.com/" — fill_empty — https://kbcustomtackle.com/pages/about
- `advertised_locations`: ["Northwest Washington"] — fill_empty — https://kbcustomtackle.com/pages/about
- `description`: "Kohl Baxter is listed by the Washington State Guides Association and is named on the KB Custom Tackle about page as the founder of that tackle business. The same page describes him as a Northwest Washington fishing guide with more than ten years on the water. The pages reviewed do not publish a current trip list, rivers, or phone number." — fill_empty — https://kbcustomtackle.com/pages/about

Conflicts:
- None.

Unchanged:
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Salmon and steelhead are mentioned as fish the tackle is tested on, not as a published current trip menu, so species were left null.
- Note: A personal resume page was not used.

## wa-061 — Nate Hayes

State: WA; web presence: `social_only`; publication approved: false.

Proposed additions:
- `description`: "Nate Hayes is listed by the Washington State Guides Association under the business name Hayes Outdoor Adventures. The member directory labels the contact as Instagram and does not publish a phone number. No trip waters or species were verified from a page that names this guide." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Do not use Top Fly Guides pages. Those describe Nathan Schepker, a different WSGA member.
- Note: The WSGA Instagram href appears to be a directory error and was not treated as Hayes's website.

## wa-066 — Robert Fittro

State: WA; web presence: `no_website`; publication approved: false.

Proposed additions:
- `description`: "Robert Fittro is listed by the Washington State Guides Association as a member guide. The directory publishes an email contact and does not list a business website." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Phone numbers and trip claims from Facebook scrapes and business-filing sites were not used.

## wa-072 — Sean Orr

State: WA; web presence: `social_only`; publication approved: false.

Proposed additions:
- `description`: "Sean Orr is listed by the Washington State Guides Association as RWA West Fishing Adventures, and the directory link is a Facebook profile. A blog posted under the name Washington West Fishing Adventures and signed by Sean Orr last shows posts from 2013. Those old posts were not used as current trip offerings." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: The 2013 blog is dated and was not treated as a current website.
- Note: Facebook-scrape phones and species lists were not used.

## wa-074 — Thomas Browning

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `phone`: "509-480-3918" — fill_empty — https://kastking.com/pages/pro-guide
- `advertised_species`: ["Salmon", "Steelhead"] — fill_empty — https://kastking.com/pages/pro-guide
- `advertised_locations`: ["Washington State"] — fill_empty — https://kastking.com/pages/pro-guide
- `description`: "Thomas Browning is listed by the Washington State Guides Association as Browning's Sportfishing. KastKing's pro-guide page lists that business in Washington State, with salmon and steelhead as target species and a published phone number. The operator website could not be loaded in this review, so rivers and trip types were not filled." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: browningssportfishing.com returned 403 or dropped the connection, so the website field was left null and the site was not classified as dead. Web presence is provisional because a website URL is published but the page was not retrieved.
- Note: A 2020 KastKing news post names Tom Browning with Browning's Sportfishing but does not add trip waters.

## wa-077 — Todd Stoffel

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- None.

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source
- `description`: null — unchanged — no new source

- Note: The WSGA website could not be loaded from this environment. It was not classified as dead, and no trip facts were taken from snippets.
- Note: Website field left null because the page was not retrieved. Web presence is provisional because a website URL is published but the page was not retrieved.

## wa-080 — Tyler Jackson

State: WA; web presence: `social_only`; publication approved: false.

Proposed additions:
- `description`: "Tyler Jackson is listed by the Washington State Guides Association as Jackson Outdoors. The member directory links a Facebook page rather than a guide website. No phone, species, or waters were verified from a page that names this guide." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: jackson-outdoors.square.site returned a page titled Jackson Outdoors, but the retrieved HTML did not name Tyler Jackson or publish trip facts, so it was not used.
- Note: Business-filing phone numbers were not used.

## wa-081 — Verdie Goodner

State: WA; web presence: `no_website`; publication approved: false.

Proposed additions:
- `description`: "Verdie Goodner is listed by the Washington State Guides Association as Goodner's Guide Service. The member directory publishes an email contact and does not list a website." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `website`: null — unchanged — no new source
- `phone`: null — unchanged — no new source
- `advertised_species`: null — unchanged — no new source
- `advertised_waters`: null — unchanged — no new source
- `advertised_locations`: null — unchanged — no new source
- `advertised_trip_types`: null — unchanged — no new source

- Note: Business-filing scrapes disagree on status and were not used for phone or location.

## wa-085 — William Stoll

State: WA; web presence: `solid_site`; publication approved: false.

Proposed additions:
- `website`: "https://miracleadventuresfishing.com/" — fill_empty — https://waguidesassociation.org/our-members/
- `phone`: "253-250-3867" — fill_empty — https://miracleadventuresfishing.com/
- `advertised_species`: ["Steelhead", "Chinook salmon", "Coho salmon"] — fill_empty — https://miracleadventuresfishing.com/
- `advertised_locations`: ["Western Washington"] — fill_empty — https://miracleadventuresfishing.com/
- `advertised_trip_types`: ["Drift boat"] — fill_empty — https://miracleadventuresfishing.com/
- `description`: "William Stoll is listed by the Washington State Guides Association as Miracle Lead Adventures, and the directory links Miracle Adventures Guide Service. That site advertises drift-boat trips in western Washington for hatchery winter steelhead, wild steelhead, spring Chinook, and fall coho. The site does not name Stoll, so the identity match rests on the association website link." — fill_empty — https://waguidesassociation.org/our-members/

Conflicts:
- None.

Unchanged:
- `advertised_waters`: null — unchanged — no new source

- Note: No specific rivers were named on the operator home page.
- Note: Business-filing scrapes were not used for location.
