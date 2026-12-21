import type {GuideSource} from './launch-client';

export type ConfirmationListing = GuideSource & {name: string; business: string | null; href: string};
export type ConfirmationSearch = {query: string; matches: ConfirmationListing[]; total: number};

export const confirmationEndpoint = '/api/profile-verification';

export async function readProfileConfirmation(source: GuideSource, signal: AbortSignal): Promise<boolean> {
  const params = new URLSearchParams({jurisdiction: source.jurisdiction, sourceId: source.sourceId});
  const response = await fetch(confirmationEndpoint + '?' + params, {
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
  });
  if (!response.ok) throw new Error('Profile confirmation unavailable');
  const data = await response.json();
  if (typeof data?.confirmed !== 'boolean') throw new Error('Invalid confirmation response');
  return data.confirmed;
}
