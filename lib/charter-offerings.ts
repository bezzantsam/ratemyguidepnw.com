import { oregonDepartureTown, directoryGearOption, hasDirectoryTripFilters, directoryMethodSummary, directorySourcedMethodLabel, directoryTripSummary, directorySpeciesLabels, fisheryAtPort, matchesFisherySearch, isDirectoryTackleQuery, liveBaitTunaFilters, normalizeGuideSearch, charterDeparturePorts, matchesDeparturePort, matchesDirectoryWater } from './directory-query';
import type { DirectoryState } from './directory-url';

export type CharterOffering = {
  operator: string;
  city: string;
  state: 'Oregon' | 'Washington';
  species?: string;
  method?: string;
  trip?: string;
  waterway?: string;
  portAuthorityUrl?: string;
  boat?: string;
  businessId?: string;
  portAliases?: string[];
  waters?: string[];
  operatorBaseOnly?: boolean;
  namedGuide?: string;
};

export function charterPorts(offer: CharterOffering): string[] {
  return [...offer.city.split(' or '), ...(offer.portAliases??[]), ...(offer.waters??[])];
}

export function charterSummary({trip,species,method}:CharterOffering):string|undefined {
  const target=(trip&&directoryTripSummary(trip))||(species&&directoryTripSummary(species));
  const technique=method&&directoryMethodSummary(method);
  if(target&&technique&&target!==technique)return target+' · '+technique;
  return target||technique||undefined;
}

export function filterCharterOfferings(offerings: CharterOffering[], requested: DirectoryState, guidePorts: string[] = [], tackleDiscovery=false) {
  const filters=liveBaitTunaFilters(requested);
  if (!filters || filters.area !== 'All areas' || hasDirectoryTripFilters(filters) || filters.month || filters.unavailableFilter) return [];
  const selectedMethod = directorySourcedMethodLabel(filters.method);
  const linkedGear = directoryGearOption(filters.method);
  const query = normalizeGuideSearch(filters.query);
  const tackleQuery=tackleDiscovery&&isDirectoryTackleQuery(filters.query);
  const portSearch = query ? fisheryAtPort(query, [...guidePorts, ...offerings.flatMap(charterPorts)], filters.method, filters.species) : null;
  return offerings.filter(offer => {
    const {operator, city, state, boat, species, method, trip, waterway}=offer;
    if ((filters.state !== 'All' && filters.state !== state) ||
        (filters.departurePort && !matchesDeparturePort(charterDeparturePorts(offer),filters.departurePort,state==='Oregon'?'OR':'WA')) ||
        (filters.waterway !== 'All advertised waters' && ![...(waterway?[waterway]:[]),...(offer.waters??[])]
          .some(water=>matchesDirectoryWater(water,filters.waterway,state==='Oregon'?'OR':'WA'))) ||
        (filters.species !== 'All species' && !directorySpeciesLabels(species?[species]:[]).includes(filters.species)) ||
        (filters.method !== 'All methods' && (!method || !selectedMethod || selectedMethod!==directorySourcedMethodLabel(method)))) return false;
    if (!query) return true;
    if (oregonDepartureTown(query)) return matchesDeparturePort(charterDeparturePorts(offer),query,state==='Oregon'?'OR':'WA');
    if (tackleQuery) return normalizeGuideSearch(operator)===query;
    const labels=[species, method, trip].filter((label):label is string=>Boolean(label));
    const matchesFishery = (term: string) => {
      if (linkedGear && directoryGearOption(term)?.id === linkedGear.id) return true;
      return matchesFisherySearch(term, labels, method ? [method] : []);
    };
    if (portSearch) {
      const ports=offer.operatorBaseOnly?(offer.waters??[]):charterPorts(offer);
      const matched=oregonDepartureTown(portSearch.city)
        ?matchesDeparturePort(charterDeparturePorts(offer),portSearch.city,state==='Oregon'?'OR':'WA')
        :ports.some(port=>normalizeGuideSearch(port)===portSearch.city);
      return matched&&matchesFishery(portSearch.term)===true;
    }
    const fishery = matchesFishery(query);
    if (fishery !== null) return fishery;
    const terms = normalizeGuideSearch([operator, city, state, boat, ...labels].filter(Boolean).join(' '));
    return query.split(' ').every(term => terms.includes(term));
  });
}
