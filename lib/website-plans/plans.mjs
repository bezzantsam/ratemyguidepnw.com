// Website packages sold to guides. Prices are in US dollars per month; there is no setup fee.
// Annual billing gives two months free.

export const WEBSITE_PLANS = Object.freeze([
  Object.freeze({
    id: 'starter', name: 'Starter', monthly: 19, comingSoon: false,
    summary: 'A fast, professional website for your guide business, hosted and kept up to date for you.',
    features: Object.freeze([
      'A new site built for you, or your current site rebuilt',
      'Hosting, security certificate and updates included',
      'Mobile-friendly pages for your trips, species and rates',
      'A link to your Rate Your Guide listing and reviews',
      'Connect your own domain name',
      'Founding 10: text and photo updates included during the founding offer. After that, changes stay available on request',
    ]),
  }),
  Object.freeze({
    // Not sold yet: a paid deposit does not block its date, and clients get no confirmation email.
    id: 'booked', name: 'Booked', monthly: 39, comingSoon: true,
    summary: 'Everything in Starter, plus online booking and deposits paid straight to you.',
    features: Object.freeze([
      'Everything in Starter',
      'Trip calendar with online booking requests',
      'Deposits and payments through your own Stripe account',
      'No booking fees or commission taken by us',
    ]),
  }),
]);

// Plans a guide can ask for today. WEBSITE_PLANS keeps the rest so stored requests stay readable.
export const OPEN_WEBSITE_PLANS = Object.freeze(WEBSITE_PLANS.filter(plan => !plan.comingSoon));
export const isOpenPlan = value => OPEN_WEBSITE_PLANS.some(plan => plan.id === value);

export const annualPrice = monthly => monthly * 10;

// Founding guide offer: the first guides to subscribe (cap kept in the database, default 10) get a free trial.
// Who qualifies is decided only by the database when Checkout starts (migration 29), never by the browser.
export const FOUNDING_OFFER = Object.freeze({trialDays: 90, months: 3});
// Live example of a finished guide site. Guides can open this before they request a plan.
export const GUIDE_SITE_DEMO_URL = 'https://sites.rateyourguide.com';
export const isPlan = value => WEBSITE_PLANS.some(plan => plan.id === value);
export const isBilling = value => value === 'monthly' || value === 'annual';

export const US_STATES = Object.freeze([
  ['AL','Alabama'],['AK','Alaska'],['AZ','Arizona'],['AR','Arkansas'],['CA','California'],['CO','Colorado'],
  ['CT','Connecticut'],['DE','Delaware'],['FL','Florida'],['GA','Georgia'],['HI','Hawaii'],['ID','Idaho'],
  ['IL','Illinois'],['IN','Indiana'],['IA','Iowa'],['KS','Kansas'],['KY','Kentucky'],['LA','Louisiana'],
  ['ME','Maine'],['MD','Maryland'],['MA','Massachusetts'],['MI','Michigan'],['MN','Minnesota'],['MS','Mississippi'],
  ['MO','Missouri'],['MT','Montana'],['NE','Nebraska'],['NV','Nevada'],['NH','New Hampshire'],['NJ','New Jersey'],
  ['NM','New Mexico'],['NY','New York'],['NC','North Carolina'],['ND','North Dakota'],['OH','Ohio'],['OK','Oklahoma'],
  ['OR','Oregon'],['PA','Pennsylvania'],['RI','Rhode Island'],['SC','South Carolina'],['SD','South Dakota'],
  ['TN','Tennessee'],['TX','Texas'],['UT','Utah'],['VT','Vermont'],['VA','Virginia'],['WA','Washington'],
  ['WV','West Virginia'],['WI','Wisconsin'],['WY','Wyoming'],
]);
export const isStateCode = value => US_STATES.some(([code]) => code === value);
