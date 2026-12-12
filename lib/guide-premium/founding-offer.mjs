const currency = 'usd';
const unitAmount = 1999;
const interval = 'year';
const dollars = new Intl.NumberFormat('en-US', {style:'currency', currency}).format(unitAmount / 100);
const formattedPrice = dollars + ' ' + currency.toUpperCase();

export const FOUNDING_PREMIUM_OFFER = Object.freeze({
  productName: 'Guide Premium',
  currency,
  unitAmount,
  interval,
  formattedPrice,
  priceLabel: formattedPrice + ' per ' + interval,
});
