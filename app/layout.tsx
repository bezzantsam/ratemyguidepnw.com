import type { Metadata } from 'next';
import Link from 'next/link';
import { BRAND_NAME, PUBLIC_ORIGIN } from '@/lib/canonical-share';
import {claimAvailability} from '@/lib/guide-claims';
import {FOOTER_STATE_LINKS} from '@/lib/markets';
import VisitBeacon from '@/components/VisitBeacon';
import WebsiteOfferLink from '@/components/WebsiteOfferLink';
import GuideFinderLauncherMount from '@/components/GuideFinderLauncherMount';
import './globals.css';
import './theme.css';

export const metadata: Metadata = {
  metadataBase: new URL(PUBLIC_ORIGIN),
  title: `${BRAND_NAME} | Fishing guide reviews`,
  applicationName: BRAND_NAME,
  openGraph: { siteName: BRAND_NAME, images: [{ url: '/share-card.png?v=2', width: 1200, height: 630, alt: `${BRAND_NAME} fishing guide directory` }] },
  description: process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED==='true'?'Browse fishing guide and charter listings by state, with transparent source information and angler reviews.':'Browse fishing guide and charter listings by state, with transparent source information. Reviews and profile claims are currently unavailable.',
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header>
          <nav className="site-navigation" aria-label="Main navigation">
            <Link className="brand" href="/">Rate Your <span>Guide</span></Link>
            <div className="site-navigation-links">
              <Link href="/states">Browse by state</Link>
              <Link href="/about">About</Link>
              <WebsiteOfferLink from="header">Guide websites</WebsiteOfferLink>
            </div>
            <Link className="site-claim" href="/for-guides">{claimAvailability().open ? 'Claim your listing' : 'For guides'}</Link>
          </nav>
        </header>
        {children}
        <GuideFinderLauncherMount />
        <footer>
          © {new Date().getFullYear()} {BRAND_NAME}{process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED==='true'?'':' · Pre-launch'}
          <nav className="footer-states" aria-label="Browse states"><p>Browse by state</p><ul>
            {FOOTER_STATE_LINKS.map(entry => <li key={entry.href}><Link href={entry.href}>{entry.state}</Link></li>)}
            <li><Link href="/states">All states</Link></li>
          </ul></nav>
          <nav className="footer-links" aria-label="Footer links">
            <Link href="/privacy">Privacy policy</Link>
            <Link href="/terms">Terms of service</Link>
          </nav>
        </footer>
        <VisitBeacon />
      </body>
    </html>
  );
}
