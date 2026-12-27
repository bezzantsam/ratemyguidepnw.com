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
      that profile. The evidence stays private. We email your sign-in address when we receive your claim
      and when it is decided. Approved trip offerings appear on the public listing.</p>
    <p>On listings with guide photos, anyone can see the portrait or trip photos the guide shares.
      These photos are attributed to the guide.</p>

    <p>We count daily visits, clicks on our website offer, and how many visits and website requests came from our
      ads. These are totals only, saved without your name, account, cookie or IP address.</p>

    <h2>The site assistant and trip requests</h2>
    <p>Questions you type to the site assistant are sent to our AI provider to write the answer. We may keep
      the question, the answer and the listings shown for up to 30 days to check and improve answers. They are
      saved without your name, account, cookie or IP address, so leave personal details out of your questions.</p>
    <p>Some guides accept trip requests. A request is sent only when you press <strong>Send</strong> on its
      summary. It goes to the one guide you chose, with the trip details you entered and your name and email
      address so the guide can reply to you. We never show them publicly or send them to any other guide. We
      keep the request for up to 180 days so a moderator can sort out a problem, then delete it. Rate Your
      Guide does not book trips or take payment for them.</p>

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
