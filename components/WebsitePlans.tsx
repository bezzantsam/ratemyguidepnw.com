import {WEBSITE_PLANS, annualPrice} from '@/lib/website-plans/plans.mjs';
import WebsiteRequestForm from './WebsiteRequestForm';

const usd = (n: number) => '$' + n.toLocaleString('en-US');

export default function WebsitePlans() {
  return <section id="websites" className="website-plans" aria-labelledby="website-plans-title">
    <h2 id="website-plans-title">Plans and prices</h2>
    <p className="lead">A professional site for your guide business, built and hosted for you. Keep your Rate Your Guide
      listing free either way. Your plan never changes your rating or where you appear in search.</p>
    <div className="website-plan-grid">
      {WEBSITE_PLANS.map(plan => <article key={plan.id} className="website-plan">
        <h3>{plan.name}</h3>
        {plan.comingSoon ? <p className="website-plan-price"><strong>Coming soon</strong></p> : <>
          <p className="website-plan-price"><strong>{usd(plan.monthly)}</strong> per month</p>
          <p className="website-plan-note">or {usd(annualPrice(plan.monthly))} per year (two months free)</p>
        </>}
        <p>{plan.summary}</p>
        <ul>{plan.features.map(feature => <li key={feature}>{feature}</li>)}</ul>
      </article>)}
    </div>
    <p className="website-plan-note">No setup fee. Monthly plans can be cancelled any time. If you already own a domain,
      it stays registered to you.</p>
    <h3 id="website-request">Get started</h3>
    <p>Tell us about your business. We’ll personally review your request and email you a checkout link.
      You won’t be charged until you approve it.</p>
    <WebsiteRequestForm/>
  </section>;
}
