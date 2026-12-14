// OpenAI Responses API over plain fetch (server-sent events). No npm dependency.
//
// Carried over from the prototype unchanged in behaviour. Unlike the Anthropic
// adapter, these shapes were NOT re-verified against current documentation for
// this patch; GO-LIVE.md lists what is unconfirmed.
import type { Usage } from './cost';
import { composeUserMessage } from './prompt';
import type { FetchLike, ModelStep, Provider, ProviderSession, StartRequest, StepOptions, StopKind } from './provider';
import { ProviderError, callSignal, readServerSentEvents } from './provider';
import type { ToolCall, ToolOutcome } from './tools';

export interface OpenAIProviderOptions {
  /** Test seam. Defaults to global fetch. */
  fetch?: FetchLike;
  /** Test seam. Defaults to reading OPENAI_API_KEY from the server environment at call time. */
  apiKey?: () => string | undefined;
  baseUrl?: string;
  timeoutMs?: number;
}

interface OpenAIOutputItem { type: string; call_id?: string; name?: string; arguments?: string; [key: string]: unknown }
interface OpenAIResponse {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: OpenAIOutputItem[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  };
}

export class OpenAIProvider implements Provider {
  readonly name = 'openai';

  constructor(readonly model: string, private readonly options: OpenAIProviderOptions = {}) {}

  start(request: StartRequest): ProviderSession {
    const tools = request.tools.map((tool) => ({
      type: 'function',
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      strict: true,
    }));
    // Input items in the Responses API's own shape. Output items are appended verbatim.
    const input: unknown[] = [
      ...request.history.map((turn) => ({ role: turn.role, content: turn.text })),
      { role: 'user', content: composeUserMessage(request.question, request.retrieved, request.blocks) },
    ];
    const { model, options: providerOptions } = this;

    return {
      async next(options: StepOptions): Promise<ModelStep> {
        const apiKey = (providerOptions.apiKey ?? (() => process.env.OPENAI_API_KEY))();
        if (!apiKey) throw new ProviderError('not_configured', 'OPENAI_API_KEY is not set');
        const doFetch: FetchLike = providerOptions.fetch ?? ((url, init) => fetch(url, init));
        const signal = callSignal(options.signal, providerOptions.timeoutMs ?? 20_000);
        const body = {
          model,
          // The stable prefix (instructions + tools) is cached automatically once it passes the provider's minimum length.
          instructions: request.system,
          input,
          tools,
          tool_choice: options.allowTools ? 'auto' : 'none',
          parallel_tool_calls: true,
          max_output_tokens: request.maxOutputTokens,
          reasoning: { effort: request.effort },
          // Nothing is stored at the provider; reasoning items come back encrypted so the tool loop can replay them.
          store: false,
          include: ['reasoning.encrypted_content'],
          stream: true,
        };
        let response: Response;
        try {
          response = await doFetch(`${providerOptions.baseUrl ?? 'https://api.openai.com/v1'}/responses`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
            body: JSON.stringify(body),
            signal,
          });
        } catch {
          if (options.signal?.aborted) throw new ProviderError('aborted', 'request aborted');
          throw new ProviderError('unavailable', 'OpenAI connection error');
        }
        if (!response.ok || !response.body) {
          if (response.status === 401 || response.status === 403) throw new ProviderError('not_configured', 'OpenAI credentials were rejected');
          if (response.status === 429) throw new ProviderError('rate_limited', 'OpenAI rate limit');
          if (response.status >= 400 && response.status < 500) throw new ProviderError('bad_request', `OpenAI rejected the request (${response.status})`);
          throw new ProviderError('unavailable', `OpenAI API error ${response.status}`);
        }

        let text = '';
        let final: OpenAIResponse | undefined;
        try {
          for await (const event of readServerSentEvents(response.body)) {
            const type = typeof event.type === 'string' ? event.type : '';
            if (type === 'response.output_text.delta' && typeof event.delta === 'string') {
              text += event.delta;
              options.onText(event.delta);
            } else if (type === 'response.completed' || type === 'response.incomplete') {
              final = event.response as OpenAIResponse;
            } else if (type === 'response.failed' || type === 'error') {
              throw new ProviderError('unavailable', 'OpenAI reported a failed response', true);
            }
          }
        } catch (error) {
          if (error instanceof ProviderError) throw error;
          if (options.signal?.aborted) throw new ProviderError('aborted', 'request aborted', true);
          throw new ProviderError('unavailable', 'OpenAI stream ended unexpectedly', true);
        }
        if (!final) throw new ProviderError('unavailable', 'OpenAI stream ended without a final response', true);

        const output = final.output ?? [];
        input.push(...output);
        const toolCalls: ToolCall[] = [];
        for (const item of output) {
          if (item.type !== 'function_call' || typeof item.call_id !== 'string' || typeof item.name !== 'string') continue;
          let parsed: unknown;
          try {
            parsed = JSON.parse(item.arguments ?? '{}');
          } catch {
            parsed = undefined; // executeTool answers this call with an error result
          }
          toolCalls.push({ id: item.call_id, name: item.name, input: parsed });
        }
        const cached = final.usage?.input_tokens_details?.cached_tokens ?? 0;
        const written = final.usage?.input_tokens_details?.cache_write_tokens ?? 0;
        const usage: Usage = {
          // input_tokens is the whole prompt; split it into the three billing classes.
          inputTokens: Math.max(0, (final.usage?.input_tokens ?? 0) - cached - written),
          cacheReadTokens: cached,
          cacheWriteTokens: written,
          outputTokens: final.usage?.output_tokens ?? 0,
        };
        const stop: StopKind =
          toolCalls.length > 0 ? 'tool_use'
            : final.status === 'incomplete' ? (final.incomplete_details?.reason === 'max_output_tokens' ? 'max_tokens' : 'other')
              : output.some((item) => item.type === 'message' && Array.isArray(item.content) && item.content.some((part: { type?: string }) => part.type === 'refusal')) ? 'refusal'
                : 'end';
        return { text, toolCalls, usage, stop };
      },
      addToolResults(results: readonly ToolOutcome[]): void {
        for (const result of results) input.push({ type: 'function_call_output', call_id: result.callId, output: result.content });
      },
    };
  }
}
