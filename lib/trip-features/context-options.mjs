function words(values) {
  return values.filter(value => typeof value === 'string').join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// These are prompts only. Filtering and trip evidence use the person's explicit answers.
export function suggestedTripGear({species = [], water, method, query, setting, boatType, charter = false} = {}) {
  const targets = words([...species, query]);
  const location = words([water, query]);
  const options = [];
  if (/\b(salmon|chinook|coho|sockeye|chum|springers?|walleye|bass|steelhead|kokanee|trout|cutthroat|shad)\b/.test(targets)) {
    options.push('forward-facing-sonar');
  }
  const crabbing = /\b(crab|crabs|crabbing)\b/.test(words([...species, method, query]));
  const columbia = /\b(columbia river|columbia estuary|(?:lower|middle|mid|upper) columbia|buoy ?10)\b/.test(location) || words([water]) === 'columbia';
  if (crabbing || columbia) options.push('heated-boat', 'covered-boat');
  const offshore = /\b(offshore|off shore|deep sea|ocean|charters?|chartered|headboat|party boat)\b/.test(words([water, method, setting, boatType, query]));
  if (charter || offshore || /\b(albacore|tuna)\b/.test(targets)) options.push('onboard-restroom');
  return options;
}
