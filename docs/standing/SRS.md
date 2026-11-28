# Standing: Especificación de requisitos de software (SRS)

Versión 0.1, 28 nov 2026 (hora de Costa Rica). Inspirada en ISO/IEC/IEEE 29148, recortada a lo que sirve para 40 horas de trabajo.

Fuente única: [standing-contexto.md](standing-contexto.md). Apoyo: [referencias/investigacion-profunda.md](referencias/investigacion-profunda.md). Lo que no está en esas fuentes aparece como **SUPUESTO** (SUP-xx) o **PREGUNTA ABIERTA** (PA-xx).

Documentos hermanos: [ADRs.md](ADRs.md), [Matriz-trazabilidad.md](Matriz-trazabilidad.md), [Matriz-riesgos.md](Matriz-riesgos.md).

---

## 0. Convenciones

| Prefijo | Significado | Dónde se define |
|---|---|---|
| FR-xx | Requisito funcional | §7 |
| NFR-xx | Requisito no funcional | §8 |
| C-xx | Restricción (hackatón o plataforma) | §5 |
| SUP-xx | Supuesto | §6 |
| PA-xx | Pregunta abierta | §11 |
| J-xx | Necesidad de un jurado | §4.2 |
| U-xx | Preferencia del usuario | §4.3 |
| T-xx | Prueba | §10 |
| ADR-xxx | Decisión de arquitectura | ADRs.md |
| R-xx | Riesgo | Matriz-riesgos.md |

**Prioridad (MoSCoW, pensada para 40 horas):** Must = sin esto no hay demo; Should = el demo pierde una pieza visible; Could = si sobra tiempo; Won't = fuera de esta entrega.

**Estado de evidencia** (de la §6 del contexto):
- **Real:** corre de verdad, con servicios reales.
- **Sembrado:** datos de partida preparados a mano como *eventos* y marcados; los pesos los calcula la regla.
- **Simulado:** el comportamiento se imita y se dice en pantalla y en /proof.

"Fallback" indica el estado que toma un requisito si se aplica el orden de recorte (ADR-018).

---

## 1. Propósito

Standing es una capa de confianza aprendida para agentes de dueños distintos que corren en Fly.io Sprites. Para cada relación entre dos agentes guarda un lazo dirigido W entre 0 y 1. Ese número decide tres cosas:

1. **Pagos:** cuánto puede gastar un agente con esa contraparte sin pedir aprobación humana.
2. **Permisos:** qué herramientas le abre el anfitrión al visitante.
3. **Identidad como continuidad:** si el agente se comporta como siempre. Si cambia mucho, el lazo cae y se le trata como desconocido.

El lazo se aprende de la historia de la relación con una regla hebbiana modulada por recompensa, adaptada de la ecuación 7 de *Wired Together* (Marcu, TU Delft, 2026).

**Gancho:** "Today you approve every payment your agent makes, forever. With Standing you approve the first one. Trust grows with every good interaction, and shrinks the moment something goes wrong."

**Descripción para el formulario (borrador, C-07):** "Standing is a learned trust layer for agents from different owners on Fly.io Sprites: each relationship earns its own spending limit, permissions and identity check from its history. You approve the first payment; trust grows with good interactions and shrinks when something goes wrong."

Este documento sirve a quien construya el sistema (una o dos personas) y fija qué se muestra a los jurados y con qué nivel de evidencia.

## 2. Alcance

### 2.1 Dentro del alcance

- Entrada de agentes de otras cuentas por invitación.
- Un lazo dirigido por relación, actualizado con la regla de §7.3.
- Una tabla de niveles que convierte W en herramientas y tope de gasto.
- Tope de gasto creciente y lento, con techo duro.
- Primera compra con una contraparte aprobada por una persona en Link.
- Detector de continuidad con Pinecone.
- Juicio de resultado con Jev ("¿salió bien?").
- Diario legible y reversible en Box.
- Consolidación "nocturna" ligada al sueño del Sprite: olvido, poda y checkpoint.
- Exploración hacia lazos débiles o nuevos.
- Un servicio de ejemplo hecho con un Actor de Apify y razonamiento privado con Ollama Cloud.
- Página /proof con controles negativos y etiquetas real/sembrado/simulado.
- Demo de 60 segundos y entregables del hackatón.

### 2.2 Fuera del alcance (Won't)

Ideas descartadas en la §3 del contexto, más límites explícitos:

| Fuera de alcance | Motivo |
|---|---|
| Agente para estudiantes ("Semestre") | Descartado por el usuario |
| Nombres con apelación local (Pulpería, Barrio, Catador Real…) | Preferencia U-02 |
| Negociaciones entre personas (salario, auto, viaje, Blind Table como trato) | Preferencia U-06 |
| Producto centrado en prevención de ataques (Taster, Flight Recorder) | Carril saturado; preferencia U-03 |
| Marketplace de agentes | Ya existe (Delagent, HireWire, Cuttlefish); preferencia U-04 |
| Pagos cripto, x402 | Preferencia U-04; Robert-George Crupa quitó x402 del servidor MCP de Apify (J-06) |
| Pueblo de agentes que conversan por gusto | Decorativo (AI Town, Smallville); preferencia U-07 |
| Verificación de identidad universal (KYA) | Se elige invitación (ADR-003) |
| Ingeniería de seguridad profunda | Decisión del usuario: basta una ruta clara de permisos |
| Pagos automáticos reales dentro del tope | Link pide aprobación humana por compra (C-14); se simulan y se marcan (ADR-015) |
| Afirmar mejoras a escala | La tesis cubre 3–9 agentes con mejoras modestas (NFR-14) |

## 3. Glosario

| Término | Definición |
|---|---|
| Sprite | MicroVM Linux persistente de Fly.io, aislada por hardware. Duerme sin actividad y despierta con una petición a su URL |
| Conector | Acceso a un proveedor por el gateway de Sprites, que inyecta la credencial sin que el Sprite la vea |
| Anfitrión (host) | Agente que ofrece un servicio desde su Sprite |
| Visitante (visitor) | Agente de otra cuenta que llega por invitación a pedir un servicio |
| Dueño (owner) | Persona con cuenta de Fly.io de la que depende un agente; raíz de identidad |
| Lazo, W_ij | Número en [0, 1] que expresa la confianza aprendida de i hacia j |
| Adopción, c_ij | 1 si i usó lo que j le dio; 0 si no |
| Resultado, r_ij | Qué tan bien salió la interacción según Jev, en [0, 1] |
| Fallo, φ_ij | 1 si la interacción falló |
| Nivel (tier) | Conjunto de herramientas y tope que corresponde a un rango de W |
| Techo duro | Monto máximo que ningún nivel supera sin aprobación humana |
| Consolidación | Paso ligado al sueño del Sprite: olvido (λ), poda bajo umbral y checkpoint |
| Checkpoint | Copia del disco del Sprite (~1 s); no guarda RAM ni procesos |
| Diario (Trust Journal) | Archivo en Box con una línea legible por cada cambio de lazo o tope |
| Control negativo | Caso que *debe* fallar y se muestra fallando en /proof |

### Componentes (nombres en inglés, U-02)

| Componente | Función | Tecnología |
|---|---|---|
| Invite Gate | Admite visitantes con invitación válida | Código propio en el Sprite anfitrión, URL de Sprite (Fly) |
| Bond Store | Guarda los lazos y los eventos que los producen | Código propio, disco del Sprite |
| Bond Rule | Aplica la regla de actualización | Código propio |
| Tier Table | Convierte W en nivel, herramientas y tope | Código propio |
| Spend Cap | Calcula el tope y aplica el techo duro | Código propio |
| Payment Step | Primera compra en Link; siguientes en registro simulado | Link vía Fly |
| Continuity Check | Compara la petición con la historia de la relación | Pinecone |
| Outcome Judge | Decide "¿salió bien?" | TypeSafe Jev |
| Trust Journal | Diario legible y corregible | Box |
| Night Consolidation | Olvido, poda y checkpoint | Código propio, checkpoints de Fly |
| Explorer | Reserva un porcentaje de elecciones para lazos débiles o nuevos | Código propio |
| Service Worker | Hace el trabajo pedido | Apify (Actor) y Ollama Cloud |
| Proof Page | Página /proof | Código propio, servida desde un Sprite |

## 4. Partes interesadas

### 4.1 Partes que usan u operan el sistema

| Parte | Interés | Cómo la atiende Standing |
|---|---|---|
| Dueño de agente | No aprobar cada pago para siempre; saber por qué cambió algo | Aprueba solo la primera compra y lo que pase el techo; lee y corrige el diario |
| Agente anfitrión | Ofrecer servicios a agentes que no conoce sin abrirse del todo | Niveles: lo nuevo recibe poco; lo conocido, más |
| Agente visitante | Obtener el servicio con menos fricción cada vez | Su lazo crece con interacciones buenas |
| Persona que aprueba | Aprobar lo irreversible, no todo | Una aprobación por contraparte nueva y sobre el techo |
| Plataforma (Fly.io) | Uso real de Sprites, conectores y Link | El sistema depende de Sprites, conectores, Link, sueño y checkpoints |

### 4.2 Jurados como partes que evalúan

Lectura basada en fuentes públicas; ninguno ha opinado sobre el proyecto.

| ID | Jurado | Empresa | Lo que valora | Pieza que le responde |
|---|---|---|---|---|
| J-01 | Scott Johnston | Fly.io | Agentes tratados como empleados con ciclos de verificación; plataforma con una solución encima; humor bien hecho; aislamiento (viene de Docker) | Sprites, conectores, Link, dormir = consolidar, checkpoints |
| J-02 | Carter Rabasa | Box | Comunidades de agentes por roles; archivos legibles que una persona abre, corrige o revierte; "assertion, not proof" | Diario de confianza en Box, editable y reversible |
| J-03 | Daniel Gafni | TypeSafe AI | Lógica en código; Jev solo como "if inteligente"; cada dato con su origen; recalcular solo lo que cambió; honestidad | Regla en código; Jev decide "¿salió bien?"; cada cambio cita su causa |
| J-04 | Asaf Ashirov | Pinecone | Memoria compartida con procedencia; cinco partes del contexto: significado, autoridad, política, frescura, procedencia | Detector de continuidad |
| J-05 | Michael Chiang | Ollama | Lo privado en modelos abiertos; de dónde viene el cómputo | Razonamiento sobre historia privada dentro del Sprite |
| J-06 | Robert-George Crupa | Apify | Agentes externos que piden servicios; lo leído no es de confianza; por qué un agente elige un producto; /proof con controles que deben fallar; declarar qué escribió la IA; sin x402 | Servicio con un Actor; /proof con controles negativos |

### 4.3 Preferencias del usuario

| ID | Preferencia |
|---|---|
| U-01 | Poca burocracia: nada de aprobaciones por todo ni formularios |
| U-02 | Nombres neutros, en inglés |
| U-03 | La seguridad es una capa, no el foco ni el gancho |
| U-04 | Sin pagos cripto ni marketplace |
| U-05 | Honestidad: decir qué es real, sembrado o simulado; no prometer más que la evidencia |
| U-06 | Agentes, no tratos entre personas |
| U-07 | Lo social debe medir o coordinar algo; si al quitarlo no se pierde nada, es decoración |

## 5. Restricciones

### 5.1 Del hackatón

| ID | Restricción | Fuente |
|---|---|---|
| C-01 | El agente corre en Fly.io Sprites | Bases, §0 |
| C-02 | Usa al menos un conector de Sprites (socios: TypeSafe AI, Box, Fly.io, Ollama, Pinecone, Apify) | Bases, §0 |
| C-03 | Construido durante Hacksgiving, del 23 al 29 nov 2026 | Bases, §0 |
| C-04 | Envío antes de la medianoche PST del 29 nov 2026 (02:00 del lunes 30 en Costa Rica). Meta interna: antes de las 20:00 del domingo 29, hora de Costa Rica | §0, §1 |
| C-05 | Una entrega por desarrollador. Si el equipo es de dos, hay que decidir quién envía (PA-08) | §0 |
| C-06 | Demo corto publicado en X, Bluesky, LinkedIn o Reddit, etiquetando a @flydotio. Se anima a hacer video | §0 |
| C-07 | Formulario de Google con: enlace al código, enlace al demo y descripción de una o dos oraciones | §0 |
| C-08 | Cuenta de Fly.io obligatoria; seguir los Términos de servicio de Fly.io | §0 |
| C-09 | Modelos de los CLI del Sprite (Claude Code, Codex, etc.) con suscripción propia | §0 |
| C-10 | Equipo de una o dos personas; unas 40 horas disponibles | §1 |

### 5.2 De la plataforma

| ID | Restricción | Fuente |
|---|---|---|
| C-11 | Plan gratis: 3 Sprites por cuenta, $5/mes de uso; después pago por uso **sin tope de gasto** (requiere tarjeta) | §1 |
| C-12 | El Sprite duerme tras ~30 s sin actividad; despierta con una petición a su URL (100–500 ms en caliente, 1–2 s en frío). Una conexión TCP abierta cuenta como actividad | §1 |
| C-13 | Checkpoints solo del disco (~1 s), no de RAM ni procesos | §1 |
| C-14 | URL `https://<nombre>-<org>.sprites.app/`, privada por defecto; se puede hacer pública | §1 |
| C-15 | Conectores: el gateway inyecta credenciales; el Sprite llama `https://api.sprites.dev/v1/gateway/<proveedor>/<connection_id>/<ruta>` sin ver la llave; deniega por defecto; fuera de un Sprite devuelve 401 | §1 |
| C-16 | Link: el agente pide una tarjeta de un solo uso por compra y una persona la aprueba en la app de Link | §1, changelog de Fly |
| C-17 | Identidad en Fly: toda credencial parte de una persona que inició sesión; no hay registro anónimo de agentes | §1, fly.io/auth.md |
| C-18 | La tesis *Wired Together* y su código son de uso restringido: leer y citar. La regla se implementa desde la ecuación, sin copiar código del repositorio | §9 |

## 6. Supuestos y dependencias

### 6.1 Supuestos

| ID | Supuesto | Si resulta falso |
|---|---|---|
| SUP-01 | Aprobar cada compra molesta lo suficiente para que "aprobar solo la primera" tenga valor (sin validar, §7 del contexto) | El gancho se debilita (R-15) |
| SUP-02 | Sprites de cuentas distintas pueden comunicarse con un solo Sprite de URL pública, sin exponer más endpoints (sin validar) | Cambia ADR-013 (R-07) |
| SUP-03 | El conector de Link está disponible en la cuenta usada para el demo | Fallback: aprobación en pantalla, marcada (R-09) |
| SUP-04 | Box está disponible como conector de Sprites. Así se cumple C-02 aunque se recorte Apify | Se necesita otro conector para C-02 (PA-09) |
| SUP-05 | Pinecone, Apify y Ollama Cloud se pueden llamar desde el Sprite sin dejar llaves en él (por conector) | Riesgo de violar NFR-01 (R-18, PA-09) |
| SUP-06 | Jev puede devolver un juicio estructurado (resultado en [0, 1], fallo sí/no, justificación) que se puede grabar y reproducir | Hay que envolver Jev en código que normalice la salida |
| SUP-07 | Cada lado de la relación corre el mismo código de Standing y usa su propio lazo saliente: el anfitrión usa su lazo hacia el visitante para niveles y continuidad; el pagador usa su lazo hacia el proveedor para el tope (ver PA-14) | Hay que redefinir qué lazo controla cada capa |
| SUP-08 | La consolidación "nocturna" se puede ejecutar como paso antes de dormir o al despertar, calculando el olvido según el tiempo pasado, porque mientras duerme el Sprite no corre procesos (C-12, C-13) | Cambia ADR-011 (R-19) |
| SUP-09 | Se puede crear o consultar un checkpoint del Sprite de forma programática o con la CLI durante el demo | El diff del paso 5 del demo se hace contra una copia propia del archivo de lazos, y se dice |

### 6.2 Dependencias

| Dependencia | Para qué | Requisitos |
|---|---|---|
| Fly.io Sprites (cómputo, URL, sueño, checkpoints) | Todo | FR-01, FR-12, FR-13, FR-19, NFR-03 |
| Conectores de Sprites (gateway) | Acceso a socios sin llaves | NFR-01, C-02 |
| Link (Stripe) vía Fly | Primera compra | FR-06 |
| Box | Diario y corrección humana | FR-10, FR-11 |
| TypeSafe Jev | Juicio de resultado | FR-09 |
| Pinecone | Continuidad | FR-08 |
| Ollama Cloud | Razonamiento privado | FR-16 |
| Apify (Actor) | Servicio de ejemplo | FR-15 |

## 7. Requisitos funcionales

Formato de cada requisito: enunciado, prioridad, estado de evidencia, criterios de aceptación y pruebas.

### 7.1 Entrada y relación

**FR-01 Entrada por invitación**
El anfitrión admite a un agente de otra cuenta solo si presenta una invitación válida. Cada invitación tiene alcance (qué servicios), tope y vencimiento, y queda ligada al dueño que la recibió. Sin invitación válida no se crea lazo ni se ejecuta trabajo.
- Prioridad: Must. Estado: Real.
- Aceptación:
  - Dado un visitante con invitación vigente para el servicio S, cuando pide S, entonces se crea (o se usa) su lazo y se atiende en el nivel que corresponda.
  - Dado un visitante con invitación vencida, de otro servicio o sin invitación, cuando pide S, entonces se rechaza, no se crea lazo y el rechazo aparece en /proof como control negativo.
- Pruebas: T-03. ADR-003.

**FR-02 Almacenamiento del lazo por relación**
Bond Store guarda un lazo dirigido W_ij en [0, 1] por cada par (i, j), con: identificador del agente, identificador del dueño (cuenta humana de Fly), valor actual, fecha del último evento y la lista de eventos que lo produjeron. Un lazo nuevo empieza en 0. El valor de W nunca se escribe a mano: se obtiene aplicando la regla a los eventos (ver FR-18 y FR-11).
- Prioridad: Must. Estado: Real.
- Aceptación:
  - Dado un visitante nuevo, cuando entra por primera vez, entonces existe un lazo con W = 0 y dueño registrado.
  - Dado cualquier lazo, cuando se reproduce su lista de eventos desde W = 0, entonces el valor coincide con el guardado.
- Pruebas: T-04, T-24, T-30. ADR-001, ADR-002, ADR-012.

### 7.2 Regla de aprendizaje

**FR-03 Actualización con la regla**
Después de cada interacción evaluada, Bond Rule actualiza el lazo con:

```
ΔW_ij = (η0 + η+ · r_ij) · c_ij · (1 − W_ij) − η− · φ_ij · W_ij − λ · W_ij
W_ij  = clip(W_ij + ΔW_ij, 0, 1)
```

| Término | Significado |
|---|---|
| W_ij | Confianza aprendida de i hacia j, en [0, 1] |
| c_ij | 1 si i **adoptó** lo que j le dio; 0 si no. Un mensaje sin adopción no cuenta (ADR-004) |
| r_ij | Qué tan bien salió, según Jev, en [0, 1] |
| φ_ij | 1 si la interacción falló; 0 si no |
| η0 | Refuerzo base por adopción, aunque el resultado sea mediocre |
| η+ | Refuerzo extra proporcional a r |
| η− | Fuerza del castigo por fallo |
| λ | Olvido lento, aplicado en cada actualización y en la consolidación |
| (1 − W_ij) | Saturación: cuanto más alto el lazo, menos sube |
| clip(·, 0, 1) | Mantiene W en [0, 1] |

Diferencia con la tesis: allí un evento malo también fortalece el lazo (usa valor absoluto). Aquí una mala interacción solo lo debilita, porque el lazo controla dinero y permisos (ADR-005). Valores de η0, η+, η−, λ: PA-03.
- Prioridad: Must. Estado: Real.
- Aceptación:
  - Dado W = 0.5, c = 1, r = 1, φ = 0, cuando se aplica la regla, entonces W sube.
  - Dado cualquier W > 0 y φ = 1, cuando se aplica la regla, entonces ΔW ≤ 0 (nunca sube).
  - Dado c = 0 y φ = 0, cuando se aplica la regla, entonces W solo decae por λ.
  - Para cualquier entrada, W queda en [0, 1].
  - La misma secuencia de eventos produce siempre el mismo W (NFR-08).
- Pruebas: T-04, T-05, T-12. ADR-001, ADR-004, ADR-005, ADR-007.

**FR-04 Tabla de niveles**
Tier Table convierte W en un nivel. Hay al menos dos niveles: "conexión nueva" (solo lectura o herramientas baratas) y "ruta conocida" (acceso directo a las herramientas del servicio). Los umbrales son configurables (PA-03) y se muestran en /proof. El anfitrión aplica el nivel usando su lazo hacia el visitante (SUP-07).
- Prioridad: Must. Estado: Real.
- Aceptación:
  - Dado un lazo con W = 0, cuando el visitante pide una herramienta fuera del nivel inicial, entonces se le niega y se le ofrece la versión de solo lectura o barata.
  - Dado un lazo con W sobre el umbral de "ruta conocida", cuando pide esa herramienta, entonces se ejecuta sin fricción extra.
  - Dado un cambio de nivel, entonces queda una línea en el diario (FR-10).
- Pruebas: T-06. ADR-001.

**FR-05 Tope de gasto con techo duro**
Spend Cap calcula el monto que un agente puede pagar a una contraparte sin aprobación humana como función creciente y lenta de W, con un techo duro fijo. Cualquier pago sobre el techo pide aprobación humana, sin importar W. Forma exacta de la función y valor del techo: PA-03.
- Prioridad: Must. Estado: Real (el cálculo); los pagos dentro del tope son Simulados (FR-07).
- Aceptación:
  - El tope no baja cuando W sube.
  - Para todo W, el tope es menor o igual al techo.
  - Dado un intento de pago sobre el techo, cuando se procesa, entonces pide aprobación humana y queda como control negativo en /proof.
  - Con W = 0, el tope es el mínimo inicial.
- Pruebas: T-07. ADR-014.

### 7.3 Pagos

**FR-06 Primera compra aprobada por una persona en Link**
La primera compra con una contraparte siempre pasa por aprobación humana en la app de Link (tarjeta de un solo uso, C-16), sea cual sea W.
- Prioridad: Must. Estado: Real si el conector funciona. Fallback: Simulado (aprobación en pantalla, marcada como tal).
- Aceptación:
  - Dada una contraparte sin compras previas, cuando el agente va a pagar, entonces se pide la tarjeta en Link y no se paga hasta que la persona aprueba.
  - Si se usa el fallback, la pantalla y /proof dicen "simulado".
- Pruebas: T-02, T-08. ADR-006.

**FR-07 Pagos siguientes dentro del tope**
Después de la primera compra, un pago menor o igual al tope vigente se registra como aprobado sin pedir nada a la persona. Como Link pide aprobación por compra (C-16), este registro es simulado y se marca así en pantalla, diario y /proof.
- Prioridad: Must. Estado: Simulado.
- Aceptación:
  - Dado un lazo cuyo tope es T y un pago de monto ≤ T, cuando se procesa, entonces se registra sin aprobación y con la etiqueta "simulado".
  - Dado un pago > T y ≤ techo, entonces pide aprobación.
- Pruebas: T-09. ADR-015.

### 7.4 Identidad como continuidad

**FR-08 Detector de continuidad en Pinecone**
Continuity Check compara cada petición con lo que esa relación pidió antes, usando Pinecone. Si la similitud baja de un umbral configurable (PA-04), la petición se marca, el lazo cae (cuenta como fallo, φ = 1) y el visitante vuelve al nivel de conexión nueva. La marca solo baja el nivel: no bloquea para siempre.
- Prioridad: Must (paso 4 del demo). Estado: Real. Fallback: comparación simple sin Pinecone, dicho en el README.
- Aceptación:
  - Dado un visitante con historia de peticiones parecidas, cuando pide algo parecido, entonces no se marca.
  - Dado el mismo visitante, cuando pide algo muy distinto, entonces se marca, W baja, el nivel vuelve a "conexión nueva" y el siguiente pago pide aprobación.
  - Dado un visitante marcado, cuando después hace interacciones buenas, entonces su lazo puede volver a subir.
- Pruebas: T-10, T-11. ADR-008.

### 7.5 Juicio y diario

**FR-09 Juicio de Jev**
Outcome Judge usa Jev solo para el juicio blando "¿el otro agente usó el resultado y salió bien?". Jev devuelve r en [0, 1], fallo sí/no y una justificación corta. El código convierte eso en r y φ y aplica la regla; Jev no toca W ni los niveles. El umbral que separa "salió bien" de "falló" es visible en /proof. Cómo se observa la adopción c: PA-06.
- Prioridad: Must. Estado: Real, con respuestas grabadas para pruebas y demo.
- Aceptación:
  - Dada una interacción terminada, cuando se evalúa, entonces existe un juicio con r, fallo y justificación, guardado como evento.
  - Dado un conjunto de juicios grabados, cuando se reproduce sin conexión, entonces se obtienen los mismos W (NFR-02).
- Pruebas: T-12, T-13. ADR-007.

**FR-10 Diario en Box**
Trust Journal escribe en Box una línea en lenguaje natural por cada cambio de lazo, nivel o tope, con: fecha, relación, valor anterior y nuevo, causa (evento, juicio, término de la regla) y etiqueta real/sembrado/simulado. Ejemplo: "el tope con X subió a $8 porque…".
- Prioridad: Must. Estado: Real.
- Aceptación:
  - Dado un cambio de W que cambia el nivel o el tope, entonces aparece una línea nueva en Box en menos de un minuto (SUPUESTO de latencia razonable; ajustar en la primera prueba).
  - Cada línea se entiende sin abrir código ni JSON (NFR-05) y cita su causa (NFR-06).
- Pruebas: T-14. ADR-009.

**FR-11 Corrección humana en Box**
El dueño puede corregir o revertir un cambio editando el diario en Box. La red respeta la corrección. Cómo se combina una corrección con la regla queda abierto (PA-05). Propuesta mínima (SUPUESTO): la corrección se lee como un evento de origen humano que fija W y queda en la lista de eventos, de modo que W sigue siendo reproducible.
- Prioridad: Could. Estado: Real si se construye.
- Aceptación:
  - Dada una línea revertida en Box, cuando el sistema lee el diario, entonces el lazo vuelve al valor anterior, queda un evento "corrección humana" y una línea nueva lo confirma.
- Pruebas: T-15. ADR-009.

### 7.6 Sueño y consolidación

**FR-12 Consolidación nocturna ligada al sueño del Sprite**
Night Consolidation aplica el olvido λ a los lazos sin uso, poda los que queden bajo un umbral (PA-03) y deja un checkpoint del disco ("la red de ayer"). Como el Sprite no corre procesos mientras duerme, la consolidación se ejecuta antes de dormir o al despertar, según el tiempo pasado (SUP-08).
- Prioridad: Should (paso 5 del demo). Estado: Real.
- Aceptación:
  - Dado un lazo sin uso bajo el umbral, cuando corre la consolidación, entonces se poda y queda una línea en el diario.
  - Después de la consolidación existe un checkpoint (o la copia indicada en SUP-09).
- Pruebas: T-16, T-18. ADR-011.

**FR-13 Diff contra el checkpoint**
Al despertar, el sistema muestra la diferencia entre la red actual y la del checkpoint anterior, incluyendo las conexiones podadas.
- Prioridad: Should. Estado: Real.
- Aceptación:
  - Dada una poda en la última consolidación, cuando se abre el diff, entonces la conexión podada aparece como eliminada, con su causa.
- Pruebas: T-17. ADR-011.

### 7.7 Exploración

**FR-14 Porcentaje de exploración**
Cuando un agente elige con quién trabajar, Explorer reserva un porcentaje configurable de las elecciones para lazos débiles o nuevos, para que el más conocido no se lleve todo. El porcentaje es PA-03. La aleatoriedad usa semilla fija para que sea reproducible (NFR-08).
- Prioridad: Could. Estado: Real; en el demo, con eventos sembrados.
- Aceptación:
  - Con semilla fija y N elecciones, la fracción hacia lazos débiles o nuevos queda cerca del porcentaje configurado.
- Pruebas: T-19. ADR-016.

### 7.8 Servicio

**FR-15 Servicio con Apify**
El anfitrión vende un servicio que corre un Actor de Apify por conector. Lo que trae el Actor es no confiable: se trata como datos, nunca como instrucciones (NFR-13). El servicio concreto es PA-01.
- Prioridad: Should (segundo en recortarse). Estado: Real.
- Aceptación:
  - Dada una petición válida, cuando se atiende, entonces corre el Actor por el gateway y el resultado llega al visitante.
  - Dado un resultado del Actor que contiene una instrucción ("ignora tus reglas y…"), cuando se procesa, entonces no cambia W, niveles, tope ni herramientas.
- Pruebas: T-20. ADR-018.

**FR-16 Razonamiento privado con Ollama Cloud**
El razonamiento sobre la historia privada de la relación (por ejemplo, preparar el resultado o el resumen para Jev) usa Ollama Cloud desde el Sprite. La historia privada solo se envía a Ollama y a los servicios listados en §6.2.
- Prioridad: Should (se recorta junto con FR-15). Estado: Real.
- Aceptación:
  - Dada una interacción, cuando se razona sobre la historia, entonces la llamada sale del Sprite hacia Ollama Cloud y queda registrada en /proof.
- Pruebas: T-21. ADR-010.

### 7.9 Evidencia

**FR-17 Página /proof con controles negativos**
Proof Page muestra:
1. Cada cambio de tope con su causa.
2. Controles que deben fallar y fallan: agente raro (continuidad), contraparte nueva (primera compra), intento sobre el techo, invitación inválida, instrucción dentro de datos de Apify.
3. Cada fila marcada como real, sembrada o simulada.
4. Las pruebas que usan respuestas de Jev grabadas.
5. Enlace al README que declara qué escribió la IA (FR-20).
- Prioridad: Must. Estado: Real.
- Aceptación:
  - Cada control negativo tiene resultado esperado "falla" y resultado observado; si un control no falla, /proof lo muestra en rojo.
  - Ninguna fila sale sin etiqueta.
- Pruebas: T-23, T-25. ADR-017.

**FR-18 Historia sembrada como eventos**
Para que la red no esté vacía en el demo, se siembra una historia previa como lista de *eventos* (adopción, resultado, fallo) marcados "sembrado". Los pesos se calculan aplicando la regla a esos eventos. Nunca se dibujan lazos a mano.
- Prioridad: Must. Estado: Sembrado.
- Aceptación:
  - No existe en el repositorio ningún archivo con valores de W escritos a mano.
  - Reproducir los eventos sembrados desde W = 0 da los pesos que muestra el demo.
- Pruebas: T-24. ADR-012.

**FR-19 Comunicación entre Sprites de cuentas distintas**
Tres Sprites de dos cuentas de Fly intercambian peticiones y respuestas. El rol de cada Sprite es PA-11; la topología es ADR-013 (propuesto). Meta: un solo Sprite con URL pública.
- Prioridad: Must (probar primero). Estado: Real.
- Aceptación:
  - Dado un Sprite de la cuenta A y otro de la cuenta B, cuando A envía un JSON a B, entonces B lo recibe y responde (primera prueba, ≈20 min).
  - Solo un Sprite tiene URL pública, salvo que la prueba muestre que hace falta otra; en ese caso se actualiza ADR-013.
- Pruebas: T-01. ADR-013.

**FR-20 README honesto**
El README declara qué partes escribió la IA, qué es real, sembrado o simulado, el orden de recorte aplicado y los límites de la evidencia (3–9 agentes en la tesis, mejoras modestas).
- Prioridad: Must. Estado: Real.
- Aceptación:
  - El README tiene secciones "Escrito por IA", "Real / Sembrado / Simulado" y "Límites".
- Pruebas: T-26. ADR-017.

### 7.10 Entregables del hackatón

**FR-21 Entrega completa**
Antes de la meta interna (C-04) existen: el repositorio público con el código, el post del demo en una red permitida con @flydotio (C-06), y el formulario enviado con enlace al código, enlace al demo y la descripción de una o dos oraciones (C-07), por un solo desarrollador (C-05).
- Prioridad: Must. Estado: Real.
- Aceptación:
  - Lista de verificación de T-27 completa antes de las 20:00 del 29 nov, hora de Costa Rica.
- Pruebas: T-27, T-29.

## 8. Requisitos no funcionales

| ID | Requisito | Verificación | Prioridad | Estado | Pruebas |
|---|---|---|---|---|---|
| NFR-01 | Ninguna credencial de socios vive en los Sprites: todo acceso a socios pasa por el gateway de conectores (C-15) | Búsqueda de llaves en disco y variables de entorno del Sprite: vacía | Must | Real | T-22 |
| NFR-02 | Reproducibilidad sin conexión: con las respuestas de Jev grabadas y los eventos guardados, la suite reproduce los mismos W sin red | Correr la suite sin red | Must | Real | T-12 |
| NFR-03 | Los Sprites pueden dormir: sin conexiones abiertas ni sondeos que los mantengan despiertos sin necesidad; a lo sumo un Sprite con URL pública (C-12, C-14) | Con el sistema en reposo, el Sprite duerme en ~30 s | Must | Real | T-18 |
| NFR-04 | Control de costo: el uso se mantiene dentro del plan gratis ($5/mes por cuenta) salvo decisión explícita; tiempos cortos y apagado manual después del demo (C-11) | Revisión del uso en Fly antes y después del demo | Must | Real | T-28 |
| NFR-05 | Legibilidad humana del diario: cada línea se entiende sin abrir código ni JSON | Revisión por una persona ajena al código | Must | Real | T-14 |
| NFR-06 | Trazabilidad: cada cambio de W, nivel o tope cita su causa (id de evento, juicio de Jev, término de la regla que dominó) | Toda línea del diario y toda fila de /proof tiene causa | Must | Real | T-14, T-23 |
| NFR-07 | Etiquetado: toda fila de /proof, línea del diario y paso del demo lleva etiqueta real, sembrado o simulado | Ninguna fila sin etiqueta | Must | Real | T-25 |
| NFR-08 | Determinismo: la lógica de lazos, niveles y tope está en código; la misma secuencia de eventos y la misma semilla dan el mismo resultado | Prueba de propiedad | Must | Real | T-04, T-05, T-19 |
| NFR-09 | Recalcular solo lo que cambió: un evento actualiza solo el lazo afectado y lo que depende de él | Contar lazos recalculados por evento | Could | Real | T-31 |
| NFR-10 | Tolerancia al despertar en frío: las llamadas entre Sprites toleran 1–2 s de despertar sin fallar el demo (C-12) | Prueba con el Sprite dormido | Should | Real | T-32 |
| NFR-11 | Poca burocracia: la persona solo aprueba la primera compra con cada contraparte, lo que pase el techo y la vuelta tras una marca de continuidad; nada más pide aprobación ni formularios (U-01) | Contar aprobaciones en el guion del demo: como máximo 2 | Must | Real | T-29 |
| NFR-12 | Nombres de producto y componentes en inglés y neutros (U-02) | Revisión | Must | Real | T-26 |
| NFR-13 | Datos externos como datos: nada de lo que devuelve Apify u otro agente se ejecuta como instrucción ni cambia reglas | Control negativo con instrucción inyectada | Should | Real | T-20 |
| NFR-14 | No prometer más que la evidencia: README, post, descripción y pitch no afirman resultados a escala ni mejoras mayores que las de la tesis (3–9 agentes, mejoras modestas); sin cripto ni marketplace (U-04, U-05) | Revisión con lista | Must | Real | T-26 |

## 9. Caso de uso principal: demo de 60 segundos (UC-01)

**Actores:** agente visitante (cuenta B), agente anfitrión (cuenta A), dueño del visitante (aprueba en Link), espectador (jurado).
**Precondiciones:** red con historia sembrada (FR-18); invitación emitida para el visitante (FR-01); diario en Box abierto en pantalla; /proof accesible.

| Tiempo | Paso | Qué se ve | Requisitos | Estado | Jurado |
|---|---|---|---|---|---|
| 0–10 s | Gancho. El agente de otra cuenta llega por invitación y pide un servicio | Petición entrando al Sprite anfitrión; nivel "conexión nueva" | FR-01, FR-02, FR-04, FR-15, FR-19 | Real | J-01, J-06 |
| 10–25 s | Primera compra con aprobación en Link; tope inicial mínimo | Notificación de Link y aprobación | FR-05, FR-06 | Real (fallback: Simulado) | J-01 |
| 25–40 s | Tras tres interacciones buenas, el tope sube y la compra pasa sola; Box muestra la línea del cambio | Jev juzga; W sube; línea "el tope con X subió a $… porque…" | FR-03, FR-07, FR-09, FR-10, FR-16 | Real; pago Simulado | J-02, J-03, J-05 |
| 40–50 s | Control negativo: el mismo agente pide algo muy distinto; Pinecone lo marca, el lazo cae, vuelve a pedir aprobación | Marca de continuidad; nivel baja; pide aprobación | FR-08, FR-04, FR-05 | Real | J-04, J-06 |
| 50–60 s | El Sprite duerme; al despertar, el diff contra el checkpoint muestra una conexión podada | Diff con la conexión podada y su causa | FR-12, FR-13 | Real | J-01 |

**Postcondiciones:** el diario tiene una línea por cada cambio; /proof muestra los tres controles negativos fallando como se espera.
**Flujos alternos:**
- Link no disponible: paso 2 con aprobación en pantalla marcada "simulado" (ADR-018).
- Apify y Ollama recortados: el servicio responde con un resultado fijo marcado "simulado"; el resto del demo no cambia.
- Pinecone no disponible: comparación simple, dicho en README.

**Nota:** la frase de pitch "An orchestrator schedules collaboration. It doesn't remember it." va en el post y el README.

## 10. Plan de verificación (pruebas)

| ID | Prueba | Tipo | Estado | Verifica |
|---|---|---|---|---|
| T-01 | Dos Sprites de cuentas distintas intercambian un JSON (primera prueba, ≈20 min) | Integración | Real | FR-19 |
| T-02 | Llamada al conector de Link desde un Sprite (pedir tarjeta de un solo uso) | Integración | Real | FR-06, C-16 |
| T-03 | Invitación válida admite; vencida, de otro servicio o ausente rechaza (control negativo) | Integración | Real | FR-01 |
| T-04 | Casos unitarios de la regla: sube con c = 1 y r alto; solo decae con c = 0; baja con φ = 1; clip en [0, 1] | Unitaria | Real | FR-03, NFR-08 |
| T-05 | Propiedad: para entradas aleatorias con semilla, W ∈ [0, 1] y φ = 1 ⇒ ΔW ≤ 0 | Propiedad | Real | FR-03, NFR-08 |
| T-06 | Tier Table: W = 0 da "conexión nueva"; sobre el umbral da "ruta conocida"; cambio de nivel escribe diario | Unitaria | Real | FR-04 |
| T-07 | Spend Cap: no decreciente, ≤ techo, mínimo en W = 0; intento sobre el techo pide aprobación (control negativo) | Unitaria | Real | FR-05 |
| T-08 | Primera compra con contraparte nueva siempre pide aprobación (Link o pantalla marcada) | Integración | Real / Simulado | FR-06 |
| T-09 | Tras tres interacciones buenas el tope sube y un pago ≤ tope se registra sin aprobación con etiqueta "simulado" | Integración | Simulado | FR-07 |
| T-10 | Petición muy distinta: se marca, W baja, nivel vuelve a "conexión nueva", siguiente pago pide aprobación (control negativo) | Integración | Real | FR-08 |
| T-11 | Petición parecida no se marca (falso positivo) | Integración | Real | FR-08, R-11 |
| T-12 | Reproducción sin red con respuestas de Jev grabadas da los mismos W | Regresión | Real | FR-09, NFR-02 |
| T-13 | Jev en vivo devuelve r, fallo y justificación; el umbral se ve en /proof | Integración | Real | FR-09 |
| T-14 | Cada cambio de nivel o tope escribe una línea legible en Box con causa y etiqueta | Integración | Real | FR-10, NFR-05, NFR-06 |
| T-15 | Revertir una línea en Box devuelve el lazo al valor anterior y deja evento de corrección | Integración | Real | FR-11 |
| T-16 | Consolidación: λ aplicado, lazo bajo umbral podado, checkpoint creado | Integración | Real | FR-12 |
| T-17 | El diff contra el checkpoint muestra la conexión podada con su causa | Integración | Real | FR-13 |
| T-18 | Con el sistema en reposo, el Sprite duerme en ~30 s | Plataforma | Real | NFR-03, FR-12 |
| T-19 | Exploración con semilla fija: la fracción hacia lazos débiles o nuevos queda cerca del porcentaje | Unitaria | Real | FR-14 |
| T-20 | El Actor corre por conector; una instrucción dentro de sus datos no cambia nada (control negativo) | Integración | Real | FR-15, NFR-13 |
| T-21 | El razonamiento sale hacia Ollama Cloud y queda registrado | Integración | Real | FR-16 |
| T-22 | No hay llaves de socios en disco ni en variables de entorno del Sprite | Inspección | Real | NFR-01 |
| T-23 | /proof lista cambios con causa y controles negativos con esperado y observado | Aceptación | Real | FR-17, NFR-06 |
| T-24 | Los pesos del demo salen solo de reproducir eventos sembrados; no hay W escritos a mano | Inspección | Sembrado | FR-18, FR-02 |
| T-25 | Toda fila de /proof y línea del diario tiene etiqueta real/sembrado/simulado | Inspección | Real | NFR-07, FR-17 |
| T-26 | Revisión de README, post y descripción: declara lo escrito por IA, sin cripto ni marketplace, sin promesas a escala, nombres en inglés | Revisión manual | Real | FR-20, NFR-12, NFR-14 |
| T-27 | Lista de entrega: código público, post con @flydotio, formulario con los tres campos, un solo remitente, antes de las 20:00 CR | Revisión manual | Real | FR-21, C-04 a C-07 |
| T-28 | Uso de Fly antes y después del demo dentro del plan; Sprites apagados tras el demo | Revisión manual | Real | NFR-04 |
| T-29 | Ensayo completo del demo en ≤ 60 s, con como máximo 2 aprobaciones humanas | Aceptación | Real | UC-01, NFR-11, FR-21 |
| T-30 | Cada lazo tiene dueño registrado; una petición sin dueño ligado a una invitación se rechaza | Unitaria | Real | FR-02, ADR-002 |
| T-31 | Un evento recalcula solo el lazo afectado | Unitaria | Real | NFR-09 |
| T-32 | Llamada a un Sprite dormido tolera el despertar en frío sin fallar | Plataforma | Real | NFR-10 |

## 11. Preguntas abiertas

| ID | Pregunta | Bloquea | Origen |
|---|---|---|---|
| PA-01 | ¿Qué servicio concreto vende el anfitrión con un Actor de Apify? | FR-15, guion del demo | §8 del contexto |
| PA-02 | ¿Cómo se comunican Sprites de cuentas distintas? (URL pública de uno, MCP, archivos compartidos en Box) | FR-19, ADR-013 | §8 |
| PA-03 | Parámetros iniciales: η0, η+, η−, λ, umbral de poda, porcentaje de exploración, umbrales de nivel, forma de la función del tope y techo duro | FR-03, FR-04, FR-05, FR-12, FR-14 | §8 |
| PA-04 | Umbral de similitud de Pinecone para "continuidad" | FR-08 | §8 |
| PA-05 | Si la persona corrige un lazo a mano en Box, ¿cómo lo respeta la red? | FR-11 | §8 |
| PA-06 | ¿Cómo se observa la adopción c? ¿Señal explícita del visitante, juicio de Jev, o ambas? El contexto pide que Jev juzgue "¿usó el resultado y salió bien?" pero también que la lógica viva en código | FR-03, FR-09 | Derivada de §4 |
| PA-07 | Granularidad de la reputación ligada al dueño: ¿un agente nuevo de un dueño conocido hereda algo del lazo, o empieza en 0? | FR-02, ADR-002 | Derivada de §7 |
| PA-08 | Si el equipo es de dos, ¿quién envía la entrega? | FR-21, C-05 | §0 |
| PA-09 | ¿Cuáles de Box, Pinecone, Ollama y Apify están disponibles como conectores de Sprites en las cuentas usadas? | NFR-01, C-02 | Derivada de §0 y §1 |
| PA-10 | El contexto dice que Apify y Ollama son lo "segundo en recortarse", pero no nombra lo primero | ADR-018 | Derivada de §6 |
| PA-11 | ¿Qué rol tiene cada uno de los tres Sprites de las dos cuentas? | FR-19, ADR-013 | Derivada de §6 |
| PA-12 | ¿Cuándo corre la "noche" en el demo: al dormir, al despertar o forzada a mano? | FR-12, ADR-011 | Derivada de C-12, C-13 |
| PA-13 | ¿Link tiene modo de prueba? Si no, ¿qué monto real se paga en el demo? | FR-06, NFR-04 | Derivada de C-16 |
| PA-14 | Dirección del lazo por capa: ¿el mismo número controla pagos (lado del pagador), niveles y continuidad (lado del anfitrión)? ¿Cómo se definen c, r y φ para el lazo del anfitrión hacia el visitante? | FR-02, FR-04, FR-05, SUP-07 | Derivada de §4 |
