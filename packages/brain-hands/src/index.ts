// API pública de @chicken-dinner/brain-hands.
// Los fakes, relojes manuales y el control plane HTTP falso están en
// "@chicken-dinner/brain-hands/testing".

export {
  BRAIN_HANDS_ERROR_CODES,
  BrainHandsError,
  asBrainHandsError,
  invalidArgument,
  isBrainHandsError,
  type BrainHandsErrorCode,
  type BrainHandsErrorOptions,
  type DetailValue,
} from './errors.ts';

export { systemClock, type Clock } from './clock.ts';

export { encodeFilePath, parentDirectory, safeFileName, validateFilePath, MAX_PATH_BYTES } from './paths.ts';

export {
  CODE_LANGUAGES,
  DEFAULT_WORKSPACE_DIR,
  MAX_SOURCE_BYTES,
  artifactDirectory,
  isCodeArtifact,
  prepareCode,
  sha256Text,
  validateCodeArtifact,
  type CodeArtifact,
  type CodeInput,
  type CodeLanguage,
  type PrepareCodeOptions,
} from './code.ts';

export {
  AUDIT_EVENT_TYPES,
  createMemoryAuditSink,
  safeCodeDetails,
  safeEnvDetails,
  safeExecDetails,
  type AuditEvent,
  type AuditEventType,
  type AuditSink,
  type SafeEnvironmentDetails,
} from './audit.ts';

export {
  MAX_EXEC_TIMEOUT_MS,
  MAX_TTL_MS,
  MIN_TTL_MS,
  type ExecRequest,
  type ExecResult,
  type FileEntry,
  type Machine,
  type MachineCreateSpec,
  type MachineFilter,
  type MachineProvider,
  type MachineRole,
  type MachineState,
} from './port.ts';

export {
  MAX_ENV_BYTES,
  MAX_ENV_COUNT,
  MAX_FILE_BYTES,
  MemoryMachineProvider,
  validateExecRequest,
  type ExecHandler,
  type ExecHandlerResult,
  type MemoryMachineProviderOptions,
  type MemoryMachineStats,
} from './memory.ts';

export {
  DEFAULT_HOME_NAME,
  DEFAULT_HOME_STATE_PATH,
  HOME_STATE_VERSION,
  MAX_HOME_VALUE_BYTES,
  HomeSprite,
  type HomeSpriteOptions,
  type HomeState,
} from './home.ts';

export {
  DEFAULT_EXEC_TIMEOUT_MS,
  DEFAULT_TTL_MS,
  HandsRunner,
  withHands,
  type HandsOptions,
  type HandsRequest,
  type HandsResult,
  type HandsSession,
  type WithHandsOptions,
} from './hands.ts';

export {
  DEFAULT_HTTP_TIMEOUT_MS,
  HttpMachineProvider,
  createControlPlaneHandler,
  fetchRequester,
  type HttpRequest,
  type HttpResponse,
  type HttpRequester,
} from './http.ts';
