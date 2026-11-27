// API pública de @chicken-dinner/core. Los utilitarios de prueba están en
// "@chicken-dinner/core/testing". Los contratos de config, plugins, scheduler y
// rate limit son solo tipos (ver contracts.ts).

export {
  CORE_ERROR_CODES,
  CdError,
  isCdError,
  isValidErrorCode,
  toCdError,
  type CdErrorCode,
  type CdErrorJson,
  type CdErrorOptions,
  type CoreErrorCode,
} from './errors.ts';

export {
  all,
  andThen,
  err,
  fromPromise,
  isErr,
  isOk,
  map,
  mapErr,
  ok,
  tryCatch,
  unwrap,
  unwrapOr,
  type Err,
  type Ok,
  type Result,
} from './result.ts';

export { systemClock, type Clock } from './clock.ts';
export { DURATION_UNITS, formatDuration, parseDuration, type DurationUnit } from './duration.ts';

export {
  REDACTED,
  isSensitiveKey,
  redact,
  type RedactOptions,
} from './redact.ts';

export {
  LOG_LEVELS,
  consoleSink,
  createLogger,
  formatJsonLine,
  formatPretty,
  jsonLinesSink,
  memorySink,
  type ConsoleSinkOptions,
  type LogFields,
  type LogLevel,
  type LogRecord,
  type LogSink,
  type LogThreshold,
  type Logger,
  type LoggerOptions,
  type MemorySink,
} from './logger.ts';

export {
  EventBus,
  type EmitReport,
  type EventBusOptions,
  type EventEnvelope,
  type EventKey,
  type EventListener,
  type EventMap,
  type ListenerFailure,
  type Unsubscribe,
} from './events.ts';

export {
  backoffDelay,
  retry,
  type BackoffOptions,
  type Jitter,
  type RetryOptions,
} from './retry.ts';

export {
  abortErrorFrom,
  abortable,
  createDeadline,
  sleep,
  withTimeout,
  type Deadline,
  type TimeoutOptions,
} from './cancel.ts';

export {
  createUlidFactory,
  isUlid,
  ulid,
  ulidTime,
  type UlidFactory,
  type UlidFactoryOptions,
} from './ulid.ts';

export { Mutex, Semaphore, type Release } from './concurrency.ts';

export type {
  ConfigLoader,
  ConfigSource,
  Plugin,
  PluginContext,
  PluginRegistry,
  RateLimitDecision,
  RateLimiter,
  ScheduledJob,
  ScheduleHandle,
  Scheduler,
} from './contracts.ts';
