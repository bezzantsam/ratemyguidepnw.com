const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const isListingId = id => typeof id === 'string' && idPattern.test(id);
const isState = state => state === 'OR' || state === 'WA';

function json(value, status = 200) {
  return Response.json(value, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
}
const fail = (status, error) => json({error}, status);
const unavailable = () => fail(503, 'service_unavailable');

function field(value, max, min = 0) {
  if (value == null) return min ? undefined : null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const size = Array.from(text).length;
  if (size < min || size > max || /[\u0000-\u001f\u007f]/u.test(text)) return undefined;
  return text || null;
}

function website(value) {
  const text = field(value, 500);
  if (!text) return text;
  try {
    const url = new URL(text);
    return /^https?:\/\//i.test(text) && ['https:', 'http:'].includes(url.protocol) &&
      !url.username && !url.password ? text : undefined;
  } catch { return undefined; }
}

function validKeys(input, keys) {
  return Object.keys(input).every(key => key === 'operation' || keys.includes(key));
}

export async function readListingJson(req) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let text = '', size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8192) { await reader.cancel(); return null; }
    text += decoder.decode(value, {stream: true});
  }
  return JSON.parse(text + decoder.decode());
}

function dbFailure(error) {
  switch (error?.code) {
    case '42501': return fail(403, 'forbidden');
    case '22023': case '22P02': case '23514': return fail(400, 'invalid_input');
    case 'P0002': return fail(404, 'not_found');
    case '23505': case 'P0001': case 'P4090': return fail(409, 'conflict');
    case 'P4290': return fail(429, 'rate_limited');
    default: return unavailable();
  }
}

function projection(row) {
  if (!row || !isListingId(row.id) || !isState(row.state)) return null;
  const name = field(row.name, 120, 2), area = field(row.area, 100);
  return name && area !== undefined ? {id: row.id, name, state: row.state, area} : null;
}

export function listingClient(createClient, env, token) {
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!key || !env.NEXT_PUBLIC_SUPABASE_URL) return null;
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
    global: {headers: token ? {Authorization: 'Bearer ' + token} : {}}
  });
}

export async function readPublicListing(client, id) {
  const {data, error} = await client.rpc('rmg_public_suggested_listing_v1', {p_id: id});
  if (error) throw new Error('Listing temporarily unavailable');
  if (data === null) return null;
  const item = projection(data);
  if (!item || item.id !== id) throw new Error('Invalid public listing');
  return item;
}

export async function handleListings(req, createClient, env, existingPath) {
  if (env.RMG_GUIDE_SUGGESTIONS_ENABLED !== 'true') return unavailable();
  try {
    if (req.method === 'GET') {
      const query = new URL(req.url).searchParams;
      const after = query.get('after');
      if ([...query.keys()].some(k => k !== 'after') || query.getAll('after').length > 1 ||
          (after !== null && !isListingId(after))) return fail(400, 'invalid_input');
      const client = listingClient(createClient, env);
      if (!client) return unavailable();
      const {data, error} = await client.rpc('rmg_public_suggested_listings_v1', {p_after: after, p_limit: 100});
      if (error) return dbFailure(error);
      if (!Array.isArray(data) || data.length > 100) return unavailable();
      const items = data.map(projection);
      if (items.some((item, i) => !item || item.id <= (i ? items[i - 1].id : after || ''))) return unavailable();
      return json({items, nextCursor: items.length === 100 ? items.at(-1).id : null});
    }
    if (req.method !== 'POST') return fail(405, 'method_not_allowed');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415, 'json_required');
    const token = req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) return fail(401, 'sign_in_required');
    let input;
    try { input = await readListingJson(req); } catch { return fail(400, 'invalid_input'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400, 'invalid_input');
    const client = listingClient(createClient, env, token);
    if (!client) return unavailable();
    const auth = await client.auth.getUser(token);
    if (auth.error?.status >= 500 || (auth.error && !auth.error.status)) return unavailable();
    if (auth.error || !auth.data.user || auth.data.user.is_anonymous || !auth.data.user.email_confirmed_at) return fail(401, 'sign_in_required');
    let rpc, args;
    if (input.operation === 'submit') {
      const name = field(input.name, 120, 2), area = field(input.area, 100), site = website(input.website);
      if (!validKeys(input, ['requestId','state','name','area','website']) || !isListingId(input.requestId) ||
          !isState(input.state) || !name || area === undefined || site === undefined) return fail(400, 'invalid_input');
      rpc = 'rmg_listing_suggest_v1';
      args = {p_request_id: input.requestId, p_name: name, p_state: input.state, p_area: area, p_website: site};
    } else if (input.operation === 'queue') {
      const {limit = 25, offset = 0} = input;
      if (!validKeys(input, ['limit','offset']) || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
          !Number.isInteger(offset) || offset < 0 || offset > 10000) return fail(400, 'invalid_input');
      rpc = 'rmg_listing_queue_v1';
      args = {p_limit: limit, p_offset: offset};
    } else if (input.operation === 'decide' && isListingId(input.id)) {
      const {action, id} = input;
      const keys = action === 'publish' ? ['name','state','area'] : action === 'link' ? ['existingPath'] : [];
      if (!validKeys(input, ['action','id',...keys]) || !['publish','link','reject'].includes(action)) return fail(400, 'invalid_input');
      args = {p_id:id, p_action:action, p_name:null, p_state:null, p_area:null, p_existing_path:null};
      if (action === 'publish') {
        const name = field(input.name, 120, 2), area = field(input.area, 100);
        if (!name || !isState(input.state) || area === undefined) return fail(400, 'invalid_input');
        Object.assign(args, {p_name:name, p_state:input.state, p_area:area});
      }
      if (action === 'link') {
        const path = input.existingPath;
        if (typeof path !== 'string' || path.length > 160 || !(existingPath(path) ||
            (path.startsWith('/listings/') && isListingId(path.slice('/listings/'.length))))) return fail(400, 'invalid_input');
        args.p_existing_path = path;
      }
      rpc = 'rmg_listing_decide_v1';
    } else return fail(400, 'invalid_input');
    const {data, error} = await client.rpc(rpc, args);
    if (error) return dbFailure(error);
    if (input.operation === 'queue') {
      if (!Array.isArray(data) || data.length > args.p_limit) return unavailable();
      const items = [];
      for (const row of data) {
        const item = projection(row), site = website(row?.website);
        if (!item || site === undefined) return unavailable();
        items.push({...item, website:site});
      }
      return json({items});
    }
    const status = input.operation === 'submit' ? 'pending' : {publish:'published',link:'linked',reject:'rejected'}[input.action];
    if (!isListingId(data?.id) || data.status !== status || (input.id && data.id !== input.id)) return unavailable();
    return json({id:data.id, status, ...(status === 'published' && isListingId(data.listingId) ? {listingId:data.listingId} : {})});
  } catch { return unavailable(); }
}
