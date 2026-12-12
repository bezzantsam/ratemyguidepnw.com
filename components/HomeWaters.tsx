import Link from 'next/link';
import {homePlaces, type HomePlaces, type HomePlaceTile} from '@/lib/home-waters';
import {STATE_ENTRIES} from '@/lib/markets';
import {guideCount} from '@/lib/state-page';
import {scopeGeo, scopedRecords} from '@/lib/scoped-search/live';
import styles from './HomeWaters.module.css';

// Patch 46: "Browse by place" on the home page, below the hero (patch 48: Dock Talk is no longer on the home page). Server-rendered from the published listings (lib/home-waters.ts); no script.
// A group with no tiles is left out; with none at all the whole section is left out (no heading, no empty state, no sample).

function Tiles({label, tiles}: {label: string; tiles: HomePlaceTile[]}) {
  if (!tiles.length) return null;
  const id = 'home-places-' + label.toLowerCase().replace(/[^a-z]+/g, '-');
  return <div className={styles.group}>
    <h3 id={id}>{label}</h3>
    <ul className={styles.tiles} aria-labelledby={id}>
      {tiles.map(tile => <li key={tile.key}><Link className={styles.tile} href={tile.href} prefetch={false}>
        <span className={styles.name}>{tile.label}</span>
        <span className={styles.count}>{tile.detail ? tile.detail + ' · ' : ''}{guideCount(tile.count)}</span>
      </Link></li>)}
    </ul>
  </div>;
}

export function HomeWatersView({places}: {places: HomePlaces}) {
  if (!places.states.length && !places.towns.length) return null;
  return <section className={styles.places} id="browse-by-place" aria-labelledby="home-places-heading">
    <div className={styles.head}>
      <div>
        <h2 id="home-places-heading">Browse by place</h2>
        <p>Where the most guides are listed.</p>
      </div>
      <Link href="/states" prefetch={false} className={styles.all}>All states <span aria-hidden="true">›</span></Link>
    </div>
    <Tiles label="States" tiles={places.states} />
    <Tiles label="Fishing towns" tiles={places.towns} />
  </section>;
}

// The listings change only with a deployment, so the tiles are worked out once per server instance.
let cached: HomePlaces | undefined;
function livePlaces(): HomePlaces {
  try {
    cached ??= homePlaces(STATE_ENTRIES, scopedRecords(), scopeGeo);
    return cached;
  } catch {
    return {states: [], towns: []};
  }
}

export default function HomeWaters() {
  return <HomeWatersView places={livePlaces()} />;
}
