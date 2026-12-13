import { pendingEngagementPaths } from './pending-engagement';
// Patch 22: published national card id -> profile path (/<state-slug>/<card-id>), from the permanent id registry
// (profile-ids.json, ~200 KB). The launch API uses it to accept only published card ids for jurisdiction 'US'.
import registry from './profile-ids.json';

let paths: ReadonlyMap<string, string> | undefined;
export function nationalProfilePaths(): ReadonlyMap<string, string> {
  paths ??= new Map(Object.entries((registry as unknown as {profiles: Record<string, string[]>}).profiles)
    .flatMap(([slug, ids]) => ids.map(id => [id, `/${slug}/${id}`] as const)));
  return paths;
}

let registered: ReadonlyMap<string, string> | undefined;
/** The launch API accepts only published IDs which have a database identity. */
export function engagementProfilePaths(): ReadonlyMap<string, string> {
  registered ??= new Map([...nationalProfilePaths()].filter(([, path]) => !pendingEngagementPaths.has(path)));
  return registered;
}
