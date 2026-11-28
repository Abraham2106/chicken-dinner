// Entrada del directorio de tests. `node --test packages/connectors-misc/test/`
// resuelve el directorio a este archivo; las suites viven en *.test.ts.
// Las mismas suites se descubren por separado con `node --test` sin argumentos.

import './transport.test.ts';
import './exa.test.ts';
import './tavily.test.ts';
import './firecrawl.test.ts';
import './agentmail.test.ts';
import './resend.test.ts';
import './slack.test.ts';
import './github.test.ts';
import './gateway.test.ts';
