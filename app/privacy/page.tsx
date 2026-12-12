import {publicPageMetadata} from '@/lib/canonical-share';
import Link from 'next/link';

export const metadata = publicPageMetadata(
  '/privacy', 'Privacy policy | Rate Your Guide',
  'Learn how Rate Your Guide handles your account information, guide claims and angler reviews.',
);

export default function Privacy() {
  const support = process.env.RMG_PUBLIC_PRIVACY_EMAIL?.trim();
  const hasSupport = support && /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(support);
  return <main className="policy-page">
    <h1>Privacy policy</h1>
    <p>You can browse guides and read published reviews without signing in.</p>

    <h2>Your account</h2>
    <p>Rate Your Guide uses Supabase to sign you in and store your account and contributions.
      If you choose Google, Supabase receives your Google account ID, your email address and its
      verification status, and basic profile details such as your name and picture when available.
      We use this information to recognize you when you return
      and connect you to your saved guides, reviews and claims. Your browser stores your sign-in
      session. You can sign out on a shared device.</p>

    <h2>What other people can see</h2>
    <p>When a review is published, visitors can read its rating and any trip
      details or comments you include. Your account name, email address and saved guides stay private.
      Include only details you are comfortable sharing publicly.</p>
    <p>When you claim a listing, moderators use your ownership evidence to decide who can manage
      that profile. The evidence stays private. Approved trip offerings appear on the public listing.</p>
    <p>On listings with guide photos, anyone can see the portrait or trip photos the guide shares.
      These photos are attributed to the guide.</p>

    <h2>Subscriptions</h2>
    <p>Stripe collects payment details at checkout. Rate Your Guide stores Stripe identifiers and
      subscription status to connect Premium benefits to the verified listing. Your card number
      stays with Stripe.</p>
    <h2>Your choices</h2>
    <p>Manage your <Link href="/saved">saved guides</Link> or return to your published review to
      edit it. Use <strong>Report review</strong> on a published review to bring a privacy
      concern to a moderator.</p>
    <p>Guides can remove their uploads in <strong>Manage profile photos</strong>. If you appear in
      a guide’s photo and want it taken down, sign in and select <strong>Report photo</strong>.</p>
    <p>You can disconnect Rate Your Guide in your <a href="https://myaccount.google.com/connections">Google Account connections</a>.
      This stops automatic Google sign-in. Your Rate Your Guide account and contributions stay on file.
      To end the current browser session, sign out of Rate Your Guide.</p>
    {hasSupport && <p>To ask about your data or request account deletion, email{' '}
      <a href={`mailto:${support}`}>{support}</a> from your account address.</p>}
  </main>;
}
