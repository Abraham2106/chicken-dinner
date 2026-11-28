# @chicken-dinner/handoff

Formato versionado para guardar un relevo entre agentes, validarlo y producir un brief compacto para la siguiente sesión. El paquete también calcula diferencias entre relevos y ofrece stores de archivos y HTTP.

## API pública

`src/index.ts` exporta:

- **Errores:** `HANDOFF_ERROR_CODES`, `HandoffError`, `isHandoffError`, `HandoffErrorCode`, `HandoffErrorOptions`.
- **Formato y tipos:** `SCHEMA_VERSION`, `ID_PATTERN`, `ISO_TIMESTAMP_PATTERN`, `LIMITS`, `PRIORITIES`, `SEVERITIES` y los tipos `BriefOptions`, `BriefResult`, `CheckItem`, `Checklist`, `Decision`, `Evidence`, `Handoff`, `HandoffDiff`, `HandoffDraft`, `HandoffIssue`, `Identity`, `LineChange`, `LogEntry`, `PendingItem`, `Priority`, `Risk`, `SectionDelta`, `Severity`, `Status`, `ValidationResult`.
- **Validación y serialización:** `assertHandoff`, `validateHandoff`, `canonicalJson`, `checksumHandoff`, `parseHandoff`, `serializeHandoff`.
- **Brief y revisión:** `REDACTION_MARK`, `briefSafe`, `coreBriefLines`, `estimateTokens`, `handoffStrings`, `normalizeInline`, `redactSecrets`, `toBrief`, `checkCompleteness`, `makeChecklist`, `verifyBrief`, `VerifyBriefOptions`.
- **Diferencias:** `diffHandoffs`, `diffLines`, `formatDiff`.
- **Persistencia:** `createHandoff`, `nextHandoff`, `nodeFsStore`, `readChain`, `CreateHandoffOptions`, `HandoffStore`, `NodeFsStoreOptions`.
- **HTTP remoto:** `SPRITES_GATEWAY_BASE`, `createRemoteHandoffStore`, `fetchTransport`, `resolveEndpoint`, `HttpRequest`, `HttpResponse`, `HttpTransport`, `RemoteAuth`, `RemoteEndpoint`, `RemoteHandoffStoreOptions`.

El subpath `@chicken-dinner/handoff/testing` exporta `createManualClock`, `createMemoryHandoffStore`, `fixtureHandoff`, `ManualClock` y `MemoryHandoffStore` para pruebas.

## Comandos

Desde la raíz del monorepo:

```sh
npm test --workspace @chicken-dinner/handoff
node toolchain/node_modules/typescript/bin/tsc -p packages/handoff/tsconfig.json
```

## Límites conocidos

- El estimador de tokens predeterminado es una heurística de caracteres divididos entre cuatro; se puede inyectar un contador en `toBrief`.
- La redacción cubre patrones de credenciales definidos por el paquete; no es un detector universal de secretos.
- El store remoto implementa GET/PUT y espera el formato JSON de lista y archivos que define su API destino. No verifica compatibilidad con un servicio real por sí solo.
- Las diferencias de líneas limitan el tamaño procesado según `LIMITS.maxDiffLines`.
