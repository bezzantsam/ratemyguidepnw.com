import {publicPageMetadata} from '@/lib/canonical-share';
import Link from 'next/link';
import {FOUNDING_PREMIUM_OFFER} from '@/lib/guide-premium/founding-offer.mjs';

export const metadata = publicPageMetadata(
  '/terms', 'Terms of service | Rate Your Guide',
  'Read the terms for sharing reviews, claiming a fishing guide listing and managing an existing Guide Premium subscription.',
);

export default function Terms() {
  return <main className="policy-page">
    <h1>Terms of service</h1>
    <h2>Review a trip you took</h2>
    <p>Rate the guide you fished with. If you have a personal or financial connection to the business,
      mention it in your write-up. Submit one review per guide
      from your account. To update an experience you already shared, return to your review.</p>
    <p>Keep private contact details, harassment and threats out of reviews. Signed-in anglers can use <strong>Report review</strong>
      for spam, harassment, private information or a review that is not firsthand. A moderator
      can keep or remove the reported review.</p>

    <h2>Claim a listing you represent</h2>
    <p>Request access only for a guide or business you are authorized to represent. Provide accurate
      ownership evidence. If your claim is approved, describe the trips you actually offer and
      keep the fishing areas, methods and equipment on your profile accurate.</p>
    <h2>Guide Premium subscriptions</h2>
    <p>Existing Guide Premium subscriptions stay optional. Those subscriptions use the founding captain rate of {FOUNDING_PREMIUM_OFFER.priceLabel} per verified listing.
      Stripe shows the total before payment. A subscription renews each year until it is cancelled.
      Open <strong>Manage billing</strong> on the listing to stop the next renewal. Premium stays
      through the end of the year already paid for.</p>
    <p>Sponsored placements are labeled. Anglers’ ratings stay independent of a guide’s subscription.</p>
    <h2>Share photos on your guide profile</h2>
    <p>Upload photos you took or have permission to publish. Ask everyone recognizable in a photo
      for permission to display it publicly on your listing. For anyone under 18, get permission
      from their parent or guardian first.</p>
    <p>See the <Link href="/privacy">privacy policy</Link> for how account information, claim
      evidence and reviews are handled.</p>
  </main>;
}
