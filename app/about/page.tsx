import {publicPageMetadata} from '@/lib/canonical-share';
export const metadata = publicPageMetadata(
  '/about', 'About Rate Your Guide',
  'Learn how Rate Your Guide helps anglers find fishing guides and share firsthand trip reviews.',
);

export default function About() {
  return <main>
    <h1>About</h1>
    <p className="lead">Rate Your Guide helps anglers find fishing guides, read reviews, and share their experiences. Our goal is to make choosing a fishing guide easier and more transparent.</p>
    {process.env.RMG_LAUNCH_ENABLED === 'true' && <p><a href="/reviews">Read Oregon and Washington fishing guide reviews</a></p>}
  </main>;
}
