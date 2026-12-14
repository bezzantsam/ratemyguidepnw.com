// Thin provider adapter. The engine talks to this interface only, so the same
// handler runs on Anthropic, OpenAI or the offline mock, chosen by env var.
//
// A session holds one request's tool loop in the provider's native message
// format (so thinking / reasoning items are passed back untouched). Nothing is
// kept after the request ends.
//
//   provider-anthropic.ts  Messages API over fetch (SSE). No npm dependency.
//   provider-openai.ts     Responses API over fetch (SSE). No npm dependency.
//   provider-mock.ts       deterministic, no key, no network.
import type { Usage } from './cost';
import type { MessageBlocks } from './prompt';
import type { ToolCall, ToolDef, ToolOutcome } from './tools';

export interface ChatTurn { role: 'user' | 'assistant'; text: string }

export interface StartRequest {
  system: string;
  tools: readonly ToolDef[];
  /** Earlier turns of this browser session, plain text only. */
  history: readonly ChatTurn[];
  question: string;
  /** JSON of the deterministic pre-retrieval, or undefined. */
  retrieved?: string;
  /** Patch 53: the page and site-fact blocks (prompt.ts MessageBlocks), or undefined. */
  blocks?: MessageBlocks;
  maxOutputTokens: number;
  effort: 'none' | 'low' | 'medium';
}

export type StopKind = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface ModelStep {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage;
  stop: StopKind;
}

export interface StepOptions {
  /** False on the final permitted call: the provider is told not to call tools. */
  allowTools: boolean;
  onText: (delta: string) => void;
  signal?: AbortSignal;
}

export interface ProviderSession {
  next(options: StepOptions): Promise<ModelStep>;
  addToolResults(results: readonly ToolOutcome[]): void;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  start(request: StartRequest): ProviderSession;
}

export type ProviderErrorKind = 'not_configured' | 'rate_limited' | 'unavailable' | 'bad_request' | 'aborted';

/** The only error a provider throws. The message never contains a key, user text or the provider's own message. */
export class ProviderError extends Error {
  /**
   * `mayHaveBilled`: the provider accepted the request (a 2xx response began) and the call then failed, so tokens may have been billed that were never
   * reported. False (the default) when the failure came before any acceptance: a refused or unreachable connection, an abort before the first byte, or an HTTP error status.
   */
  constructor(readonly kind: ProviderErrorKind, message: string, readonly mayHaveBilled = false) {
    super(message);
    this.name = 'ProviderError';
  }
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;

/** Caller's abort signal combined with a per-call timeout. */
export function callSignal(caller: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return caller ? AbortSignal.any([caller, timeout]) : timeout;
}

/** Minimal SSE reader: yields the parsed JSON of each `data:` payload. Event names are ignored; both APIs repeat the type inside the data. */
export async function* readServerSentEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = function* (chunk: string): Generator<Record<string, unknown>> {
    const data = chunk.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return;
    try {
      const parsed: unknown = JSON.parse(data);
      if (typeof parsed === 'object' && parsed !== null) yield parsed as Record<string, unknown>;
    } catch {
      // ignore a malformed event; a missing final event is reported by the caller
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.search(/\r?\n\r?\n/);
      while (boundary !== -1) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary).replace(/^\r?\n\r?\n/, '');
        yield* parse(chunk);
        boundary = buffer.search(/\r?\n\r?\n/);
      }
    }
    yield* parse(buffer);
  } finally {
    reader.releaseLock();
  }
}
