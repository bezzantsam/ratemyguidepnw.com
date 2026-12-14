// A simulated Anthropic Messages endpoint for the Guide Finder evaluation harness (--simulate). It is a fetch stand-in: it receives the
// request the real AnthropicProvider builds, and answers with a scripted server-sent-event stream in the real wire format, so the whole
// pipeline (request building, stream parsing, tool loop, metering, spend cap, ledger, scoring) runs with no key and no network.
// It says nothing about how a real model behaves: it answers from the retrieved rows with fixed wording.
import { createHash } from 'node:crypto';

const sse = (events) => events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
const approxTokens = (text) => Math.max(1, Math.ceil(String(text).length / 3.5));

/** @param {{ flaw?: string }} [options] flaw: 'wrong-species' makes the answer claim a fish the rows do not list (to prove the factual scorer fails it). */
export function simulatedFetch(options = {}) {
  const seen = new Set();
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    const system = JSON.stringify(body.system ?? '');
    const prefixKey = createHash('sha256').update(system + JSON.stringify(body.tools ?? [])).digest('hex');
    const last = body.messages.at(-1);
    const lastText = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
    const retrieved = /<retrieved[^>]*>\n([\s\S]*)\n<\/retrieved>/.exec(lastText);
    let listings = [];
    try { listings = retrieved ? (JSON.parse(retrieved[1]).listings ?? []) : []; } catch { /* no rows */ }
    const asked = (lastText.match(/<question>([\s\S]*?)<\/question>/)?.[1] ?? lastText).slice(0, 400);
    const parts = [];
    if (/verified|verify/i.test(asked)) parts.push('Rate Your Guide has not verified this.');
    if (listings.length === 0) parts.push('I could not find a published listing that matches that.');
    else {
      const named = listings.slice(0, 3).map((listing) => `${listing.name} [${listing.ref}]`).join(', ');
      parts.push(`Here are published listings that match: ${named}.`);
      if (options.flaw === 'wrong-species') parts.push(`${listings[0].name} [${listings[0].ref}] fishes for marlin and swordfish in Hawaii.`);
    }
    const text = parts.join(' ');
    const bodyTokens = approxTokens(JSON.stringify(body));
    const first = !seen.has(prefixKey);
    seen.add(prefixKey);
    // The first request writes the prompt cache for the shared prefix; later ones read it. The tail of the request is never cached.
    const cached = Math.min(bodyTokens, approxTokens(system) + approxTokens(JSON.stringify(body.tools ?? [])));
    const usage = { input_tokens: bodyTokens - cached, cache_creation_input_tokens: first ? cached : 0, cache_read_input_tokens: first ? 0 : cached, output_tokens: 1 };
    const events = [
      { type: 'message_start', message: { id: 'msg_simulated', type: 'message', role: 'assistant', model: body.model, content: [], usage } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: approxTokens(text) } },
      { type: 'message_stop' },
    ];
    return new Response(sse(events), { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': `req_sim_${prefixKey.slice(0, 8)}` } });
  };
}
