// Anthropic Messages API over plain fetch, with streaming and tool use.
//
// No npm dependency on purpose: the patch does not touch package.json. The
// request and stream shapes below were checked on 2026-12-06 against
//   https://platform.claude.com/docs/en/build-with-claude/streaming
//   https://platform.claude.com/docs/en/api/errors
//   https://platform.claude.com/docs/en/api/migration-2026-10-21
// The SDK alternative (@anthropic-ai/sdk, client.messages.stream().finalMessage())
// does the accumulation in this file for you; see GO-LIVE.md "SDK alternative".
//
// What is sent:
//   POST {base}/v1/messages
//   x-api-key: <ANTHROPIC_API_KEY>, anthropic-version: 2026-10-21, content-type: application/json
//   { model, max_tokens, stream: true,
//     system: [{ type: "text", text, cache_control: { type: "ephemeral" } }],
//     tools: [{ name, description, input_schema }],
//     tool_choice: { type: "auto" | "none" },
//     output_config: { effort }, messages }
// No temperature / top_p / top_k (rejected on this API version) and no assistant prefill.
// Thinking is left at the model default (adaptive). Thinking blocks come back with an empty
// `thinking` string and a signature; they are passed back unmodified with the tool results.
import type { Usage } from './cost';
import { composeUserMessage } from './prompt';
import type { FetchLike, ModelStep, Provider, ProviderSession, StartRequest, StepOptions, StopKind } from './provider';
import { ProviderError, callSignal, readServerSentEvents } from './provider';
import type { ToolCall, ToolOutcome } from './tools';

export const ANTHROPIC_VERSION = '2026-10-21';

export interface AnthropicProviderOptions {
  /** Test seam. Defaults to global fetch. */
  fetch?: FetchLike;
  /** Test seam. Defaults to reading ANTHROPIC_API_KEY from the server environment at call time. */
  apiKey?: () => string | undefined;
  baseUrl?: string;
  timeoutMs?: number;
  /** Extra attempts after a 429, 5xx or connection failure that produced no output. Default 1. */
  retries?: number;
  /** Test seam for the pause between attempts. */
  sleep?: (ms: number) => Promise<void>;
}

/** A content block as the API returned it, kept verbatim for the next request. */
type Block = { type: string; [key: string]: unknown };
type Message = { role: 'user' | 'assistant'; content: string | Block[] };

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

export class AnthropicProvider implements Provider {
  readonly name = 'anthropic';

  constructor(readonly model: string, private readonly options: AnthropicProviderOptions = {}) {}

  start(request: StartRequest): ProviderSession {
    const tools = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
      // eager_input_streaming is left off on purpose: these inputs are under ~80 tokens, so there is
      // nothing to stream early, and the buffered default keeps the API's own validation of the JSON.
    }));
    // Render order is tools -> system -> messages. One breakpoint on the system block caches both
    // tools and system; everything volatile (history, question, retrieved rows) comes after it.
    const system = [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }];
    const messages: Message[] = [
      ...request.history.map((turn): Message => ({ role: turn.role, content: turn.text })),
      { role: 'user', content: composeUserMessage(request.question, request.retrieved, request.blocks) },
    ];
    const { model, options: providerOptions } = this;
    // "none" turns thinking off. Only Claude Haiku accepts that (at low effort); other current models reject it,
    // so for them "none" means low effort with thinking left adaptive.
    const thinkingOff = request.effort === 'none' && /^claude-haiku-/.test(model);

    const attempt = async (options: StepOptions): Promise<ModelStep> => {
      const apiKey = (providerOptions.apiKey ?? (() => process.env.ANTHROPIC_API_KEY))()?.trim();
      if (!apiKey) throw new ProviderError('not_configured', 'ANTHROPIC_API_KEY is not set');
      const doFetch: FetchLike = providerOptions.fetch ?? ((url, init) => fetch(url, init));
      const body = {
        model,
        max_tokens: request.maxOutputTokens,
        stream: true,
        system,
        tools,
        // tool_choice may change between calls without invalidating the tools + system cache.
        tool_choice: { type: options.allowTools ? 'auto' : 'none' },
        // Effort is the cost lever on current models. Pinned per deployment.
        output_config: { effort: request.effort === 'medium' ? 'medium' : 'low' },
        ...(thinkingOff ? { thinking: { type: 'disabled' } } : {}),
        messages,
      };
      let response: Response;
      try {
        response = await doFetch(`${providerOptions.baseUrl ?? 'https://api.anthropic.com'}/v1/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
          body: JSON.stringify(body),
          signal: callSignal(options.signal, providerOptions.timeoutMs ?? 20_000),
        });
      } catch {
        if (options.signal?.aborted) throw new ProviderError('aborted', 'request aborted');
        throw new ProviderError('unavailable', 'Anthropic connection error');
      }
      if (!response.ok || !response.body) {
        // Never surface the response body: it can echo request content.
        if (response.status === 401 || response.status === 403) throw new ProviderError('not_configured', 'Anthropic credentials were rejected');
        if (response.status === 429) throw new ProviderError('rate_limited', 'Anthropic rate limit');
        if (response.status >= 400 && response.status < 500) throw new ProviderError('bad_request', `Anthropic rejected the request (${response.status})`);
        throw new ProviderError('unavailable', `Anthropic API error ${response.status}`);
      }

      // Accumulate the stream into the same Message.content array a non-streaming call returns.
      const blocks: Block[] = [];
      const partialJson = new Map<number, string>();
      let stopReason: string | undefined;
      let finished = false;
      const usage: Usage = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
      const readUsage = (value: unknown): void => {
        const fields = record(value);
        usage.inputTokens = count(fields.input_tokens) ?? usage.inputTokens;
        usage.cacheReadTokens = count(fields.cache_read_input_tokens) ?? usage.cacheReadTokens;
        usage.cacheWriteTokens = count(fields.cache_creation_input_tokens) ?? usage.cacheWriteTokens;
        // Cumulative in message_delta, so the last value wins.
        usage.outputTokens = count(fields.output_tokens) ?? usage.outputTokens;
      };
      try {
        for await (const event of readServerSentEvents(response.body)) {
          const index = count(event.index) ?? -1;
          switch (event.type) {
            case 'message_start':
              readUsage(record(event.message).usage);
              break;
            case 'content_block_start':
              // Blocks that arrive whole (redacted_thinking) are stored exactly as sent.
              if (index >= 0) blocks[index] = { ...record(event.content_block) } as Block;
              break;
            case 'content_block_delta': {
              const block = blocks[index];
              const delta = record(event.delta);
              if (!block) break;
              if (delta.type === 'text_delta' && typeof delta.text === 'string') {
                block.text = `${typeof block.text === 'string' ? block.text : ''}${delta.text}`;
                options.onText(delta.text);
              } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
                partialJson.set(index, (partialJson.get(index) ?? '') + delta.partial_json);
              } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
                block.thinking = `${typeof block.thinking === 'string' ? block.thinking : ''}${delta.thinking}`;
              } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
                block.signature = delta.signature;
              }
              break;
            }
            case 'content_block_stop': {
              const block = blocks[index];
              if (block && block.type === 'tool_use') {
                const raw = partialJson.get(index) ?? '';
                try {
                  block.input = raw.trim() ? (JSON.parse(raw) as unknown) : {};
                } catch {
                  // Truncated by max_tokens. Keep a valid object for the pass-back; the call is answered with an error result.
                  block.input = {};
                  block.__invalid = true;
                }
              }
              break;
            }
            case 'message_delta':
              stopReason = typeof record(event.delta).stop_reason === 'string' ? (record(event.delta).stop_reason as string) : stopReason;
              readUsage(event.usage);
              break;
            case 'message_stop':
              finished = true;
              break;
            case 'error':
              // For example overloaded_error mid-stream (an HTTP 529 in a non-streaming call).
              throw new ProviderError(record(event.error).type === 'rate_limit_error' ? 'rate_limited' : 'unavailable', 'Anthropic reported an error in the stream', true);
            default:
              break; // ping and event types added later
          }
        }
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        if (options.signal?.aborted) throw new ProviderError('aborted', 'request aborted', true);
        throw new ProviderError('unavailable', 'Anthropic stream ended unexpectedly', true);
      }
      if (!finished) throw new ProviderError('unavailable', 'Anthropic stream ended without message_stop', true);

      const content = blocks.filter((block): block is Block => block !== undefined);
      const invalid = new Set(content.filter((block) => block.__invalid === true).map((block) => block.id));
      for (const block of content) delete block.__invalid;
      // Pass the whole content array back (thinking blocks included, unmodified) on the next call.
      messages.push({ role: 'assistant', content });

      // Check stop_reason before reading content: a safety refusal is an HTTP 200.
      if (stopReason === 'refusal') return { text: '', toolCalls: [], usage, stop: 'refusal' };
      const text = content.filter((block) => block.type === 'text').map((block) => (typeof block.text === 'string' ? block.text : '')).join('');
      const toolCalls: ToolCall[] = content
        .filter((block) => block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string')
        .map((block) => ({ id: block.id as string, name: block.name as string, input: invalid.has(block.id) ? undefined : block.input }));
      const stop: StopKind =
        stopReason === 'tool_use' ? 'tool_use'
          : stopReason === 'end_turn' || stopReason === 'stop_sequence' ? 'end'
            : stopReason === 'max_tokens' ? 'max_tokens' : 'other';
      // Every tool_use block in the assistant turn needs a tool_result, so the calls are reported whenever present.
      return { text, toolCalls: stop === 'tool_use' ? toolCalls : [], usage, stop };
    };

    let unanswered: string[] = [];
    return {
      async next(options: StepOptions): Promise<ModelStep> {
        const retries = providerOptions.retries ?? 1;
        for (let tried = 0; ; tried += 1) {
          let streamed = false;
          const before = messages.length;
          try {
            const step = await attempt({ ...options, onText: (delta) => { streamed = true; options.onText(delta); } });
            unanswered = step.toolCalls.map((call) => call.id);
            return step;
          } catch (error) {
            messages.length = before;
            const retryable = error instanceof ProviderError && (error.kind === 'rate_limited' || error.kind === 'unavailable');
            // Never retry once text has reached the browser, and never after the caller went away.
            if (!retryable || streamed || tried >= retries || options.signal?.aborted) throw error;
            await (providerOptions.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); })))(400);
          }
        }
      },
      addToolResults(results: readonly ToolOutcome[]): void {
        // All results for one assistant turn go back in a single user message, one per tool_use id.
        const byId = new Map(results.map((result) => [result.callId, result] as const));
        const ids = unanswered.length > 0 ? unanswered : results.map((result) => result.callId);
        messages.push({
          role: 'user',
          content: ids.map((id): Block => {
            const result = byId.get(id);
            return result
              ? { type: 'tool_result', tool_use_id: id, content: result.content, ...(result.isError ? { is_error: true } : {}) }
              : { type: 'tool_result', tool_use_id: id, content: '{"error":"tool call was not run"}', is_error: true };
          }),
        });
        unanswered = [];
      },
    };
  }
}
