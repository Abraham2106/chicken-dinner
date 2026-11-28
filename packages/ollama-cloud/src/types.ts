// Tipos públicos del cliente. Los esquemas siguen los de
// https://docs.ollama.com/api/chat , https://docs.ollama.com/api/generate ,
// https://docs.ollama.com/api/tags y https://docs.ollama.com/api/openai-compatibility .
// Las opciones num_ctx/temperature son las documentadas en ModelOptions.

export interface ToolCall {
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly arguments?: unknown;
  };
}

export interface ToolDefinition {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters: Record<string, unknown>;
  };
}

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  readonly role: ChatRole;
  readonly content: string;
  readonly images?: readonly string[];
  readonly tool_calls?: readonly ToolCall[];
}

export interface ModelOptions {
  readonly num_ctx?: number;
  readonly temperature?: number;
  readonly top_k?: number;
  readonly top_p?: number;
  readonly min_p?: number;
  readonly seed?: number;
  readonly num_predict?: number;
  readonly stop?: string | readonly string[];
}

export type ThinkValue = boolean | string | null;

export interface ChatRequest {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly options?: ModelOptions;
  readonly tools?: readonly ToolDefinition[];
  readonly think?: ThinkValue;
  readonly format?: 'json' | Record<string, unknown>;
  readonly keep_alive?: string | number;
}

export interface GenerateRequest {
  readonly model: string;
  readonly prompt: string;
  readonly system?: string;
  readonly suffix?: string;
  readonly options?: ModelOptions;
  readonly think?: ThinkValue;
  readonly format?: 'json' | Record<string, unknown>;
  readonly keep_alive?: string | number;
}

export interface OpenAiChatRequest {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly temperature?: number;
  readonly top_p?: number;
  readonly seed?: number;
  readonly stop?: string | readonly string[];
  readonly max_tokens?: number;
  readonly response_format?: Record<string, unknown>;
  readonly stream_options?: { readonly include_usage?: boolean };
}

export interface ModelSummary {
  readonly name: string;
  readonly model: string;
  readonly modifiedAt: string | undefined;
  readonly size: number | undefined;
  readonly digest: string | undefined;
  readonly details: Record<string, unknown> | undefined;
}

// Duraciones en nanosegundos, tal como las devuelve la API; los contadores
// vienen tal cual. reported=false distingue "la API no informó métricas" de
// "informó cero tokens".
export interface Usage {
  readonly promptEvalCount: number;
  readonly promptEvalCachedCount: number;
  readonly evalCount: number;
  readonly totalDurationNs: number;
  readonly loadDurationNs: number;
  readonly promptEvalDurationNs: number;
  readonly evalDurationNs: number;
  readonly reported: boolean;
}

export interface ChatResult {
  readonly model: string;
  readonly createdAt: string | undefined;
  readonly content: string;
  readonly thinking: string | undefined;
  readonly toolCalls: readonly ToolCall[];
  readonly doneReason: string | undefined;
  readonly usage: Usage;
  readonly firstTokenMs: number | null;
}

export interface GenerateResult {
  readonly model: string;
  readonly createdAt: string | undefined;
  readonly response: string;
  readonly thinking: string | undefined;
  readonly doneReason: string | undefined;
  readonly usage: Usage;
  readonly firstTokenMs: number | null;
}

export interface OpenAiChatResult {
  readonly model: string;
  readonly content: string;
  readonly toolCalls: readonly ToolCall[];
  readonly finishReason: string | undefined;
  readonly usage: Usage;
}

export interface ChatEvent {
  readonly content: string;
  readonly thinking: string;
  readonly toolCalls: readonly ToolCall[];
  readonly done: boolean;
  readonly doneReason: string | undefined;
  readonly usage: Usage | undefined;
  readonly firstTokenMs: number | null;
}

export interface GenerateEvent {
  readonly response: string;
  readonly thinking: string;
  readonly done: boolean;
  readonly doneReason: string | undefined;
  readonly usage: Usage | undefined;
  readonly firstTokenMs: number | null;
}

export interface OpenAiStreamEvent {
  readonly content: string;
  readonly toolCalls: readonly ToolCall[];
  readonly finishReason: string | undefined;
  readonly usage: Usage | undefined;
  readonly firstTokenMs: number | null;
}

// Un evento con el instante de llegada medido desde el inicio de la petición.
export interface TimedEvent<T> {
  readonly value: T;
  readonly elapsedMs: number;
}

export type SliceReason = 'budget' | 'gap' | 'end';

export interface TimeSlice<T> {
  readonly events: readonly TimedEvent<T>[];
  readonly startMs: number;
  readonly endMs: number;
  readonly reason: SliceReason;
}
