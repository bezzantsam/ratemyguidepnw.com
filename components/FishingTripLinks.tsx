import Link from 'next/link';
import {fishingTripTopics} from '@/lib/fishing-trip-topics';
import styles from '@/app/explore/topics.module.css';

export default function FishingTripLinks({state}: {state?: 'WA'}) {
  const trips = fishingTripTopics.filter(trip => !state || !trip.state || trip.state === state);
  if (!trips.length) return null;
  return <section className={styles.topics} id="guided-trips" aria-labelledby="guided-trips-title">
    <h2 id="guided-trips-title">Find guides by fishing trip</h2>
    <ul>{trips.map(trip => <li key={trip.slug}>
      <Link href={trip.href}>{trip.title}</Link>
    </li>)}</ul>
  </section>;
}
