import {createClient} from '@supabase/supabase-js';
import {FOUNDING_OFFER, GUIDE_SITE_DEMO_URL, WEBSITE_PLANS, annualPrice} from '@/lib/website-plans/plans.mjs';
import {foundingHeadline, foundingSpots} from '@/lib/website-plans/founding.mjs';
import WebsiteRequestForm from './WebsiteRequestForm';

const usd = (n: number) => '$' + n.toLocaleString('en-US');

export default async function WebsitePlans() {
  // Shown only while spots remain; hidden whenever the count cannot be read.
  const founding = await foundingSpots({createClient, env: process.env, signal: AbortSignal.timeout(3000)});
  return <section id="websites" className="website-plans" aria-labelledby="website-plans-title">
    <h2 id="website-plans-title">Need a website? We’ll build it.</h2>
    <p className="lead">A professional site for your guide business, built and hosted for you. Keep your Rate Your Guide
      listing free either way. Your plan never changes your rating or where you appear in search.</p>
    <aside className="website-demo" aria-label="Live guide site demo">
      <p><strong>See what you’re getting.</strong> Preview a finished guide site before you request yours.</p>
      <p><a className="website-demo-link" href={GUIDE_SITE_DEMO_URL} target="_blank" rel="noopener noreferrer">
        Preview a live guide site<span className="sr-only"> (opens in a new tab)</span></a></p>
    </aside>
    {founding && <div className="website-founding" role="note">
      <p><strong>{foundingHeadline(founding)}</strong></p>
      <p>For the first {founding.cap} guides who subscribe. Your card is saved at checkout but not charged
        for {FOUNDING_OFFER.trialDays} days. After that your plan renews at its normal price. Cancel any time before
        then and you pay nothing.</p>
    </div>}
    <div className="website-plan-grid">
      {WEBSITE_PLANS.map(plan => <article key={plan.id} className="website-plan">
        <h3>{plan.name}</h3>
        {plan.comingSoon ? <p className="website-plan-price"><strong>Coming soon</strong></p> : <>
          <p className="website-plan-price"><strong>{usd(plan.monthly)}</strong> per month</p>
          <p className="website-plan-note">or {usd(annualPrice(plan.monthly))} per year (two months free)</p>
        </>}
        {founding && !plan.comingSoon && <p className="website-plan-founding">Founding guides: first {FOUNDING_OFFER.trialDays} days free,
          then {usd(plan.monthly)}/month (or {usd(annualPrice(plan.monthly))}/year). Cancel any time before then and you
          pay nothing.</p>}
        <p>{plan.summary}</p>
        <ul>{plan.features.map(feature => <li key={feature}>{feature}</li>)}</ul>
      </article>)}
    </div>
    <p className="website-plan-note">No setup fee. Monthly plans can be cancelled any time. If you already own a domain,
      it stays registered to you.</p>
    <h3 id="website-request">Get started</h3>
    <p>Tell us about your business. We’ll personally review your request and email a checkout link.
      You won’t be charged until you approve it.</p>
    <WebsiteRequestForm/>
  </section>;
}
