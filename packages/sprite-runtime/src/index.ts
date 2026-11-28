// API pública de @chicken-dinner/sprite-runtime.
// Los fakes, relojes manuales y servidores falsos están en
// "@chicken-dinner/sprite-runtime/testing".

export {
  RUNTIME_ERROR_CODES,
  RuntimeError,
  asRuntimeError,
  isRuntimeError,
  type RuntimeErrorCode,
  type RuntimeErrorOptions,
  type DetailValue,
} from './errors.ts';

export {
  DEFAULT_SLEEP_THRESHOLD_MS,
  SleepDetector,
  compareSnapshots,
  sampleClock,
  systemClockSource,
  type ClockSnapshot,
  type ClockSource,
  type SleepEvidence,
  type SleepDetectorOptions,
  type SleepReason,
} from './clock.ts';

export {
  WAKE_QUESTION,
  SleepGateError,
  WakeGate,
  type GateDecision,
  type GateReason,
  type Reconciliation,
  type WakeGateOptions,
} from './wake.ts';

export {
  DEFAULT_EXEC_TIMEOUT_MS,
  assertExecRequest,
  systemExecutor,
  type ExecRequest,
  type ExecResult,
  type Executor,
} from './transport.ts';

export { SPRITES_GATEWAY_BASE, gatewayRequestHeaders, spritesGatewayUrl } from './gateway.ts';

export {
  DEFAULT_SOCKET_PATH,
  SPRITE_VHOST,
  nodeHttpRequester,
  unixSocketTransport,
  type RawHttpRequest,
  type RawHttpRequester,
  type RawHttpResponse,
  type SocketMethod,
  type SocketRequest,
  type SocketResponse,
  type SocketTransport,
} from './socket.ts';

export {
  DEFAULT_HTTP_PORT,
  SERVICE_NAME_PATTERN,
  SpriteServices,
  assertServiceStarted,
  parseServiceStream,
  serviceCreateArgs,
  serviceCreateRequest,
  validateServiceDefinition,
  type ServiceDefinition,
  type ServiceEvent,
  type ServiceInfo,
  type ServiceState,
  type SpriteServicesOptions,
} from './services.ts';

export {
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_TASK_EXPIRE,
  MAX_EXPIRE_SECONDS,
  TASK_NAME_PATTERN,
  Heartbeat,
  TaskHold,
  TasksClient,
  expireToSeconds,
  systemScheduler,
  type Expire,
  type HeartbeatOptions,
  type Scheduler,
  type TaskHoldOptions,
  type TaskInfo,
} from './tasks.ts';

export {
  PROGRESS_VERSION,
  FileProgressStore,
  StepRunner,
  validateProgressMark,
  type FileProgressStoreOptions,
  type ProgressMark,
  type ProgressStore,
  type Step,
  type StepContext,
  type StepReport,
  type StepRunnerOptions,
} from './steps.ts';
