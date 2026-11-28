// Puertos y tipos del reconstructor de Sprites. Sin clases: contratos puros para
// que los adapters se inyecten y los tests usen dobles sin tocar la red.

import type { SpriteRebuildErrorCode } from './errors.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface HttpRequest {
  readonly method: HttpMethod;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs?: number;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export type RemoteAuth =
  | { readonly kind: 'gateway'; readonly provider: string; readonly connectionId: string }
  | { readonly kind: 'token'; readonly baseUrl: string; readonly token: string };

export interface CommandRequest {
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly timeoutMs?: number;
}

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type CommandExecutor = (request: CommandRequest) => Promise<CommandResult>;

export interface FileWriter {
  write(path: string, content: string): Promise<void>;
}

export interface CreateSpriteSpec {
  readonly name: string;
  readonly org?: string;
  readonly urlAuth?: 'sprite' | 'public';
  readonly labels?: readonly string[];
}

export interface SpriteView {
  readonly id: string;
  readonly name: string;
  readonly organization: string;
  readonly url: string;
  readonly status: string;
}

export interface ServiceSpec {
  readonly name: string;
  readonly cmd: string;
  readonly args: readonly string[];
  readonly httpPort?: number;
  readonly dir?: string;
  readonly needs?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

export interface SpriteControl {
  createSprite(spec: CreateSpriteSpec): Promise<SpriteView>;
  registerService(sprite: string, spec: ServiceSpec): Promise<void>;
}

export interface GitSourceSpec {
  readonly repoUrl: string;
  readonly ref?: string;
  readonly dest: string;
}

export interface RemoteSourceRef {
  readonly auth: RemoteAuth;
  readonly path: string;
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
  readonly timeoutMs?: number;
}

export interface RemoteFileSpec {
  readonly path: string;
  readonly source: RemoteSourceRef;
}

export interface IndexSpec {
  readonly name: string;
  readonly source: RemoteSourceRef;
  readonly outputPath?: string;
}

export interface IndexEntry {
  readonly id: string;
  readonly path: string;
  readonly content: string;
}

export interface HealthSpec {
  readonly path?: string;
  readonly expectedStatus?: number;
  readonly attempts?: number;
  readonly intervalMs?: number;
  readonly timeoutMs?: number;
}

export interface RebuildPlan {
  readonly sprite: CreateSpriteSpec;
  readonly git: GitSourceSpec;
  readonly files?: readonly RemoteFileSpec[];
  readonly index?: readonly IndexSpec[];
  readonly service: ServiceSpec;
  readonly health?: HealthSpec;
}

export interface RebuildStep {
  readonly name: string;
  readonly detail: string;
}

export interface RebuildResult {
  readonly sprite: SpriteView;
  readonly steps: readonly RebuildStep[];
  readonly health: { readonly url: string; readonly status: number; readonly attempts: number };
}

export interface RebuildDeps {
  readonly control: SpriteControl;
  readonly executor: CommandExecutor;
  readonly transport: HttpTransport;
  readonly files: FileWriter;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface ConnectorRef {
  readonly provider: string;
  readonly connectionId: string;
}

export interface ProbePathPolicy {
  readonly innocuousPath: string;
  readonly forbiddenPath: string;
  readonly method?: HttpMethod;
  readonly body?: string;
  readonly timeoutMs?: number;
}

export interface ProbeTarget extends ConnectorRef, ProbePathPolicy {}

export interface ProbeCheck {
  readonly kind: 'innocuous' | 'forbidden';
  readonly status: number | null;
  readonly ok: boolean;
  readonly expected: string;
}

export interface ConnectorProbeResult extends ConnectorRef {
  readonly innocuous: ProbeCheck;
  readonly forbidden: ProbeCheck;
  readonly ok: boolean;
  readonly error?: { readonly code: SpriteRebuildErrorCode; readonly message: string };
}

export interface ProbeReport {
  readonly version: 1;
  readonly generatedAt: string;
  readonly summary: { readonly total: number; readonly passed: number; readonly failed: number };
  readonly connectors: readonly ConnectorProbeResult[];
}

export interface ReportSink {
  write(name: string, content: string): Promise<void>;
}

export interface ProbeOptions {
  readonly targets: readonly ProbeTarget[];
  readonly reportName?: string;
}

export interface ProbeDeps {
  readonly transport: HttpTransport;
  readonly sink: ReportSink;
  readonly now?: () => Date;
}
