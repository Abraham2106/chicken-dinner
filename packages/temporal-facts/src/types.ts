// Modelo del dominio y puertos. Dos ejes de tiempo distintos:
//   - `recordedAt`: cuándo el agente conoció el hecho (lo que "creía").
//   - `validFrom` / `validUntil`: cuándo el hecho es cierto en el mundo.
// `endedAt` marca cuándo dejó de creerse (reemplazo o deprecación), sin borrar.

export const FACT_STATUSES = ['vigente', 'reemplazado', 'deprecado'] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

export interface SourceCitation {
  readonly id: string;
  readonly label: string;
  readonly url?: string;
  readonly sha1?: string;
}

export interface Fact {
  readonly id: string;
  readonly subject: string;
  readonly statement: string;
  readonly sources: readonly SourceCitation[];
  readonly confidence: number;
  readonly validFrom: string;
  readonly validUntil?: string;
  readonly recordedAt: string;
  readonly status: FactStatus;
  readonly version: number;
  readonly endedAt?: string;
  readonly deprecationReason?: string;
  readonly supersedes: readonly string[];
  readonly supersededBy?: string;
  readonly tags: readonly string[];
}

export interface StoredState {
  readonly schema: 1;
  /** Última versión conocida de cada hecho, incluidas las cerradas. */
  readonly facts: readonly Fact[];
  /** Versiones anteriores, con endedAt en el instante en que dejaron de creerse. */
  readonly history?: readonly Fact[];
}

export const EMPTY_STATE: StoredState = { schema: 1, facts: [] };

export interface AssertFactInput {
  readonly subject: string;
  readonly statement: string;
  readonly sources: readonly SourceCitation[];
  readonly confidence: number;
  readonly validFrom: string;
  readonly validUntil?: string;
  readonly id?: string;
  readonly tags?: readonly string[];
  readonly supersedes?: readonly string[];
}

export interface AsOfQuery {
  /** Corte de creencia: solo se considera lo conocido a más tardar en este instante. */
  readonly asOf: string;
  /** Instante del mundo sobre el que se pregunta; por defecto equivale a `asOf`. */
  readonly at?: string;
  readonly subject?: string;
}

export interface DiffOptions {
  /** Instante del mundo del lado izquierdo; por defecto `from`. */
  readonly atFrom?: string;
  /** Instante del mundo del lado derecho; por defecto `to`. */
  readonly atTo?: string;
  readonly subject?: string;
}

export interface FactChange {
  readonly id: string;
  readonly before: Fact;
  readonly after: Fact;
  readonly fields: readonly string[];
}

export interface FactDiff {
  readonly from: string;
  readonly to: string;
  readonly atFrom?: string;
  readonly atTo?: string;
  readonly added: readonly Fact[];
  readonly removed: readonly Fact[];
  readonly changed: readonly FactChange[];
}

export interface ListOptions {
  readonly subject?: string;
  readonly status?: FactStatus;
  /** Por defecto se listan también los hechos cerrados; `true` oculta los que tienen `endedAt`. */
  readonly activeOnly?: boolean;
}

export interface Clock {
  now(): string;
}

export type ClockInput = Clock | (() => string);

/** Puerto de persistencia: contrato mínimo para memoria, archivo u otro backend. */
export interface FactStorage {
  readonly name: string;
  /** Identificador opcional de recurso compartido: serialize mutaciones entre stores. */
  readonly lockKey?: string;
  load(): Promise<StoredState | null>;
  save(state: StoredState): Promise<void>;
}

/** Puerto de la fachada. Ninguna operación devuelve "no" como error enmascarado. */
export interface FactStore {
  readonly name: string;
  assertFact(input: AssertFactInput): Promise<Fact>;
  supersede(id: string, input: AssertFactInput): Promise<Fact>;
  deprecate(id: string, reason: string): Promise<Fact>;
  get(id: string): Promise<Fact>;
  list(options?: ListOptions): Promise<readonly Fact[]>;
  asOf(query: AsOfQuery): Promise<readonly Fact[]>;
  diff(from: string, to: string, options?: DiffOptions): Promise<FactDiff>;
  weeklyDiff(anchor?: string): Promise<FactDiff>;
  believedAMonthAgo(anchor?: string): Promise<readonly Fact[]>;
  state(): Promise<StoredState>;
}

export interface FactStoreOptions {
  readonly storage: FactStorage;
  readonly clock?: ClockInput;
  readonly idGenerator?: () => string;
}
