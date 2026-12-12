import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {handleBilling} from '../../lib/guide-premium/billing.mjs';
import {handleStripeWebhook} from '../../lib/guide-premium/webhook.mjs';
import {handlePremiumBooking} from '../../lib/premium-booking/handler.mjs';
import {handleGuideReviewReplies} from '../../lib/guide-review-replies/handler.mjs';

const [, , socket, psql] = process.argv;
assert.match(socket ?? '', /^\/tmp\/ryg-premium\.[A-Za-z0-9]+$/);
const env = {
  NEXT_PUBLIC_SUPABASE_URL:'http://localhost:9999', NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture-public',
  SUPABASE_SERVICE_ROLE_KEY:'fixture-service', NEXT_PUBLIC_SITE_URL:'https://directory.example',
  STRIPE_SECRET_KEY:'sk_test_synthetic', STRIPE_WEBHOOK_SECRET:'whsec_synthetic',
  STRIPE_PREMIUM_ANNUAL_PRICE_ID:'price_fixture', RMG_PREMIUM_BILLING_ENABLED:'true', RMG_PREMIUM_WEBHOOK_ENABLED:'true',
  RMG_CLAIMS_ENABLED:'true', RMG_LAUNCH_ENABLED:'true', NEXT_PUBLIC_RMG_PREMIUM_REPLIES_ENABLED:'true',
};
const owner = '00000000-0000-0000-0000-000000000005';
const reviewId = '30000000-0000-0000-0000-000000000001';
const listing = {jurisdiction:'OR',sourceId:'OG.0000001'};

function query(sql, variables = []) {
  return spawnSync(psql, ['-XAtq', '-v','ON_ERROR_STOP=1', '-v','VERBOSITY=verbose',
    '-h',socket,'-U','audit_owner','-d','postgres', ...variables], {input:sql, encoding:'utf8'});
}
function queryValue(sql) {
  const result = query(sql);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// Mimic getUser and PostgREST's role selection, named arguments, SQLSTATE and JSON response.
// All RPCs execute the installed SQL, including per-request transaction and role isolation.
function createClient(url, key, options) {
  assert.equal(url, env.NEXT_PUBLIC_SUPABASE_URL);
  const bearer = options.global?.headers?.Authorization;
  assert.ok(!bearer || bearer === 'Bearer fixture-owner');
  assert.ok([env.NEXT_PUBLIC_SUPABASE_ANON_KEY, env.SUPABASE_SERVICE_ROLE_KEY].includes(key));
  const role = key === env.SUPABASE_SERVICE_ROLE_KEY ? 'service_role' : (bearer ? 'authenticated' : 'anon');
  return {
    auth:{getUser:async token => {
      assert.equal(role, 'authenticated');
      assert.equal(token, 'fixture-owner');
      const user = queryValue(`SELECT json_build_object('id',id,'is_anonymous',is_anonymous,'email_confirmed_at',email_confirmed_at)
        FROM auth.users WHERE id='${owner}';`);
      return {data:{user}};
    }},
    rpc:async (name, params) => {
      assert.match(name, /^rmg_[a-z_]+_v1$/);
      const variables = [];
      const args = Object.entries(params).map(([key,value]) => {
        assert.match(key, /^p_[a-z_]+$/);
        if (value === null) return key + ' => NULL';
        const argument = ":'" + key + "'";
        if (Array.isArray(value)) {
          assert.ok(key === 'p_sources' || key === 'p_review_ids');
          variables.push('-v',key+'='+JSON.stringify(value));
          const cast = key === 'p_review_ids' ? 'uuid[]' : 'text[]';
          return key + ' => ARRAY(SELECT jsonb_array_elements_text('+argument+'::jsonb))::'+cast;
        }
        variables.push('-v',key+'='+String(value));
        return key + ' => ' + argument;
      });
      const statement = `BEGIN;
        SET LOCAL ROLE ${role};
        SET LOCAL request.jwt.claim.sub='${role === 'authenticated' ? owner : ''}';
        SELECT coalesce(to_jsonb(public.${name}(${args.join(',')})), 'null'::jsonb);
        COMMIT;`;
      const result = query(statement, variables);
      if (result.status === 0) return {data:JSON.parse(result.stdout), error:null};
      const code = result.stderr.match(/ERROR:\s+([A-Z0-9]{5}):/)?.[1];
      assert.ok(code, result.stderr);
      return {data:null, error:{code}};
    },
  };
}

let time = Math.floor(Date.now() / 1000);
const period = {start:time-60, end:time+365*86400};
const price = {id:'price_fixture',object:'price',active:true,livemode:false,type:'recurring',currency:'usd',billing_scheme:'per_unit',currency_options:null,unit_amount:1999,
  recurring:{interval:'year',interval_count:1,usage_type:'licensed'}};
const charge = {object:'charge',id:'ch_smoke',livemode:false,customer:'cus_smoke',invoice:'in_smoke',
  status:'succeeded',paid:true,captured:true,disputed:false,amount_refunded:0};
const invoice = {object:'invoice',id:'in_smoke',livemode:false,customer:'cus_smoke',subscription:'sub_smoke',
  status:'paid',paid_out_of_band:false,amount_paid:1999,amount_remaining:0,charge,
  lines:{data:[{type:'subscription',subscription_item:'si_smoke',price,amount:1999,quantity:1,proration:false,period}]}};
const providerSubscription = {object:'subscription',id:'sub_smoke',livemode:false,status:'active',customer:'cus_smoke',
  current_period_start:period.start,current_period_end:period.end,latest_invoice:invoice,collection_method:'charge_automatically',
  items:{data:[{id:'si_smoke',price,quantity:1}],has_more:false},metadata:{}};
let checkout;
async function stripeFixture(input, options) {
  const url = new URL(input);
  assert.equal(url.origin,'https://api.stripe.com');
  if (url.pathname === '/v1/prices/price_fixture') return Response.json(price);
  if (url.pathname === '/v1/checkout/sessions' && options.method === 'POST') {
    const binding = options.body.get('client_reference_id');
    assert.ok(binding);
    assert.equal(options.body.get('line_items[0][price]'), price.id);
    assert.equal(options.body.get('subscription_data[metadata][binding_id]'), binding);
    assert.equal(options.headers['Idempotency-Key'], 'rmg-premium-annual-' + binding);
    if (checkout) {
      assert.equal(checkout.client_reference_id,binding);
      return Response.json(checkout);
    }
    providerSubscription.metadata.binding_id = binding;
    checkout = {object:'checkout.session',id:'cs_smoke',livemode:false,client_reference_id:binding,
      mode:'subscription',status:'open',currency:'usd',amount_total:1999,amount_subtotal:1999,customer:'cus_smoke',subscription:'sub_smoke',url:'https://checkout.stripe.com/c/pay/test-only'};
    return Response.json(checkout);
  }
  if (url.pathname === '/v1/checkout/sessions' && url.searchParams.get('subscription') === 'sub_smoke')
    return Response.json({data:[checkout],has_more:false});
  if (url.pathname === '/v1/subscriptions/sub_smoke') return Response.json(providerSubscription);
  if (url.pathname === '/v1/invoices/' + invoice.id) return Response.json(invoice);
  throw Error('Unexpected Stripe fixture request ' + url.pathname);
}

function post(body, authorized = false) {
  return new Request('http://localhost/fixture', {method:'POST',headers:{'content-type':'application/json',
    ...(authorized && {authorization:'Bearer fixture-owner'})}, body:JSON.stringify(body)});
}
async function json(response, status = 200) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}
const resolveSource = (j,s) => j === listing.jurisdiction && s === listing.sourceId ? s : null;
const billing = {createClient,env,pilotEnabled:true,resolveSource,fetchImpl:stripeFixture};
async function booking(action, extra = {}, status = 200) {
  const request = post({...listing,action,...extra},!['public','public_links'].includes(action));
  return json(await handlePremiumBooking(request,createClient,env,true,resolveSource),status);
}
async function replies(operation, extra, status = 200) {
  const request = post({...listing,operation,...extra},operation !== 'read');
  return json(await handleGuideReviewReplies(request,createClient,env,() => null,true),status);
}
async function deliver(eventId, type, object) {
  const body = JSON.stringify({id:eventId,object:'event',created:time,type,livemode:false,api_version:'2024-06-20',data:{object}});
  const signature = createHmac('sha256',env.STRIPE_WEBHOOK_SECRET).update(time + '.' + body).digest('hex');
  const request = new Request('http://localhost/fixture-webhook',{method:'POST',
    headers:{'stripe-signature':`t=${time},v1=${signature}`},body});
  assert.deepEqual(await json(await handleStripeWebhook(request,{...billing,now:()=>time*1000})), {received:true});
}
async function sponsored() {
  const guest = createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{});
  const {data,error} = await guest.rpc('rmg_sponsored_search_matches_v1',{p_sources:[listing.sourceId,'OG.0000002']});
  assert.equal(error,null);
  return data;
}

const bookingUrl = 'https://book.fixture-guide.com/reservations';
const websiteUrl = 'https://www.fixture-guide.com/';
const websiteInstalled = queryValue("SELECT to_jsonb(to_regprocedure('public.rmg_public_premium_links_v1(text,text)') IS NOT NULL);");
const websiteClick = () => handlePremiumBooking(new Request('http://127.0.0.1/fixture?' +
  new URLSearchParams({...listing, destination:'website'})), createClient,env,true,resolveSource);
const reply = {reviewId, body:'Thank you for coming out with us.'};
const unchangedReview = () => queryValue(`SELECT to_jsonb(r) FROM public.reviews r WHERE id='${reviewId}';`);
const initialReview = unchangedReview();

assert.equal((await booking('get')).active,false);
assert.deepEqual(await json(await handleBilling(post({...listing,action:'checkout'},true),billing)), {url:checkout.url});
assert.deepEqual(await booking('public'),{bookingUrl:null});
assert.deepEqual(await sponsored(),[]);
// A new catalog price is offered while the already-created session is still open.
env.STRIPE_PREMIUM_ANNUAL_PRICE_ID = 'price_replacement';
price.active = false;
assert.deepEqual(await json(await handleBilling(post({...listing,action:'checkout'},true),billing)), {url:checkout.url});
checkout.status = 'complete';
await deliver('evt_smokePaid','checkout.session.completed',checkout);
await deliver('evt_smokePaid','checkout.session.completed',checkout);
assert.deepEqual(await booking('save',{bookingUrl}),{active:true,bookingUrl,checkoutAvailable:false,canManageBilling:true});
if (websiteInstalled) {
  assert.equal((await booking('save_link',{kind:'website',url:websiteUrl})).bookingUrl, bookingUrl);
  assert.equal((await booking('get_links')).websiteUrl, websiteUrl);
  assert.deepEqual(await booking('public_links'), {bookingUrl,websiteUrl});
  assert.equal((await websiteClick()).headers.get('Location'), websiteUrl);
  await booking('save',{bookingUrl:'https://WWW.FIXTURE-GUIDE.com:443'});
  assert.equal((await booking('get_links')).websiteUrl, websiteUrl);
  assert.equal((await booking('public_links')).websiteUrl, null);
  assert.equal((await websiteClick()).status, 404);
  await booking('save',{bookingUrl});
}
assert.deepEqual(await replies('save',reply),reply);
assert.deepEqual(await booking('public'),{bookingUrl});
assert.deepEqual(await replies('read',{reviewIds:[reviewId]}),{items:[reply],canReply:false});
assert.deepEqual(await sponsored(),[listing.sourceId]);

// Renew the grandfathered membership at its pinned price after another catalog change.
env.STRIPE_PREMIUM_ANNUAL_PRICE_ID = 'price_nextyear';
time = period.end;
period.start = time;
period.end = time + 365*86400;
providerSubscription.current_period_start = period.start;
providerSubscription.current_period_end = period.end;
invoice.id = 'in_renewal';
charge.id = 'ch_renewal';
charge.invoice = invoice.id;
await deliver('evt_smokeRenewal','invoice.paid',invoice);
const receipt = queryValue(`SELECT json_build_object('price',price_id,'end',extract(epoch FROM paid_until)::bigint)
  FROM rmg_private.premium_bindings_v1 WHERE subscription_id='sub_smoke';`);
assert.deepEqual(receipt,{price:'price_fixture',end:period.end});

// A pause in sales does not pause refunds on existing paid accounts.
env.RMG_PREMIUM_BILLING_ENABLED = 'false';
delete env.STRIPE_PREMIUM_ANNUAL_PRICE_ID;
charge.amount_refunded = invoice.amount_paid;
await deliver('evt_smokeRefund','charge.refunded',charge);
assert.deepEqual(await booking('public'),{bookingUrl:null});
assert.deepEqual(await replies('read',{reviewIds:[reviewId]}),{items:[],canReply:false});
assert.deepEqual(await sponsored(),[]);
assert.equal((await booking('get')).active,false);
await booking('save',{bookingUrl},403);
if (websiteInstalled) {
  assert.deepEqual(await booking('public_links'), {bookingUrl:null,websiteUrl:null});
  assert.equal((await websiteClick()).status, 404);
  await booking('save_link',{kind:'website',url:null},403);
}
await replies('save',reply,403);
assert.deepEqual(unchangedReview(),initialReview);
console.log('PASS: real PostgreSQL checkout, signed synthetic payment, public links/reply/placement, grandfathered renewal, refund with sales paused and denial');
