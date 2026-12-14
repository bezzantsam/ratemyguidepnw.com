// Request-shape tests for the two real providers and the Supabase counter
// store, run entirely offline against a fake fetch. They pin what this code
// SENDS and how it READS a response in the documented shape; they cannot prove
// the live services accept it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SYSTEM_PROMPT } from '../../lib/guide-finder/prompt';
import { ProviderError } from '../../lib/guide-finder/provider';
import type { StartRequest } from '../../lib/guide-finder/provider';
import { ANTHROPIC_VERSION, AnthropicProvider } from '../../lib/guide-finder/provider-anthropic';
import { OpenAIProvider } from '../../lib/guide-finder/provider-openai';
import { COUNTER_RPC, SupabaseCounterStore } from '../../lib/guide-finder/rate-limit-supabase';
import { getCatalog } from '../../lib/guide-finder/search';
import { TOOL_DEFS } from '../../lib/guide-finder/tools';
import { ASSISTANT, harness } from './helpers';

const request: StartRequest = {
  system: SYSTEM_PROMPT,
  tools: TOOL_DEFS,
  history: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }],
  question: 'walleye charter Devils Lake',
  retrieved: '{"status":"ok","listings":[]}',
  maxOutputTokens: 800,
  effort: 'low',
};

function sse(events: unknown[], chunk = 37): Response {
  const body = events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
  // Split mid-event to exercise the SSE buffer.
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += chunk) controller.enqueue(bytes.slice(at, at + chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const TOOL_INPUT = { state: 'ND', place: 'Devils Lake', name: null, species: 'walleye', water_type: null, source_kind: null, location_kind: null, limit: 5 };

/** A Messages API stream: thinking block, then a tool_use block whose input arrives in pieces. */
const anthropicToolTurn = (): unknown[] => {
  const input = JSON.stringify(TOOL_INPUT);
  return [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, usage: { input_tokens: 310, cache_creation_input_tokens: 2700, cache_read_input_tokens: 0, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'ping' },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-opaque-1' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'search_listings', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: input.slice(0, 25) } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: input.slice(25) } },
    { type: 'content_block_stop', index: 1 },
    { type: 'some_future_event', detail: 'ignored' },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 64 } },
    { type: 'message_stop' },
  ];
};
const anthropicTextTurn = (): unknown[] => [
  { type: 'message_start', message: { id: 'msg_2', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 520, cache_creation_input_tokens: 0, cache_read_input_tokens: 2700, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Published listings ' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'on Devils Lake [L1].' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 90 } },
  { type: 'message_stop' },
];

interface Captured { url: string; headers: Record<string, string>; body: Record<string, unknown> }
function fakeFetch(replies: (Response | Error)[], captured: Captured[]) {
  return async (url: string, init: { method: string; headers: Record<string, string>; body: string }): Promise<Response> => {
    assert.equal(init.method, 'POST');
    captured.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    const reply = replies.shift();
    assert.ok(reply, 'unexpected extra request');
    if (reply instanceof Error) throw reply;
    return reply;
  };
}

test('Anthropic provider: Messages request shape, cache breakpoint, streamed tool use, thinking pass-back and usage', async () => {
  const sent: Captured[] = [];
  const provider = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'test-key-not-real', fetch: fakeFetch([sse(anthropicToolTurn()), sse(anthropicTextTurn(), 11)], sent) });
  const session = provider.start(request);

  const first = await session.next({ allowTools: true, onText: () => assert.fail('no text in a tool turn') });
  assert.equal(first.stop, 'tool_use');
  assert.deepEqual(first.toolCalls, [{ id: 'toolu_1', name: 'search_listings', input: TOOL_INPUT }]);
  assert.deepEqual(first.usage, { inputTokens: 310, cacheReadTokens: 0, cacheWriteTokens: 2700, outputTokens: 64 });

  session.addToolResults([{ callId: 'toolu_1', content: '{"status":"ok"}', isError: false }]);
  let streamed = '';
  const second = await session.next({ allowTools: false, onText: (delta) => { streamed += delta; } });
  assert.equal(second.stop, 'end');
  assert.equal(streamed, 'Published listings on Devils Lake [L1].');
  assert.equal(second.text, streamed);
  assert.deepEqual(second.usage, { inputTokens: 520, cacheReadTokens: 2700, cacheWriteTokens: 0, outputTokens: 90 });

  const [a, b] = sent;
  assert.ok(a && b);
  assert.equal(a.url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(a.headers, { 'content-type': 'application/json', 'x-api-key': 'test-key-not-real', 'anthropic-version': ANTHROPIC_VERSION });
  assert.equal(ANTHROPIC_VERSION, '2026-10-21');
  // Exactly these top-level fields: no sampling parameters, no thinking override, no beta fields.
  assert.deepEqual(Object.keys(a.body).sort(), ['max_tokens', 'messages', 'model', 'output_config', 'stream', 'system', 'tool_choice', 'tools']);
  assert.equal(a.body.model, 'claude-haiku-5-5');
  assert.equal(a.body.max_tokens, 800);
  assert.equal(a.body.stream, true);
  assert.deepEqual(a.body.output_config, { effort: 'low' });
  assert.deepEqual(a.body.system, [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }]);
  assert.deepEqual(a.body.tools, TOOL_DEFS.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })));
  assert.deepEqual(a.body.tool_choice, { type: 'auto' });
  assert.deepEqual(b.body.tool_choice, { type: 'none' }, 'final permitted call has tools switched off');
  // The cached prefix (tools + system) is byte-identical between the two calls.
  assert.equal(JSON.stringify([a.body.tools, a.body.system]), JSON.stringify([b.body.tools, b.body.system]));

  const firstMessages = a.body.messages as { role: string; content: unknown }[];
  assert.deepEqual(firstMessages.map((message) => message.role), ['user', 'assistant', 'user']);
  assert.match(String(firstMessages[2]?.content), /^<angler_message>\nwalleye charter Devils Lake\n<\/angler_message>\n\n<retrieved /);
  const messages = b.body.messages as { role: string; content: unknown }[];
  assert.deepEqual(messages.map((message) => message.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  // The assistant turn goes back whole and unmodified: thinking block with its signature, then the tool_use block.
  assert.deepEqual(messages[3]?.content, [
    { type: 'thinking', thinking: '', signature: 'sig-opaque-1' },
    { type: 'tool_use', id: 'toolu_1', name: 'search_listings', input: TOOL_INPUT },
  ]);
  assert.deepEqual(messages[4]?.content, [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"status":"ok"}' }]);
});

test('Anthropic provider: effort mapping, thinking off only where the model accepts it', async () => {
  const body = async (model: string, effort: StartRequest['effort']): Promise<Record<string, unknown>> => {
    const sent: Captured[] = [];
    await new AnthropicProvider(model, { apiKey: () => 'k', fetch: fakeFetch([sse(anthropicTextTurn())], sent) }).start({ ...request, effort }).next({ allowTools: true, onText: () => undefined });
    return sent[0]?.body ?? {};
  };
  assert.deepEqual((await body('claude-haiku-5-5', 'medium')).output_config, { effort: 'medium' });
  const none = await body('claude-haiku-5-5', 'none');
  assert.deepEqual(none.thinking, { type: 'disabled' });
  assert.deepEqual(none.output_config, { effort: 'low' });
  const sonnet = await body('claude-sonnet-5-5', 'none');
  assert.equal('thinking' in sonnet, false);
  for (const field of ['temperature', 'top_p', 'top_k', 'budget_tokens']) assert.equal(JSON.stringify(sonnet).includes(`"${field}"`), false, field);
});

test('Anthropic provider: every tool_use gets a tool_result, and a truncated tool input is answered with an error', async () => {
  const sent: Captured[] = [];
  const turn = [
    { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_a', name: 'get_coverage', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"state":null}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_b', name: 'search_listings', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"state":"FL","pla' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 30 } },
    { type: 'message_stop' },
  ];
  const session = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', fetch: fakeFetch([sse(turn), sse(anthropicTextTurn())], sent) }).start(request);
  const step = await session.next({ allowTools: true, onText: () => undefined });
  assert.deepEqual(step.toolCalls, [{ id: 'toolu_a', name: 'get_coverage', input: { state: null } }, { id: 'toolu_b', name: 'search_listings', input: undefined }]);
  // The engine answered only the first call; the adapter still sends a result for both.
  session.addToolResults([{ callId: 'toolu_a', content: '{"status":"ok"}', isError: false }]);
  await session.next({ allowTools: false, onText: () => undefined });
  const messages = sent[1]?.body.messages as { role: string; content: { type: string; tool_use_id?: string; is_error?: boolean; input?: unknown }[] }[];
  assert.deepEqual(messages.at(-1)?.content.map((block) => [block.type, block.tool_use_id, block.is_error ?? false]), [['tool_result', 'toolu_a', false], ['tool_result', 'toolu_b', true]]);
  assert.deepEqual(messages.at(-2)?.content.map((block) => block.input), [{ state: null }, {}], 'the passed-back tool_use input is a valid object');
});

test('Anthropic provider: a refusal is an HTTP 200 with stop_reason "refusal"; a max_tokens cut-off is reported', async () => {
  const stream = (stop: string): unknown[] => [
    { type: 'message_start', message: { usage: { input_tokens: 400, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Partial' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 7 } },
    { type: 'message_stop' },
  ];
  const run = (stop: string) => new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', fetch: fakeFetch([sse(stream(stop))], []) }).start(request).next({ allowTools: true, onText: () => undefined });
  const refusal = await run('refusal');
  assert.equal(refusal.stop, 'refusal');
  assert.equal(refusal.text, '');
  assert.equal(refusal.usage.outputTokens, 7, 'usage is still counted');
  assert.equal((await run('max_tokens')).stop, 'max_tokens');
  assert.equal((await run('pause_turn')).stop, 'other');
});

test('Anthropic provider: missing key, HTTP errors and stream errors become typed errors without leaking detail', async () => {
  const fail = (kind: string) => (error: unknown): boolean => error instanceof ProviderError && error.kind === kind && !/echo of user text|sk-/.test(error.message);
  const noKey = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => undefined, fetch: async () => { throw new Error('must not be called'); } });
  await assert.rejects(noKey.start(request).next({ allowTools: true, onText: () => undefined }), fail('not_configured'));
  for (const [status, kind] of [[429, 'rate_limited'], [401, 'not_configured'], [403, 'not_configured'], [400, 'bad_request'], [404, 'bad_request'], [413, 'bad_request'], [500, 'unavailable'], [529, 'unavailable']] as const) {
    const provider = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', retries: 0, fetch: async () => new Response('{"type":"error","error":{"type":"x","message":"echo of user text"}}', { status }) });
    await assert.rejects(provider.start(request).next({ allowTools: true, onText: () => undefined }), fail(kind), String(status));
  }
  const midStream = [{ type: 'message_start', message: { usage: { input_tokens: 1 } } }, { type: 'error', error: { type: 'overloaded_error', message: 'echo of user text' } }];
  const overloaded = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', retries: 0, fetch: async () => sse(midStream) });
  await assert.rejects(overloaded.start(request).next({ allowTools: true, onText: () => undefined }), fail('unavailable'));
  const cutOff = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', retries: 0, fetch: async () => sse(anthropicTextTurn().slice(0, 3)) });
  await assert.rejects(cutOff.start(request).next({ allowTools: true, onText: () => undefined }), fail('unavailable'));
  // Only a failure after the provider accepted the call (a 2xx stream began) may have billed unreported tokens.
  const billed = (expected: boolean) => (error: unknown): boolean => error instanceof ProviderError && error.mayHaveBilled === expected;
  await assert.rejects(overloaded.start(request).next({ allowTools: true, onText: () => undefined }), billed(true));
  await assert.rejects(cutOff.start(request).next({ allowTools: true, onText: () => undefined }), billed(true));
  const inStreamLimit = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', retries: 0, fetch: async () => sse([midStream[0], { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }]) });
  await assert.rejects(inStreamLimit.start(request).next({ allowTools: true, onText: () => undefined }), (error: unknown) => error instanceof ProviderError && error.kind === 'rate_limited' && error.mayHaveBilled);
  for (const status of [429, 401, 400, 500, 529]) {
    const refused = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', retries: 0, fetch: async () => new Response('{}', { status }) });
    await assert.rejects(refused.start(request).next({ allowTools: true, onText: () => undefined }), billed(false), `HTTP ${status} billed nothing`);
  }
  const unreachable = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', retries: 0, fetch: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(unreachable.start(request).next({ allowTools: true, onText: () => undefined }), billed(false));
});

test('Anthropic provider: one retry on 429 / 5xx / connection failure, never after text was streamed, never on a 4xx', async () => {
  const pauses: number[] = [];
  const sleep = async (ms: number): Promise<void> => { pauses.push(ms); };
  for (const failure of [new Response('{}', { status: 529 }), new Response('{}', { status: 429 }), new TypeError('fetch failed')]) {
    const sent: Captured[] = [];
    const provider = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', sleep, fetch: fakeFetch([failure, sse(anthropicTextTurn())], sent) });
    const step = await provider.start(request).next({ allowTools: true, onText: () => undefined });
    assert.equal(step.stop, 'end');
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0]?.body, sent[1]?.body, 'the retry sends the same request');
  }
  assert.equal(pauses.length, 3);
  // Two failures in a row: gives up after the one retry.
  const twice: Captured[] = [];
  await assert.rejects(new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', sleep, fetch: fakeFetch([new Response('{}', { status: 503 }), new Response('{}', { status: 503 })], twice) }).start(request).next({ allowTools: true, onText: () => undefined }));
  assert.equal(twice.length, 2);
  // A 400 is not retried.
  const bad: Captured[] = [];
  await assert.rejects(new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', sleep, fetch: fakeFetch([new Response('{}', { status: 400 })], bad) }).start(request).next({ allowTools: true, onText: () => undefined }));
  assert.equal(bad.length, 1);
  // Text already reached the browser, then the stream died: no retry (the handler resets and falls back to search).
  const partial: Captured[] = [];
  let seen = '';
  await assert.rejects(new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'k', sleep, fetch: fakeFetch([sse(anthropicTextTurn().slice(0, 3))], partial) }).start(request).next({ allowTools: true, onText: (delta) => { seen += delta; } }));
  assert.equal(seen, 'Published listings ');
  assert.equal(partial.length, 1);
});

test('Anthropic provider through the whole handler: tool loop, guard and cost log on a scripted stream', async () => {
  const catalog = getCatalog();
  const sent: Captured[] = [];
  const answer = [
    { type: 'message_start', message: { usage: { input_tokens: 900, cache_read_input_tokens: 2700, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Two published listings on Devils Lake: [L1] lists walleye on its linked page, and [L2]. Call 701-555-0199, or see [L9' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '99]. Book directly with the operator.' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 60 } },
    { type: 'message_stop' },
  ];
  const provider = new AnthropicProvider('claude-haiku-5-5', { apiKey: () => 'test-key-not-real', fetch: fakeFetch([sse(anthropicToolTurn()), sse(answer)], sent) });
  const h = harness(ASSISTANT, 'default', { provider });
  const reply = await h.ask('walleye charter Devils Lake');
  assert.equal(reply.mode, 'assistant');
  assert.equal(sent.length, 2);
  assert.deepEqual(reply.cards.map((card) => card.ref), ['L1', 'L2']);
  for (const card of reply.cards) assert.deepEqual({ ...catalog.cardByKey(card.key), ref: card.ref }, card);
  assert.doesNotMatch(reply.text, /555|L999/);
  assert.match(reply.text, /\[contact removed\]/);
  // The tool result that went back to the model holds rows and refs, and no URL.
  const toolResult = JSON.stringify((sent[1]?.body.messages as unknown[]).at(-1));
  assert.match(toolResult, /tool_result/);
  assert.match(toolResult, /species_listed_on_linked_page/);
  assert.doesNotMatch(toolResult, /https?:\/\//);
  const log = h.lastLog();
  assert.deepEqual([log.provider, log.model, log.model_calls, log.tool_calls, log.priced], ['anthropic', 'claude-haiku-5-5', 2, 1, true]);
  assert.deepEqual([log.tok_in, log.tok_cache_write, log.tok_cache_read, log.tok_out], [1210, 2700, 2700, 124]);
  assert.equal(log.est_usd, Number(((1210 * 0.10 + 2700 * 0.125 + 2700 * 0.01 + 124 * 0.50) / 1e6).toFixed(6)));
});

// ---------- OpenAI (shapes carried over from the prototype; not re-verified against current docs) ----------

test('OpenAI provider: Responses API request body, tool loop and usage split', async () => {
  const sent: Captured[] = [];
  const replies = [
    sse([
      { type: 'response.created' },
      { type: 'response.completed', response: {
        status: 'completed',
        output: [
          { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque' },
          { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'search_listings', arguments: JSON.stringify(TOOL_INPUT) },
        ],
        usage: { input_tokens: 1500, output_tokens: 40, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 1200 } },
      } },
    ]),
    sse([
      { type: 'response.output_text.delta', delta: 'Published listings ' },
      { type: 'response.output_text.delta', delta: 'on Devils Lake [L1].' },
      { type: 'response.completed', response: {
        status: 'completed',
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Published listings on Devils Lake [L1].' }] }],
        usage: { input_tokens: 2300, output_tokens: 90, input_tokens_details: { cached_tokens: 1200 } },
      } },
    ]),
  ];
  const provider = new OpenAIProvider('gpt-6-luna', { apiKey: () => 'test-key-not-real', fetch: fakeFetch(replies, sent) });
  const session = provider.start(request);
  const first = await session.next({ allowTools: true, onText: () => undefined });
  assert.equal(first.stop, 'tool_use');
  assert.deepEqual(first.toolCalls, [{ id: 'call_1', name: 'search_listings', input: TOOL_INPUT }]);
  assert.deepEqual(first.usage, { inputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 1200, outputTokens: 40 });
  session.addToolResults([{ callId: 'call_1', content: '{"status":"ok"}', isError: false }]);
  let streamed = '';
  const second = await session.next({ allowTools: false, onText: (delta) => { streamed += delta; } });
  assert.equal(second.stop, 'end');
  assert.equal(streamed, 'Published listings on Devils Lake [L1].');
  assert.deepEqual(second.usage, { inputTokens: 1100, cacheReadTokens: 1200, cacheWriteTokens: 0, outputTokens: 90 });

  const [a, b] = sent.map((entry) => entry.body);
  assert.ok(a && b);
  assert.equal(sent[0]?.url, 'https://api.openai.com/v1/responses');
  assert.equal(a.model, 'gpt-6-luna');
  assert.equal(a.instructions, SYSTEM_PROMPT);
  assert.equal(a.store, false);
  assert.equal(a.stream, true);
  assert.equal(a.max_output_tokens, 800);
  assert.equal(a.tool_choice, 'auto');
  assert.equal(b.tool_choice, 'none', 'final permitted call has tools switched off');
  assert.deepEqual(a.reasoning, { effort: 'low' });
  const tools = a.tools as Record<string, unknown>[];
  assert.deepEqual(tools.map((tool) => [tool.type, tool.name, tool.strict]), [['function', 'search_listings', true], ['function', 'search_directory', true], ['function', 'search_scope', true], ['function', 'get_guide', true], ['function', 'site_info', true], ['function', 'search_reviews', true], ['function', 'get_conditions', true], ['function', 'guide_facts', true], ['function', 'list_coverage', true]]);
  const input = b.input as Record<string, unknown>[];
  assert.deepEqual(input.map((item) => item.type ?? item.role), ['user', 'assistant', 'user', 'reasoning', 'function_call', 'function_call_output']);
  assert.deepEqual(input.at(-1), { type: 'function_call_output', call_id: 'call_1', output: '{"status":"ok"}' });
  assert.equal(sent[0]?.headers.authorization, 'Bearer test-key-not-real');
});

test('OpenAI provider: missing key and HTTP errors become typed errors without leaking detail', async () => {
  const noKey = new OpenAIProvider('gpt-6-luna', { apiKey: () => undefined, fetch: async () => { throw new Error('must not be called'); } });
  await assert.rejects(noKey.start(request).next({ allowTools: true, onText: () => undefined }), (error: unknown) => error instanceof ProviderError && error.kind === 'not_configured');
  for (const [status, kind] of [[429, 'rate_limited'], [401, 'not_configured'], [400, 'bad_request'], [503, 'unavailable']] as const) {
    const provider = new OpenAIProvider('gpt-6-luna', { apiKey: () => 'k', fetch: async () => new Response('{"error":{"message":"echo of user text"}}', { status }) });
    await assert.rejects(provider.start(request).next({ allowTools: true, onText: () => undefined }), (error: unknown) =>
      error instanceof ProviderError && error.kind === kind && !/echo of user text/.test(error.message));
  }
});

// ---------- Supabase counter store ----------

test('Supabase counter store: one RPC per add, service key in headers only, failures throw', async () => {
  const sent: Captured[] = [];
  const store = new SupabaseCounterStore({
    url: () => 'https://project-ref.supabase.invalid/',
    serviceKey: () => 'service-key-not-real',
    fetch: fakeFetch([new Response('3', { status: 200 }), new Response('"0.0042"', { status: 200 })], sent),
  });
  assert.equal(store.kind, 'supabase');
  assert.equal(await store.add('gf:g:2026-12-06', 1, 172_800.9), 3);
  assert.equal(await store.add('gf:usd:2026-12-06', 0.0042, 172_800), 0.0042, 'numeric returned as a string is accepted');
  assert.equal(COUNTER_RPC, 'guide_finder_add');
  assert.equal(sent[0]?.url, 'https://project-ref.supabase.invalid/rest/v1/rpc/guide_finder_add');
  assert.deepEqual(sent[0]?.body, { p_key: 'gf:g:2026-12-06', p_amount: 1, p_ttl_seconds: 172_800 });
  assert.equal(sent[0]?.headers.apikey, 'service-key-not-real');
  assert.equal(sent[0]?.headers.authorization, 'Bearer service-key-not-real');
  assert.doesNotMatch(JSON.stringify(sent.map((entry) => [entry.url, entry.body])), /service-key/);

  const failing = (reply: Response | Error) => new SupabaseCounterStore({ url: () => 'https://x.invalid', serviceKey: () => 'k', fetch: fakeFetch([reply], []) });
  for (const reply of [new Response('{"message":"permission denied"}', { status: 401 }), new Response('{"code":"PGRST202"}', { status: 404 }), new Response('null', { status: 200 }), new Response('not json', { status: 200 }), new TypeError('fetch failed')]) {
    await assert.rejects(failing(reply).add('k', 1, 60), (error: unknown) => error instanceof Error && !/permission denied|PGRST/.test(error.message));
  }
  await assert.rejects(new SupabaseCounterStore({ url: () => undefined, serviceKey: () => 'k', fetch: async () => assert.fail('must not be called') }).add('k', 1, 60));

  // Wired into the handler: an unreachable Supabase means no model call and a working search answer.
  const h = harness(ASSISTANT, 'default', { store: failing(new TypeError('fetch failed')) });
  const reply = await h.ask('charters in Key West');
  assert.equal(reply.mode, 'search');
  assert.ok(reply.cards.length > 0);
  assert.equal(h.providerRequests(), 0);
});
