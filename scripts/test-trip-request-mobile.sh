#!/bin/sh
# Phone-width browser check of the assistant panel and the trip request form (tests/trip-request-mobile-browser.test.mjs):
# Chromium at 375 x 812 against `next dev` with the offline mock model and a stand-in database. No real key, guide,
# account or email is involved.
#   BROWSER_EXECUTABLE=<chromium binary> [SHOTS=<folder for screenshots>] sh scripts/test-trip-request-mobile.sh
set -eu
cd "$(dirname "$0")/.."
: "${BROWSER_EXECUTABLE:?Set BROWSER_EXECUTABLE to a Chromium binary}"
node --test tests/trip-request-mobile-browser.test.mjs
