// Tipos del puerto Jev. Un answered inválido se convierte en { kind: 'unknown' }
// y se registra; un error HTTP o de transporte nunca se convierte en respuesta.
// Docs: https://docs.typesafe.ai/api/system-one.md y https://docs.typesafe.ai/confidence.md

export type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export type State = string | readonly JsonValue[] | JsonObject;
export type Content = string | readonly JsonValue[] | JsonObject | null;

export interface NoulQuestion {
  readonly type: 'noul';
  readonly instructions: Content;
  readonly criteria?: { readonly true?: Content; readonly false?: Content };
}

export interface ChoiceQuestion {
  readonly type: 'choice';
  readonly instructions: Content;
  readonly criteria: Readonly<Record<string, Content>>;
}

export interface ScoreQuestion {
  readonly type: 'score';
  readonly instructions: Content;
  readonly criteria: readonly Content[];
}

export type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion;
export type Questions = Readonly<Record<string, Question>>;

export interface SystemOneRequest {
  readonly model: string;
  readonly state: State;
  readonly questions: Questions;
  // Cabecera TypeSafe-Danger-Zone-Long-Context: true (262k tokens por contexto).
  readonly longContext?: boolean;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cost?: number;
}

export interface EndpointInfo {
  readonly provider: string;
  readonly baseUrl: string;
  readonly systemOnePath: string;
  readonly modelsPath: string | null;
  readonly gatewaySystemOnePath: string;
  readonly gatewayModelsPath: string | null;
}

export type InvalidReason =
  | 'missing_field'
  | 'non_finite_probability'
  | 'probability_out_of_range'
  | 'invalid_choice'
  | 'unknown_choice'
  | 'invalid_score'
  | 'invalid_confidence'
  | 'missing_probability'
  | 'invalid_probabilities';

export interface InvalidAnswer {
  readonly question: string;
  readonly reason: InvalidReason;
  readonly detail: string;
  readonly observedType?: string;
}

export interface NoulAnswer {
  readonly kind: 'noul';
  readonly question: string;
  readonly pYes: number;
  readonly confidence?: number;
}

export interface ChoiceAnswer {
  readonly kind: 'choice';
  readonly question: string;
  readonly choice: string;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly confidence: number;
}

export interface ScoreAnswer {
  readonly kind: 'score';
  readonly question: string;
  readonly score: number;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly confidence: number;
  readonly legend: Readonly<Record<string, JsonValue>>;
}

export interface UnknownAnswer extends InvalidAnswer {
  readonly kind: 'unknown';
}

export type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer | UnknownAnswer;

export interface SystemOneResponse {
  readonly model: string;
  readonly answers: Readonly<Record<string, Answer>>;
  readonly invalid: readonly InvalidAnswer[];
  readonly usage: Usage;
  readonly endpoint: EndpointInfo;
  readonly id?: string;
  readonly provider?: string;
}

export interface ModelInfo {
  readonly name: string;
  readonly description: string;
  readonly releaseDate: string;
}

export type JevDiagnostic =
  | { readonly kind: 'invalid_answer'; readonly provider: string; readonly answer: InvalidAnswer }
  | { readonly kind: 'request'; readonly provider: string; readonly baseUrl: string; readonly path: string; readonly model: string; readonly requestTokens: number };

export interface JevClient {
  readonly provider: string;
  readonly endpoint: EndpointInfo;
  systemOne(request: SystemOneRequest): Promise<SystemOneResponse>;
  listModels(): Promise<readonly ModelInfo[]>;
}
