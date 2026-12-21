export function claimAvailability() {
  const oregon = process.env.RMG_CLAIMS_ENABLED === 'true' && process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED === 'true';
  const washington = process.env.RMG_CLAIMS_ENABLED === 'true' && process.env.RMG_WA_CLAIMS_ENABLED === 'true';
  return {washington, open:oregon || washington};
}
