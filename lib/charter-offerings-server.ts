import approved from './approved-charter-offerings.json';
import { approvedSource } from './guide-attributes';
import type { CharterOffering } from './charter-offerings';

// Commercial sources substantiate the private evidence record. Only reviewed
// public port-authority destinations are projected into the directory.
const publicPortOrigins = new Set(['https://www.portofbandon.com']);

export function approvedCharterOfferings(input: unknown): CharterOffering[] {
  if (!Array.isArray(input)) return [];
  const offerings = new Map<string, CharterOffering>();
  for (const item of input) {
    if (!item || typeof item !== 'object' || 'guide_id' in item || !approvedSource(item, ['operator_site', 'port_authority'])) continue;
    const { operator, city, state, value, kind, scope, boat, source, relationship, business_id, port_aliases, departure_source, operator_source, waters, operator_base_only, named_guide } = item;
    const portAuthority = source.source_type === 'port_authority';
    if ((kind !== 'species' && kind !== 'trip_type' && kind !== 'method') ||
        (portAuthority && (scope !== 'operator_team' || kind === 'trip_type' ||
          !approvedSource({...item, source:operator_source}, ['operator_site']))) ||
        (state !== 'OR' && state !== 'WA') ||
        typeof operator !== 'string' || !operator.trim() ||
        typeof city !== 'string' || !city.trim() ||
        typeof value !== 'string' || !value.trim()) continue;
    if (scope === 'named_boat_offering_on_request') {
      if (typeof boat !== 'string' || !boat.trim()) continue;
    } else if (scope === 'operator_team') {
      if (boat!==undefined||typeof business_id!=='string'||!/^[-a-z0-9]+$/.test(business_id)||
          !approvedSource({...item,source:departure_source},
            portAuthority ? ['port_authority', 'state_tourism'] : undefined)) continue;
    } else if (scope !== 'charter_operator_only' || boat !== undefined) continue;
    if (port_aliases!==undefined&&(!Array.isArray(port_aliases)||!port_aliases.every(alias=>typeof alias==='string'&&alias.trim()))) continue;
    if (waters!==undefined&&(!Array.isArray(waters)||!waters.length||
        !waters.every(water=>typeof water==='string'&&water.trim()))) continue;
    if (operator_base_only!==undefined&&(operator_base_only!==true||scope!=='charter_operator_only'||
        !Array.isArray(waters)||port_aliases!==undefined)) continue;
    if (named_guide!==undefined&&(scope!=='charter_operator_only'||typeof named_guide!=='string'||!named_guide.trim())) continue;
    let details: Pick<CharterOffering, 'species' | 'method' | 'trip' | 'waterway'> = kind==='method'?{method:value}:{species:value};
    if (kind === 'species' && relationship !== undefined) {
      if (!relationship || typeof relationship !== 'object' ||
          !('species' in relationship) || relationship.species !== value ||
          !('method' in relationship) || typeof relationship.method !== 'string' || !relationship.method.trim()) continue;
      details.method = relationship.method;
    }
    if (kind === 'trip_type') {
      if (!relationship || typeof relationship !== 'object' ||
          !('species' in relationship) || typeof relationship.species !== 'string' || !relationship.species.trim() ||
          !('waterway' in relationship) || typeof relationship.waterway !== 'string' || !relationship.waterway.trim()) continue;
      details = {species: relationship.species, trip: value, waterway: relationship.waterway};
    }
    const offering: CharterOffering = {
      operator, city, state: state === 'OR' ? 'Oregon' : 'Washington',
      ...details,
      ...(portAuthority && publicPortOrigins.has(new URL(source.url).origin) ? {portAuthorityUrl: source.url} : {}),
      ...(typeof boat === 'string' ? { boat } : {}),
      ...(scope==='operator_team'&&typeof business_id==='string'?{businessId:business_id}:{}),
      ...(Array.isArray(port_aliases)?{portAliases:port_aliases}:{}),
      ...(Array.isArray(waters)?{waters}:{}),
      ...(operator_base_only?{operatorBaseOnly:true}:{}),
      ...(typeof named_guide==='string'?{namedGuide:named_guide}:{}),
    };
    offerings.set(JSON.stringify(offering), offering);
  }
  return [...offerings.values()];
}

export const charterOfferings = approvedCharterOfferings(approved);
