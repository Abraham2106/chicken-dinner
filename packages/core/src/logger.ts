// Logger estructurado. Cada registro lleva tiempo, nivel, mensaje y campos; los
// campos se redactan antes de llegar a cualquier sink, así que un sink nunca ve
// secretos. Los sinks fallan aislados: un sink roto no tumba al llamador.

import { systemClock, type Clock } from './clock.ts';
import { redact, type RedactOptions } from './redact.ts';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
/** Umbral del logger: un nivel o "silent" para no emitir nada. */
export type LogThreshold = LogLevel | 'silent';

const RANK: Record<LogThreshold, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: Number.POSITIVE_INFINITY,
};

export type LogFields = Readonly<Record<string, unknown>>;

export interface LogRecord {
  readonly time: number;
  readonly level: LogLevel;
  readonly msg: string;
  /** Campos ya redactados y JSON-compatibles (bindings del hijo + campos de la llamada). */
  readonly fields: LogFields;
}

export type LogSink = (record: LogRecord) => void;

export interface Logger {
  readonly threshold: LogThreshold;
  isEnabled(level: LogLevel): boolean;
  log(level: LogLevel, msg: string, fields?: LogFields): void;
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  /** Logger hijo: añade bindings que aparecen en todos sus registros. Comparte sinks. */
  child(bindings: LogFields): Logger;
}

export interface LoggerOptions {
  readonly sinks?: readonly LogSink[];
  readonly threshold?: LogThreshold;
  readonly clock?: Clock;
  readonly bindings?: LogFields;
  readonly redact?: RedactOptions;
  /** Se llama si un sink lanza. El registro se descarta para los demás sinks. */
  readonly onSinkError?: (error: unknown, record: LogRecord) => void;
}

interface LoggerCore {
  readonly sinks: readonly LogSink[];
  readonly threshold: LogThreshold;
  readonly clock: Clock;
  readonly redact: RedactOptions;
  readonly onSinkError: ((error: unknown, record: LogRecord) => void) | undefined;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const threshold = options.threshold ?? 'info';
  if (!(threshold in RANK)) {
    throw new TypeError(`Umbral de log no válido: "${threshold}"`);
  }
  const core: LoggerCore = {
    sinks: [...(options.sinks ?? [])],
    threshold,
    clock: options.clock ?? systemClock,
    redact: options.redact ?? {},
    onSinkError: options.onSinkError,
  };
  return makeLogger(core, { ...(options.bindings ?? {}) });
}

function makeLogger(core: LoggerCore, bindings: LogFields): Logger {
  const isEnabled = (level: LogLevel): boolean => RANK[level] >= RANK[core.threshold];

  const log = (level: LogLevel, msg: string, fields: LogFields = {}): void => {
    if (!isEnabled(level)) return;
    const merged = redact({ ...bindings, ...fields }, core.redact) as Record<string, unknown>;
    const record: LogRecord = {
      time: core.clock.now(),
      level,
      msg: String(msg),
      fields: merged,
    };
    for (const sink of core.sinks) {
      try {
        sink(record);
      } catch (error) {
        core.onSinkError?.(error, record);
      }
    }
  };

  return {
    threshold: core.threshold,
    isEnabled,
    log,
    debug: (msg, fields) => log('debug', msg, fields),
    info: (msg, fields) => log('info', msg, fields),
    warn: (msg, fields) => log('warn', msg, fields),
    error: (msg, fields) => log('error', msg, fields),
    child: (childBindings) => makeLogger(core, { ...bindings, ...childBindings }),
  };
}

export function formatJsonLine(record: LogRecord): string {
  return JSON.stringify({
    time: new Date(record.time).toISOString(),
    level: record.level,
    msg: record.msg,
    fields: record.fields,
  });
}

export function formatPretty(record: LogRecord): string {
  const head = `${new Date(record.time).toISOString()} ${record.level.toUpperCase().padEnd(5)} ${record.msg}`;
  const tail = Object.entries(record.fields)
    .map(([key, value]) => ` ${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('');
  return head + tail;
}

export interface ConsoleSinkOptions {
  readonly format?: 'pretty' | 'json';
}

/** Sink a la consola del proceso (console.debug/info/warn/error según nivel). */
export function consoleSink(options: ConsoleSinkOptions = {}): LogSink {
  const format = options.format ?? 'pretty';
  return (record) => {
    const line = format === 'json' ? formatJsonLine(record) : formatPretty(record);
    switch (record.level) {
      case 'debug':
        console.debug(line);
        break;
      case 'info':
        console.info(line);
        break;
      case 'warn':
        console.warn(line);
        break;
      case 'error':
        console.error(line);
        break;
    }
  };
}

/** Sink de JSON Lines: entrega cada registro terminado en "\n" al escritor dado. */
export function jsonLinesSink(write: (chunk: string) => void): LogSink {
  return (record) => write(`${formatJsonLine(record)}\n`);
}

export interface MemorySink {
  readonly sink: LogSink;
  /** Copia de los registros capturados, del más antiguo al más reciente. */
  records(): LogRecord[];
  clear(): void;
}

/** Sink en memoria acotado: al superar `limit` descarta los más antiguos. */
export function memorySink(options: { readonly limit?: number } = {}): MemorySink {
  const limit = options.limit ?? 1_000;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new TypeError('memorySink: limit debe ser un entero positivo');
  }
  let buffer: LogRecord[] = [];
  return {
    sink: (record) => {
      buffer.push(record);
      if (buffer.length > limit) buffer = buffer.slice(buffer.length - limit);
    },
    records: () => [...buffer],
    clear: () => {
      buffer = [];
    },
  };
}
