// Contratos del kernel que aún NO tienen implementación completa en core. Son la
// forma estable que usarán los paquetes de bulk; ver README, sección "Trabajo pendiente".
// Solo tipos: no hay código en runtime en este archivo.

import type { Clock } from './clock.ts';
import type { CdError } from './errors.ts';
import type { LogFields, Logger } from './logger.ts';
import type { Result } from './result.ts';

// ---------------------------------------------------------------------------
// ConfigLoader
// ---------------------------------------------------------------------------

/** Fuente de configuración. Las fuentes posteriores sobrescriben a las anteriores. */
export interface ConfigSource {
  readonly name: string;
  /** Pares clave-valor sin validar. Las claves de secreto deben marcarse en el esquema. */
  read(): Promise<LogFields> | LogFields;
}

export interface ConfigLoader<T> {
  /** Combina las fuentes, valida contra el esquema y devuelve la configuración tipada. Nunca lanza. */
  load(sources: readonly ConfigSource[]): Promise<Result<T, CdError>>;
}

// ---------------------------------------------------------------------------
// PluginRegistry
// ---------------------------------------------------------------------------

export interface PluginContext {
  readonly logger: Logger;
  readonly clock: Clock;
  readonly signal: AbortSignal;
}

export interface Plugin {
  readonly name: string;
  /** Nombres de plugins que deben arrancar antes. */
  readonly dependsOn?: readonly string[];
  start?(context: PluginContext): Promise<void>;
  stop?(context: PluginContext): Promise<void>;
}

export interface PluginRegistry {
  /** Rechaza nombres duplicados con "plugin.duplicate". */
  register(plugin: Plugin): Result<void, CdError>;
  get(name: string): Plugin | undefined;
  /** Orden topológico de arranque. "plugin.cycle" o "plugin.missing_dependency" si no existe. */
  startOrder(): Result<readonly string[], CdError>;
  /** Arranca en orden; si uno falla, detiene los ya arrancados en orden inverso. */
  start(context: PluginContext): Promise<Result<void, CdError>>;
  /** Detiene en orden inverso al de arranque. */
  stop(context: PluginContext): Promise<Result<void, CdError>>;
}

// ---------------------------------------------------------------------------
// Scheduler (cron de 5 campos, UTC)
// ---------------------------------------------------------------------------

export type ScheduledJob = (signal: AbortSignal) => Promise<void>;

export interface ScheduleHandle {
  readonly id: string;
  /** Próxima ejecución en ms de época, o null si está detenido. */
  readonly nextRunAt: number | null;
  stop(): Promise<void>;
}

export interface Scheduler {
  /** Expresión cron de 5 campos: "minuto hora día-mes mes día-semana". Rechaza con "invalid_cron". */
  schedule(expression: string, job: ScheduledJob, options?: { readonly name?: string }): Result<ScheduleHandle, CdError>;
  /** Próximo instante (ms) que cumple la expresión estrictamente después de `after`. */
  nextRun(expression: string, after: number): Result<number, CdError>;
  stopAll(): Promise<void>;
}

// ---------------------------------------------------------------------------
// RateLimiter (token bucket)
// ---------------------------------------------------------------------------

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  /** Milisegundos hasta que haya tokens suficientes; 0 si se permitió. */
  readonly retryAfterMs: number;
}

export interface RateLimiter {
  /** Intenta consumir `cost` tokens de la clave sin esperar. */
  consume(key: string, cost?: number): Promise<RateLimitDecision>;
  /** Espera hasta poder consumir `cost` tokens. Rechaza con "cancelled" si el signal aborta. */
  take(key: string, cost?: number, signal?: AbortSignal): Promise<void>;
}
