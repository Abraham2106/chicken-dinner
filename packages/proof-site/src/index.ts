// API pública de @chicken-dinner/proof-site.
// Los fakes y servidores de prueba están en el subpath "./testing".

export {
  PROOF_SITE_ERROR_CODES,
  ProofSiteError,
  fail,
  isProofSiteError,
} from './errors.ts';
export type { ProofSiteErrorCode, ProofSiteErrorOptions } from './errors.ts';

export {
  JUDGE_BUDGETS,
  JUDGE_BUDGET_IDS,
  FACT_STATUSES,
  EVIDENCE_KINDS,
  STATUS_LABELS,
  OVERALL_LABELS,
  budgetInfo,
} from './types.ts';
export type {
  JudgeBudget,
  BudgetInfo,
  FactStatus,
  EvidenceKind,
  OverallStatus,
  Evidence,
  Failure,
  Fact,
  FactsDocument,
  FactsSummary,
  SitePage,
  FactsSource,
  RequestHandler,
} from './types.ts';

export { parseFacts, parseFactsJson, assertKeys } from './validate.ts';
export type { JsonRecord } from './validate.ts';

export { sortedFacts, factsForBudget, summarize } from './facts.ts';

export {
  escapeHtml,
  renderIndexPage,
  renderJudgeIndexPage,
  renderJudgePage,
  renderProofPage,
  renderEstadoMarkdown,
} from './render.ts';

export { buildSite } from './site.ts';

export {
  fetchTransport,
  listenHttp,
  sendJson,
  writeHttpError,
} from './http.ts';
export type {
  HttpRequest,
  HttpResponse,
  HttpTransport,
  ListeningServer,
} from './http.ts';

export {
  createMemoryFactsSource,
  createFileFactsSource,
  createHttpFactsSource,
  loadFacts,
} from './source.ts';
export type { HttpFactsSourceOptions } from './source.ts';

export { createProofSiteHandler, startProofSiteServer } from './server.ts';
export type { ProofSiteServerOptions, ProofSiteServer } from './server.ts';

export { artifactPath, writeSiteArtifacts } from './artifacts.ts';
