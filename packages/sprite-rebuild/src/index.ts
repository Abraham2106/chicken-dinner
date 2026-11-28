// API pública del reconstructor de Sprites. Los dobles en memoria viven en
// ./testing.ts y se exportan aparte desde el package.json para no mezclarlos
// con el código de producción.

export * from './errors.ts';
export * from './control.ts';
export * from './executor.ts';
export * from './probe.ts';
export * from './rebuild.ts';
export * from './sources.ts';
export * from './transport.ts';

export type {
  CommandExecutor,
  CommandRequest,
  CommandResult,
  ConnectorProbeResult,
  ConnectorRef,
  CreateSpriteSpec,
  FileWriter,
  GitSourceSpec,
  HealthSpec,
  HttpMethod,
  HttpRequest,
  HttpResponse,
  HttpTransport,
  IndexEntry,
  IndexSpec,
  ProbeCheck,
  ProbeDeps,
  ProbeOptions,
  ProbePathPolicy,
  ProbeReport,
  ProbeTarget,
  RemoteAuth,
  RemoteFileSpec,
  RemoteSourceRef,
  ReportSink,
  RebuildDeps,
  RebuildPlan,
  RebuildResult,
  RebuildStep,
  ServiceSpec,
  SpriteControl,
  SpriteView,
} from './types.ts';
