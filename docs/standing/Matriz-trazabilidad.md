# Standing: matriz de trazabilidad

28 nov 2026. Cruza necesidades (J-xx jurados, U-xx usuario, C-xx restricciones) con requisitos, decisiones, componentes, pruebas, riesgos y estado de evidencia. Definiciones en [SRS.md](SRS.md), [ADRs.md](ADRs.md) y [Matriz-riesgos.md](Matriz-riesgos.md).

Componentes: **Fly** (Sprites, URL, sueño, checkpoints, gateway, Link), **Box**, **Jev**, **Pinecone**, **Ollama**, **Apify**, **Código** (código propio de Standing).

Estado: **Real**, **Sembrado**, **Simulado**; "→" indica el fallback del orden de recorte (ADR-018).

---

## 1. Tabla principal

| Necesidad | Requisito | Prioridad | ADR | Componente | Pruebas | Riesgos | Estado |
|---|---|---|---|---|---|---|---|
| J-06, U-03, C-17 | FR-01 Entrada por invitación | Must | ADR-003 | Código, Fly (URL) | T-03 | R-02, R-08 | Real |
| J-04, C-17 | FR-02 Lazo por relación con dueño | Must | ADR-001, ADR-002, ADR-012 | Código | T-04, T-24, T-30 | R-02, R-23 | Real |
| J-03, U-07 | FR-03 Regla de actualización | Must | ADR-001, ADR-004, ADR-005, ADR-007 | Código | T-04, T-05, T-12 | R-01, R-04, R-23 | Real |
| U-03, U-07 | FR-04 Tabla de niveles | Must | ADR-001 | Código | T-06 | R-12, R-23 | Real |
| J-01, U-01 | FR-05 Tope con techo duro | Must | ADR-014 | Código | T-07 | R-01 | Real |
| J-01, U-04, C-16 | FR-06 Primera compra en Link | Must | ADR-006 | Fly (Link) | T-02, T-08 | R-09, R-22 | Real → Simulado |
| U-01, U-05, C-16 | FR-07 Pagos siguientes dentro del tope | Must | ADR-015 | Código | T-09 | R-16 | Simulado |
| J-04 | FR-08 Continuidad en Pinecone | Must | ADR-008 | Pinecone | T-10, T-11 | R-11, R-18 | Real → Real (comparación simple) |
| J-03 | FR-09 Juicio de Jev | Must | ADR-007 | Jev | T-12, T-13 | R-10, R-17 | Real (grabado) |
| J-02, U-01 | FR-10 Diario en Box | Must | ADR-009 | Box | T-14 | R-10 | Real |
| J-02 | FR-11 Corrección humana en Box | Could | ADR-009 | Box, Código | T-15 | R-24 | Real |
| J-01, C-12, C-13 | FR-12 Consolidación ligada al sueño | Should | ADR-011 | Fly (sueño, checkpoints), Código | T-16, T-18 | R-19 | Real |
| J-01, C-13 | FR-13 Diff contra checkpoint | Should | ADR-011 | Fly (checkpoints), Código | T-17 | R-19 | Real |
| U-07 | FR-14 Exploración | Could | ADR-016 | Código | T-19 | R-03 | Real (con eventos sembrados) |
| J-06, C-02 | FR-15 Servicio con Apify | Should | ADR-018 | Apify (conector) | T-20 | R-17, R-18 | Real → Simulado |
| J-05 | FR-16 Razonamiento con Ollama | Should | ADR-010 | Ollama | T-21 | R-18 | Real → Simulado |
| J-06, J-03, U-05 | FR-17 Página /proof | Must | ADR-017 | Código, Fly (URL) | T-23, T-25 | R-06, R-16 | Real |
| U-05, J-03 | FR-18 Historia sembrada como eventos | Must | ADR-012 | Código | T-24 | R-05 | Sembrado |
| J-01, C-01, C-14 | FR-19 Sprites de cuentas distintas | Must | ADR-013 | Fly | T-01, T-32 | R-07, R-21 | Real |
| J-06, U-05 | FR-20 README honesto | Must | ADR-017 | Código | T-26 | R-06 | Real |
| C-03 a C-07 | FR-21 Entrega completa | Must | — | — | T-27, T-29 | R-13, R-14, R-25 | Real |
| C-15, C-02 | NFR-01 Sin credenciales en Sprites | Must | ADR-010 | Fly (gateway) | T-22 | R-18 | Real |
| J-03 | NFR-02 Reproducible sin red | Must | ADR-007 | Código, Jev (grabado) | T-12 | R-10 | Real |
| C-11, C-12 | NFR-03 Sprites pueden dormir | Must | ADR-011, ADR-013 | Fly | T-18 | R-08, R-19 | Real |
| C-11 | NFR-04 Control de costo | Must | ADR-003, ADR-013 | Fly | T-28 | R-08, R-22 | Real |
| J-02, U-01 | NFR-05 Diario legible | Must | ADR-009 | Box | T-14 | R-12 | Real |
| J-03, J-04 | NFR-06 Cada cambio cita su causa | Must | ADR-007, ADR-009 | Código, Box | T-14, T-23 | R-10 | Real |
| U-05 | NFR-07 Etiquetado real/sembrado/simulado | Must | ADR-012, ADR-015, ADR-017 | Código, Box | T-25 | R-16 | Real |
| J-03 | NFR-08 Determinismo | Must | ADR-007 | Código | T-04, T-05, T-19 | R-10 | Real |
| J-03 | NFR-09 Recalcular solo lo que cambió | Could | ADR-007 | Código | T-31 | — | Real |
| C-12 | NFR-10 Tolerar despertar en frío | Should | ADR-013 | Fly | T-32 | R-21 | Real |
| U-01 | NFR-11 Pocas aprobaciones | Must | ADR-014, ADR-009 | Código | T-29 | R-15 | Real |
| U-02 | NFR-12 Nombres en inglés | Must | — | — | T-26 | — | Real |
| J-06 | NFR-13 Datos externos como datos | Should | ADR-007 | Código, Apify | T-20 | R-17 | Real |
| U-04, U-05 | NFR-14 No prometer de más | Must | ADR-001, ADR-005, ADR-017 | — | T-26 | R-06, R-12 | Real |

## 2. Tabla inversa por jurado

| Jurado | Lo que valora (resumen) | Requisitos que le responden | Momento del demo | Riesgo si se recorta |
|---|---|---|---|---|
| J-01 Scott Johnston (Fly.io) | Plataforma con una solución encima; agentes con ciclo de verificación; aislamiento; humor bien hecho | FR-01, FR-05, FR-06, FR-12, FR-13, FR-19; NFR-01, NFR-03, NFR-04 | 0–10 s (llega por invitación), 10–25 s (Link), 50–60 s (duerme, diff del checkpoint) | Si cae Link, sigue teniendo Sprites, sueño y checkpoints |
| J-02 Carter Rabasa (Box) | Archivos legibles que una persona abre, corrige o revierte | FR-10, FR-11; NFR-05, NFR-06, NFR-07 | 25–40 s (línea del cambio en Box) | FR-11 es Could: sin él, Box es legible pero no se ve la corrección |
| J-03 Daniel Gafni (TypeSafe) | Lógica en código; Jev como "if inteligente"; origen de cada dato; honestidad | FR-03, FR-09, FR-17, FR-18; NFR-02, NFR-06, NFR-08, NFR-09 | 25–40 s (Jev juzga, W sube) | Ninguno: todo es "no se toca" |
| J-04 Asaf Ashirov (Pinecone) | Memoria con procedencia; cinco partes del contexto | FR-02, FR-08; NFR-06 | 40–50 s (control negativo de continuidad) | Con el fallback sin Pinecone, pierde su pieza |
| J-05 Michael Chiang (Ollama) | Privacidad en modelos abiertos; origen del cómputo | FR-16 | Implícito en 25–40 s (no se ve en pantalla) | Ollama es segundo en recortarse: puede quedar sin pieza |
| J-06 Robert-George Crupa (Apify) | Agentes externos que piden servicios; datos no confiables; /proof con controles que fallan; lo escrito por IA; sin x402 | FR-01, FR-15, FR-17, FR-20; NFR-13, NFR-14 | 0–10 s (pide un servicio), 40–50 s (control negativo), /proof | Si cae Apify, conserva /proof y los controles negativos |

### Por preferencia del usuario

| Preferencia | Requisitos y decisiones | Cómo se verifica |
|---|---|---|
| U-01 Poca burocracia | FR-05, FR-07, FR-10, NFR-11; ADR-009, ADR-014 | T-29: como máximo 2 aprobaciones en el demo |
| U-02 Nombres en inglés | NFR-12 | T-26 |
| U-03 Seguridad como capa | FR-01, FR-04; ADR-003 | T-26 (el pitch no abre con seguridad) |
| U-04 Sin cripto ni marketplace | FR-06; NFR-14; ADR-006 | T-26 |
| U-05 Honestidad | FR-07, FR-17, FR-18, FR-20; NFR-07, NFR-14; ADR-012, ADR-015, ADR-017 | T-24, T-25, T-26 |
| U-06 Agentes, no tratos entre personas | Alcance (SRS §2.2) | Ver huecos |
| U-07 Lo social mide o coordina | FR-03, FR-04, FR-14; ADR-001 | Ver huecos |

## 3. Huecos

### 3.1 Requisitos sin prueba automática

Todos los FR y NFR tienen al menos una prueba. Las que son solo revisión manual:

| Requisito | Prueba manual | Comentario |
|---|---|---|
| FR-20, NFR-12, NFR-14 | T-26 | Revisión de textos; conviene hacerla con una lista escrita |
| FR-21 | T-27 | Lista de entrega |
| NFR-04 | T-28 | Depende del panel de uso de Fly |
| NFR-11, UC-01 | T-29 | Ensayo del demo |

### 3.2 Jurados con cobertura débil

- **J-05 (Ollama):** un solo requisito (FR-16), prioridad Should, segundo en recortarse y sin momento visible en el demo. **Acción:** mostrar en pantalla, en el paso 3, que el razonamiento corre en Ollama Cloud, o poner una fila en /proof con la llamada. Si se recorta, decirlo en el README.
- **J-04 (Pinecone):** depende de FR-08. El fallback (comparación simple) le quita la pieza. **Acción:** tratar Pinecone como "no se toca" en la práctica, o aceptar el costo de forma explícita.
- **J-02 (Box):** la corrección humana (FR-11) es Could. Sin ella, Box es un registro de solo lectura y pierde "corregir o revertir". **Acción:** si sobra tiempo, FR-11 es lo primero que se agrega.

### 3.3 Preferencias sin requisito verificable

- **U-06** solo se cumple por alcance. No necesita prueba propia; se agrega a la lista de T-26 ("ningún ejemplo depende de una negociación entre personas").
- **U-07** se cumple por diseño (ADR-001) sin una prueba que lo muestre. **Propuesta:** una fila en /proof que diga qué pasa si se quita la red (todos los lazos en 0: cada compra pide aprobación y todo agente queda en "conexión nueva").

### 3.4 Restricciones sin verificación

| Restricción | Hueco | Propuesta |
|---|---|---|
| C-03 Hecho en la semana | Sin prueba | El historial de git del repositorio público lo muestra |
| C-08 Términos de servicio | Sin prueba | Revisión rápida antes de entregar |
| C-18 Uso restringido de la tesis | Sin prueba | T-26 incluye "no hay código copiado del repositorio de la tesis; la regla se cita" |

### 3.5 Riesgos sin mitigación construida

| Riesgo | Hueco |
|---|---|
| R-15 Aprobar cada compra quizá no molesta | Nada en el sistema lo valida; es un supuesto de mercado. Solo se puede mitigar en el pitch |
| R-23 Dirección del lazo ambigua | Depende de PA-14; sin decidirlo, FR-04 y FR-05 pueden usar lazos distintos sin decirlo |
| R-24 Corrección humana contra la regla | Depende de PA-05 |

### 3.6 Decisiones propuestas que bloquean requisitos Must

- **ADR-013** (topología) bloquea FR-19 y con él todo el demo. Se resuelve con T-01.
- **ADR-011** (consolidación) bloquea FR-12 y FR-13 (Should). Se resuelve con T-16 a T-18.
