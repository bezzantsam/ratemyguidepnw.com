#!/bin/sh
set -eu
node -e 'const actual=process.version; console.log("RYG_BUILD_NODE="+actual); if (process.versions.node.split(".")[0] !== "22") process.exit(1)'
npm run test:dependencies
npm run test:intel
npm run test:mvp
npm run test:launch
node --test tests/*-public-catalog.test.mjs tests/states-index.test.mjs tests/markets-consistency.test.mjs tests/markets-link-destinations.test.mjs tests/navigation.test.mjs tests/national-profiles.test.mjs tests/scoped-search.test.mjs tests/public-cleanup.test.mjs tests/home-simplify.test.mjs tests/theme-photos.test.mjs tests/guide-finder-assistant.test.mjs tests/state-pages.test.mjs tests/national-claim-rate.test.mjs tests/national-owner-extras-23b.test.mjs tests/website-plans.test.mjs tests/website-checkout.test.mjs tests/website-founding.test.mjs tests/guide-amenities.test.mjs tests/save-guide-button.test.mjs tests/state-page-ratings.test.mjs tests/national-ports-placements-25c.test.mjs tests/backend-launch/claim-alerts.test.mjs tests/admin-flags.test.mjs tests/admin-people.test.mjs tests/claim-intake.test.mjs tests/captain-facts-search.test.mjs tests/one-click-moderation.test.mjs tests/claim-callout.test.mjs tests/claim-website-upsell.test.mjs tests/listing-claimed.test.mjs tests/backend-launch/claim-alert-diagnostics.test.mjs tests/backend-launch/claim-notices.test.mjs tests/backend-launch/alert-env.test.mjs tests/site-preview.test.mjs tests/home-dock-talk.test.mjs tests/dock-talk-feed.test.mjs tests/home-search-trust-waters.test.mjs tests/admin-pulse.test.mjs tests/surface-glow.test.mjs tests/remove-write-review.test.mjs tests/help-bot.test.mjs tests/ask-anything.test.mjs tests/conditions.test.mjs tests/trip-requests.test.mjs
npm run typecheck
npm run test:guide-finder
node -e 'const p="./lib/trip-features/equipment.json",d=require(p);d.boat.splice(10,0,{brand:"River Wild",models:[],aliases:["River Wild Boats"],source:"https://www.riverwildboats.com/"});require("fs").writeFileSync(p,JSON.stringify(d))'
npm run build
