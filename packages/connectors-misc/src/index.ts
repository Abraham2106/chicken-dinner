// API pública de @chicken-dinner/connectors-misc.
// Los transportes falsos para tests están en "@chicken-dinner/connectors-misc/testing".

export {
  CONNECTOR_ERROR_CODES,
  ConnectorError,
  isConnectorError,
  type ConnectorErrorOptions,
  type ConnectorErrorCode,
  type ConnectorProvider,
} from './errors.ts';

export {
  SPRITES_GATEWAY_BASE,
  assertSuccess,
  errorCodeForStatus,
  fetchTransport,
  readJson,
  readJsonArray,
  readJsonObject,
  redactSecrets,
  resolveEndpoint,
  segment,
  send,
  withAuthDefaults,
  type AuthConfig,
  type AuthDefaults,
  type ClientConfig,
  type ClientOptions,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type QueryValue,
  type RequestSpec,
} from './transport.ts';

export {
  ExaClient,
  type ExaClientOptions,
  type ExaContentsOptions,
  type ExaGetContentsRequest,
  type ExaResult,
  type ExaResponse,
  type ExaSearchRequest,
  type ExaSearchType,
  type ExaStatus,
} from './exa.ts';

export {
  TavilyClient,
  type TavilyAnswerMode,
  type TavilyClientOptions,
  type TavilyRawContentMode,
  type TavilyResult,
  type TavilySearchDepth,
  type TavilySearchRequest,
  type TavilySearchResponse,
  type TavilyTimeRange,
  type TavilyTopic,
} from './tavily.ts';

export {
  FirecrawlClient,
  type FirecrawlClientOptions,
  type FirecrawlCrawlJob,
  type FirecrawlCrawlRequest,
  type FirecrawlFormat,
  type FirecrawlScrapeRequest,
  type FirecrawlScrapeResult,
} from './firecrawl.ts';

export {
  AgentMailClient,
  type AgentMailAddress,
  type AgentMailClientOptions,
  type AgentMailListRequest,
  type AgentMailListResult,
  type AgentMailMessage,
  type AgentMailSendRequest,
  type AgentMailSendResult,
} from './agentmail.ts';

export {
  ResendClient,
  type ResendAddress,
  type ResendAttachment,
  type ResendClientOptions,
  type ResendSendEmailRequest,
  type ResendSendEmailResult,
  type ResendTag,
} from './resend.ts';

export {
  SlackClient,
  type SlackClientOptions,
  type SlackHistoryRequest,
  type SlackHistoryResult,
  type SlackMessage,
  type SlackPostMessageRequest,
  type SlackPostMessageResult,
} from './slack.ts';

export {
  GitHubIssuesClient,
  type GitHubClientOptions,
  type GitHubCommentRequest,
  type GitHubCreateIssueRequest,
  type GitHubIssue,
  type GitHubIssueComment,
  type GitHubIssueSort,
  type GitHubIssueState,
  type GitHubListIssuesRequest,
  type GitHubSortDirection,
} from './github.ts';
