// Contrato del dominio: petición de ruta, decisión con motivo, política por
// conector y los dos puertos (store y API de decisión). Sin I/O y sin secretos.

export type AttributeValue = string | number | boolean;
export type Effect = 'allow' | 'deny';

// Motivos estables de la decisión. El código viaja en la respuesta HTTP para
// que las pruebas negativas puedan comprobar algo más que el status 403.
export const REASON_CODES = [
  'no_policy',
  'default_deny',
  'explicit_deny',
  'sprite_not_authorized',
  'endpoint_blocked',
  'endpoint_not_allowed',
  'rule_allow',
  'default_allow',
] as const;

export type ReasonCode = (typeof REASON_CODES)[number];

// Una petición de enrutamiento hacia un connector de Sprites. `spriteName` y
// `labels` son la identidad del Sprite que llama; el token nunca aparece aquí.
export interface RouteRequest {
  readonly connector: string;
  readonly connectionId: string | null;
  readonly spriteName: string;
  readonly labels: readonly string[];
  readonly method: string;
  readonly path: string;
  readonly attributes: Readonly<Record<string, AttributeValue>>;
}

export interface MatchedRule {
  readonly id: string;
  readonly effect: Effect;
  readonly priority: number;
}

export interface Decision {
  readonly outcome: Effect;
  readonly policyId: string | null;
  readonly ruleId: string | null;
  readonly reasonCode: ReasonCode;
  readonly reason: string;
  readonly matched: readonly MatchedRule[];
}

// Política de acceso equivalente a la de un connector de Sprites: allow-all
// overrides prefix + labels; bloqueos se comprueban antes que permitidos.
// Docs: https://docs.fly.io/sprites/concepts/connectors.md
export interface AccessPolicyDocument {
  readonly allowAll?: boolean;
  readonly namePrefix?: string;
  readonly spriteLabels?: readonly string[];
  readonly allowedEndpoints?: readonly string[];
  readonly blockedEndpoints?: readonly string[];
}

// Condición de una regla: todos los campos presentes se combinan con AND.
// `path` acepta globs de segmento (*) y de varios segmentos (**).
export interface RouteMatch {
  readonly connector?: string | readonly string[];
  readonly connectionId?: string | readonly string[];
  readonly method?: string | readonly string[];
  readonly path?: string | readonly string[];
  readonly labels?: readonly string[];
  readonly attributes?: Readonly<Record<string, AttributeValue>>;
}

// Una regla puede ser dato (when) o código (predicate), o ambas cosas.
export interface RouteRuleDocument {
  readonly id: string;
  readonly effect: Effect;
  readonly reason?: string;
  readonly priority?: number;
  readonly when?: RouteMatch;
  readonly predicate?: (request: RouteRequest) => boolean;
}

export interface RoutePolicyDocument {
  readonly id: string;
  readonly version: 1;
  readonly connector: string;
  readonly description?: string;
  readonly default?: Effect;
  readonly access?: AccessPolicyDocument;
  readonly rules: readonly RouteRuleDocument[];
}

export type PathPredicate = (path: string) => boolean;

export interface CompiledAccessPolicy {
  readonly allowAll: boolean;
  readonly namePrefix: string | null;
  readonly spriteLabels: readonly string[];
  readonly allowedEndpoints: readonly PathPredicate[];
  readonly blockedEndpoints: readonly PathPredicate[];
}

export interface CompiledRule {
  readonly id: string;
  readonly effect: Effect;
  readonly priority: number;
  readonly reason: string | null;
  readonly index: number;
  readonly matches: (request: RouteRequest) => boolean;
}

export interface CompiledRoutePolicy {
  readonly id: string;
  readonly connector: string;
  readonly version: 1;
  readonly description: string | null;
  readonly defaultEffect: Effect;
  readonly access: CompiledAccessPolicy;
  readonly rules: readonly CompiledRule[];
}

// Puerto de persistencia. Se indexa por conector: cada conector tiene a lo sumo
// una política activa. Un `get` que falla lanza; nunca devuelve "denegar".
export interface RoutePolicyStore {
  put(policy: CompiledRoutePolicy): Promise<CompiledRoutePolicy>;
  get(connector: string): Promise<CompiledRoutePolicy | undefined>;
  remove(connector: string): Promise<boolean>;
  list(): Promise<readonly CompiledRoutePolicy[]>;
}

// API pública de decisión, usada por el motor HTTP y por el agente.
export interface RouteDecisionApi {
  decide(input: unknown): Promise<Decision>;
  setPolicy(document: RoutePolicyDocument): Promise<CompiledRoutePolicy>;
  putPolicy(policy: CompiledRoutePolicy): Promise<CompiledRoutePolicy>;
  getPolicy(connector: string): Promise<CompiledRoutePolicy | undefined>;
  removePolicy(connector: string): Promise<boolean>;
  listPolicies(): Promise<readonly CompiledRoutePolicy[]>;
}
