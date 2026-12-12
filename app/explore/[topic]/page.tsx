import Link from 'next/link';
import {notFound} from 'next/navigation';
import {publicPageMetadata} from '@/lib/canonical-share';
import {fishingTripTopics} from '@/lib/fishing-trip-topics';
import ConditionsNow from '@/components/ConditionsNow';
import styles from '../topics.module.css';

export const dynamicParams = false;
export function generateStaticParams() {
  return fishingTripTopics.map(({slug}) => ({topic: slug}));
}

type Props = {params: Promise<{topic: string}>};
async function findTopic({params}: Props) {
  const {topic} = await params;
  return fishingTripTopics.find(item => item.slug === topic) ?? notFound();
}

export async function generateMetadata(props: Props) {
  const trip = await findTopic(props);
  return publicPageMetadata(trip.href, trip.title + ' | Rate Your Guide', trip.description);
}

export default async function FishingTripPage(props: Props) {
  const trip = await findTopic(props);
  return <main className={styles.main}>
    <Link className={styles.back} href="/explore#guided-trips">Explore guided fishing trips</Link>
    <p className="eyebrow">{trip.region}</p>
    <h1>{trip.title}</h1>
    <p className="lead">{trip.description}</p>
    <p>{trip.planning}</p>
    <ConditionsNow place={trip.slug} />
    <h2 className={styles.heading}>Guide listings ({trip.guides.length})</h2>
    <ul className={styles.guides}>
      {trip.guides.map(guide => <li key={guide.href}>
        <h3><Link href={guide.href} prefetch={false}>{guide.name}</Link></h3>
        {guide.business && <p className={styles.business}>{guide.business}</p>}
        <ul className={styles.facts}>{guide.facts.map(fact =>
          <li key={JSON.stringify(fact)}>{fact.business ? 'Business advertises' : 'Guide advertises'}{' '}
            {fact.species.toLowerCase()}{fact.water && <> · {fact.water}</>}
            {fact.city && <> · {fact.city}</>}</li>)}</ul>
      </li>)}
    </ul>
    <Link className={styles.back} href="/guides">Search the full guide directory</Link>
  </main>;
}
