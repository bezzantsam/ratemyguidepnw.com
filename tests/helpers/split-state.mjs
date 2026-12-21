// A large state lists its cards on its region pages (/<state>/areas/<region>[/<page>]), not on the state page. These helpers render those pages.
import assert from 'node:assert/strict';
import {collect, expandingRuntime, loadGraph} from './ts-load.mjs';

const externals = {'react/jsx-runtime': expandingRuntime, '@/components/StateCardRatings': {__esModule: true, default: props => ({type: 'StateCardRatings', props})}, 'next/navigation': {notFound: () => { throw new Error('404'); }}};
let loaded;
const modules = () => loaded ??= {
  data: loadGraph('lib/state-areas-data.ts'), areas: loadGraph('lib/state-areas.ts'), component: loadGraph('components/StateAreaPage.tsx', {externals}).default,
};
export const isSplit = slug => modules().areas.isSplitState(slug);
export const areaHref = (slug, region, page) => modules().areas.areaPath(slug, region, page);

/** Every region page of one state: [{path, region, page, nodes}]. */
export const areaPages = slug => {
  const {data, areas, component} = modules();
  return data.allAreaPages().filter(entry => entry.slug === slug).map(({region, page}) => ({
    path: areas.areaPath(slug, region, page), region, page,
    nodes: collect(component(data.findAreaPage(slug, region, page > 1 ? [String(page)] : undefined))),
  }));
};

/** The cards of all the state's region pages, put back in the order of `ids`. Fails unless each id is listed exactly once. */
export function splitCards(slug, ids) {
  const cards = areaPages(slug).flatMap(page => page.nodes.filter(node => node.type === 'article'));
  const byId = new Map(cards.map(card => [card.props['aria-labelledby'], card]));
  assert.equal(byId.size, cards.length, slug + ': a card is listed once');
  assert.deepEqual([...byId.keys()].sort(), ids.map(id => id + '-heading').sort(), slug + ': every card is on a region page');
  return ids.map(id => byId.get(id + '-heading'));
}
