# Standing: registros de decisiones de arquitectura (ADRs)

Formato MADR. Fecha de todas las decisiones: 28 nov 2026, salvo que se indique otra cosa. Fuente: [standing-contexto.md](standing-contexto.md). IDs de requisitos en [SRS.md](SRS.md); riesgos en [Matriz-riesgos.md](Matriz-riesgos.md).

Estados posibles: **Aceptado** (se construye así), **Propuesto** (falta una prueba o un dato), **Reemplazado**.

| ADR | Título | Estado |
|---|---|---|
| [ADR-001](#adr-001-grafo-hebbiano-como-sustrato-de-confianza) | Grafo hebbiano como sustrato de confianza | Aceptado |
| [ADR-002](#adr-002-reputación-ligada-al-dueño-no-al-agente) | Reputación ligada al dueño, no al agente | Aceptado (granularidad abierta) |
| [ADR-003](#adr-003-invitación-en-vez-de-verificación-de-identidad-kya) | Invitación en vez de verificación de identidad (KYA) | Aceptado |
| [ADR-004](#adr-004-disparar-juntos--adopción-del-resultado-no-mensajes) | "Disparar juntos" = adopción del resultado, no mensajes | Aceptado |
| [ADR-005](#adr-005-una-mala-interacción-solo-debilita) | Una mala interacción solo debilita | Aceptado |
| [ADR-006](#adr-006-link-en-vez-de-x402-o-pagos-cripto) | Link en vez de x402 o pagos cripto | Aceptado |
| [ADR-007](#adr-007-lógica-en-código-jev-solo-para-salió-bien) | Lógica en código; Jev solo para "¿salió bien?" | Aceptado |
| [ADR-008](#adr-008-pinecone-como-detector-de-continuidad) | Pinecone como detector de continuidad | Aceptado |
| [ADR-009](#adr-009-box-como-diario-legible-y-punto-de-corrección-humana) | Box como diario legible y punto de corrección humana | Aceptado |
| [ADR-010](#adr-010-ollama-cloud-para-razonar-sobre-historia-privada) | Ollama Cloud para razonar sobre historia privada | Aceptado |
| [ADR-011](#adr-011-consolidación-nocturna-ligada-al-sueño-del-sprite-y-a-checkpoints) | Consolidación nocturna ligada al sueño del Sprite y a checkpoints | Propuesto |
| [ADR-012](#adr-012-historia-sembrada-como-eventos-nunca-como-pesos-dibujados) | Historia sembrada como eventos, nunca como pesos dibujados | Aceptado |
| [ADR-013](#adr-013-topología-de-comunicación-entre-sprites-de-cuentas-distintas) | Topología de comunicación entre Sprites de cuentas distintas | Propuesto |
| [ADR-014](#adr-014-tope-de-gasto-sublineal-con-techo-duro) | Tope de gasto sublineal con techo duro | Aceptado (parámetros abiertos) |
| [ADR-015](#adr-015-pagos-siguientes-como-registro-simulado-y-marcado) | Pagos siguientes como registro simulado y marcado | Aceptado |
| [ADR-016](#adr-016-porcentaje-de-exploración-hacia-lazos-débiles-o-nuevos) | Porcentaje de exploración hacia lazos débiles o nuevos | Aceptado |
| [ADR-017](#adr-017-página-proof-con-controles-negativos-y-etiquetas) | Página /proof con controles negativos y etiquetas | Aceptado |
| [ADR-018](#adr-018-alcance-mínimo-y-orden-de-recorte) | Alcance mínimo y orden de recorte | Aceptado |

ADR-015 a ADR-018 se agregan porque el contexto los fija explícitamente (§6 y §7) aunque no estaban en la lista mínima.

---

## ADR-001 Grafo hebbiano como sustrato de confianza

**Estado:** Aceptado.

**Contexto.** La infraestructura de agentes es estática: aprobación humana por compra (Link), topes y destinatarios fijos (Cloudflare MPP), identidad con raíz humana pero sin continuidad, y registros de reputación abiertos que se manipulan (59–91 % de calificadores con señales de cuentas falsas en ERC-8004). La tesis *Wired Together* muestra que una regla hebbiana modulada por recompensa entre agentes funciona en coordinación descentralizada: los agentes vuelven a quienes ya trabajaron con ellos y las topologías impuestas no ayudan. Su escala es pequeña (3–9 agentes) y las mejoras son modestas. El usuario pidió que lo social y lo hebbiano sean el foso, no el producto (U-07).

**Decisión.** Cada relación entre dos agentes tiene un lazo dirigido W en [0, 1] que se aprende de la historia de esa relación con la regla de FR-03. Ese único número controla tres capas: tope de pago, nivel de herramientas y continuidad de identidad.

**Alternativas consideradas.**
- *Listas fijas (permitir y denegar).* Simples, pero son exactamente la infraestructura estática que se quiere superar; no aprenden.
- *Registro de reputación abierto (tipo ERC-8004).* Agrega opiniones de terceros; el estudio citado muestra que se manipula con cuentas falsas. Además arrastra al carril cripto (U-04).
- *Orquestador central que decide con quién trabaja cada agente.* Programa la colaboración pero no la recuerda ("An orchestrator schedules collaboration. It doesn't remember it."). La tesis compara coordinación con orquestador y descentralizada.

**Consecuencias.**
- (+) Un número legible por relación; fácil de explicar en el demo y de anotar en Box.
- (+) La historia acumulada y su calibración son el foso: la regla se copia en una tarde, la historia no.
- (+) Pasa la prueba de U-07: si se quita la red, desaparecen el tope y los niveles.
- (−) Riesgo de lectura como "un rate limiter" (R-12); el demo debe mostrar la red aprendiendo.
- (−) La evidencia académica es de pequeña escala; no se puede prometer más (R-06, NFR-14).
- (−) Un mismo número para tres capas obliga a definir la dirección del lazo por capa (PA-14, R-23).

**Requisitos y riesgos relacionados.** FR-02, FR-03, FR-04, FR-05, FR-08; NFR-08, NFR-14; J-01, J-03; U-07; R-04, R-06, R-12, R-23.

---

## ADR-002 Reputación ligada al dueño, no al agente

**Estado:** Aceptado. Granularidad abierta (PA-07).

**Contexto.** En Fly toda credencial parte de una persona que inició sesión; no hay registro anónimo de agentes (C-17). Un riesgo conocido es que cuentas falsas se avalen entre sí (R-02). Un agente es barato de crear; una cuenta humana lo es menos.

**Decisión.** Cada lazo registra el dueño humano (cuenta de Fly) del agente contraparte. La raíz de identidad es el dueño. Las invitaciones se emiten a un dueño (ADR-003). Una petición que no se puede ligar a un dueño invitado se rechaza.

**Alternativas consideradas.**
- *Reputación por agente, sin dueño.* Un dueño podría crear agentes nuevos para escapar de un lazo bajo o fabricar avales.
- *Reputación agregada solo por dueño, sin lazo por agente.* Pierde la continuidad por agente que necesita el detector de FR-08.

**Consecuencias.**
- (+) Aprovecha la identidad que Fly ya da, sin construir KYA.
- (+) Fabricar avales requiere cuentas humanas e invitaciones.
- (−) Falta decidir si un agente nuevo de un dueño conocido hereda algo (PA-07). Hasta decidirlo, empieza en W = 0.

**Requisitos y riesgos relacionados.** FR-01, FR-02; C-17; J-04; T-30; R-02.

---

## ADR-003 Invitación en vez de verificación de identidad (KYA)

**Estado:** Aceptado.

**Contexto.** No se puede probar que un interlocutor "es un agente". Verificar a todos (Know Your Agent) es costoso y arrastra el proyecto hacia seguridad (U-03). Una URL abierta mantiene despierto el Sprite y el plan no tiene tope de gasto (C-11, C-12). El usuario decidió que, siendo un demo, basta una ruta clara de permisos sin ingeniería de seguridad profunda.

**Decisión.** Se entra por invitación: enlace de invitación o entrada MCP, con alcance, tope y vencimiento ("visado"). Sin invitación válida no hay lazo ni trabajo.

**Alternativas consideradas.**
- *Verificar a todos (KYA).* Fuera del tiempo disponible y contrario a U-03.
- *Puerta abierta.* Mantiene el Sprite despierto, expone costo sin tope y facilita cuentas falsas.

**Consecuencias.**
- (+) Ruta de permisos simple, explicable en una línea.
- (+) Reduce tráfico no deseado y ayuda a que el Sprite duerma.
- (−) No escala a descubrimiento abierto; aceptable para el demo.
- (−) Quien invita decide a quién entra; el lazo arranca en 0 de todos modos.

**Requisitos y riesgos relacionados.** FR-01; NFR-03, NFR-04; U-01, U-03; J-06; T-03; R-02, R-08.

---

## ADR-004 "Disparar juntos" = adopción del resultado, no mensajes

**Estado:** Aceptado. Cómo se observa la adopción queda abierto (PA-06).

**Contexto.** En la regla hebbiana el lazo crece cuando dos neuronas "disparan juntas". La tesis encontró que si "disparar juntos" se cuenta como intercambio de mensajes, los lazos se vuelven fuertes pero poco útiles.

**Decisión.** c_ij = 1 solo si i adoptó lo que j le dio (usó el resultado). Los mensajes sin adopción no fortalecen el lazo.

**Alternativas consideradas.**
- *Contar mensajes.* Lazos fuertes poco útiles, según la tesis; además se infla con charla.
- *Contar solo pagos.* Mezcla la capa de pagos con la señal de aprendizaje y deja fuera interacciones sin cobro.

**Consecuencias.**
- (+) El lazo mide colaboración útil, no actividad.
- (−) Hay que observar la adopción: señal explícita del visitante, juicio de Jev, o ambas (PA-06).

**Requisitos y riesgos relacionados.** FR-03, FR-09; J-03; R-04.

---

## ADR-005 Una mala interacción solo debilita

**Estado:** Aceptado. Desviación consciente de la tesis.

**Contexto.** En la ecuación 7 de *Wired Together* la recompensa entra en valor absoluto: un evento malo también fortalece el lazo (lo relevante es que la relación fue informativa). En Standing el lazo controla dinero y permisos.

**Decisión.** El fallo entra con signo negativo: −η− · φ_ij · W_ij. Una mala interacción nunca sube W.

**Alternativas consideradas.**
- *Seguir la tesis (valor absoluto).* Un agente que falla ganaría tope y permisos; inaceptable cuando hay dinero.
- *Borrar el lazo al primer fallo.* Demasiado duro; contradice "el fallo solo baja el nivel, no bloquea para siempre" (FR-08).

**Consecuencias.**
- (+) Propiedad verificable: φ = 1 ⇒ ΔW ≤ 0 (T-05).
- (+) Se documenta como contribución y diferencia con la tesis, sin ocultarla.
- (−) Se pierde la señal de "relación informativa aunque mala" que usa la tesis.

**Requisitos y riesgos relacionados.** FR-03; NFR-14; J-03; T-04, T-05; R-01, R-04.

---

## ADR-006 Link en vez de x402 o pagos cripto

**Estado:** Aceptado.

**Contexto.** Link (billetera de Stripe) está conectado a Sprites desde el 9 nov 2026: el agente pide una tarjeta de un solo uso por compra y la persona aprueba en la app de Link (C-16). El usuario no quiere pagos cripto ni marketplace (U-04). Robert-George Crupa (J-06) quitó x402 del servidor MCP de Apify.

**Decisión.** La primera compra con cada contraparte se hace con Link vía Fly, aprobada por la persona. No se usa x402 ni ningún pago cripto.

**Alternativas consideradas.**
- *x402 / stablecoins.* Contrario a U-04 y mal recibido por J-06; además ya existe en marketplaces (Delagent, HireWire, Cuttlefish).
- *Pagos simulados desde el inicio.* Más fácil, pero pierde la pieza real de plataforma que valora J-01.

**Consecuencias.**
- (+) Usa una pieza nueva y real de la plataforma de Fly.
- (+) La aprobación humana de la primera compra ya existe en Link: Standing se monta encima.
- (−) Link pide aprobación por compra, así que "la compra pasa sola" no puede ser real hoy (ADR-015).
- (−) Puede no estar disponible en la cuenta (R-09) o implicar dinero real (R-22, PA-13).

**Requisitos y riesgos relacionados.** FR-06; C-16; U-04; J-01, J-06; T-02, T-08; R-09, R-22.

---

## ADR-007 Lógica en código; Jev solo para "¿salió bien?"

**Estado:** Aceptado.

**Contexto.** Daniel Gafni (J-03) valora que la lógica viva en código y que Jev se use como "if inteligente" para juicios blandos; también que cada dato tenga su origen y que el sistema se revise a sí mismo con honestidad. La reproducibilidad sin conexión es un requisito (NFR-02).

**Decisión.** La regla, la tabla de niveles, el tope, la poda y la exploración son código determinista. Jev solo responde "¿el otro agente usó el resultado y salió bien?" con r, fallo y justificación. Sus respuestas se graban y se reproducen en pruebas y en el demo.

**Alternativas consideradas.**
- *Que un LLM decida el tope o el nivel.* No reproducible, no auditable; contrario a J-03.
- *Sin juez (r fijo).* El lazo mediría actividad, no calidad (R-04).

**Consecuencias.**
- (+) Cada cambio cita su causa: el evento, el juicio y el término de la regla (NFR-06).
- (+) La suite corre sin red con juicios grabados.
- (−) Si Jev se equivoca, el lazo aprende mal (R-10); se mitiga con umbral visible y revisión en el diario.

**Requisitos y riesgos relacionados.** FR-03, FR-09; NFR-02, NFR-06, NFR-08; J-03; T-12, T-13; R-04, R-10.

---

## ADR-008 Pinecone como detector de continuidad

**Estado:** Aceptado.

**Contexto.** Identidad como continuidad: si un agente conocido pide algo muy distinto a su historia, debe tratarse como desconocido. Asaf Ashirov (J-04) valora memoria con procedencia y las cinco partes del contexto (significado, autoridad, política, frescura, procedencia).

**Decisión.** Continuity Check guarda las peticiones de cada relación en Pinecone y compara cada petición nueva con esa historia. Bajo un umbral configurable (PA-04), la petición cuenta como fallo, el lazo cae y el visitante vuelve al nivel de conexión nueva. La marca no bloquea para siempre.

**Alternativas consideradas.**
- *Comparación simple (palabras clave o reglas).* Es el fallback si falta tiempo, dicho en el README.
- *Que Jev juzgue la continuidad.* Mezcla dos juicios y pierde la procedencia de la memoria.

**Consecuencias.**
- (+) Paso 4 del demo visible y entendible: "pidió algo raro, el lazo cayó".
- (+) Cada marca guarda de qué historia se comparó (procedencia).
- (−) Falsos positivos (R-11): umbral configurable y efecto solo sobre el nivel.

**Requisitos y riesgos relacionados.** FR-08; J-04; T-10, T-11; R-11, R-18.

---

## ADR-009 Box como diario legible y punto de corrección humana

**Estado:** Aceptado. La corrección humana (FR-11) es Could y su semántica está abierta (PA-05).

**Contexto.** Carter Rabasa (J-02) valora archivos legibles que una persona abre, corrige o revierte, y la idea de "assertion, not proof". El usuario pide poca burocracia (U-01): sin aprobaciones por todo ni formularios.

**Decisión.** Trust Journal escribe en Box una línea en lenguaje natural por cada cambio de lazo, nivel o tope, con causa y etiqueta. La corrección humana se hace editando el diario. Propuesta mínima: la corrección entra como un evento de origen humano para que W siga siendo reproducible.

**Alternativas consideradas.**
- *Panel web propio.* Otra interfaz que mantener; no es un archivo que la persona ya sabe abrir.
- *Registro JSON.* No es legible para una persona (NFR-05).
- *Aprobar cada cambio.* Burocracia; contrario a U-01.

**Consecuencias.**
- (+) La persona supervisa leyendo, no aprobando.
- (+) Box como conector puede cubrir C-02 aunque se recorte Apify (SUP-04).
- (−) Leer correcciones de un archivo libre puede chocar con la regla (R-24).

**Requisitos y riesgos relacionados.** FR-10, FR-11; NFR-05, NFR-06, NFR-07; U-01; J-02; T-14, T-15; R-10, R-24.

---

## ADR-010 Ollama Cloud para razonar sobre historia privada

**Estado:** Aceptado.

**Contexto.** La historia de cada relación es privada para su dueño. Michael Chiang (J-05) valora lo privado en modelos abiertos y pregunta de dónde viene el cómputo.

**Decisión.** El razonamiento sobre la historia privada (preparar el resultado del servicio o el resumen que se pasa a Jev) usa Ollama Cloud desde el Sprite.

**Alternativas consideradas.**
- *Modelo del CLI del Sprite con suscripción propia (C-09).* Posible, pero no responde a J-05 y depende de la suscripción personal.
- *Sin razonamiento (plantillas).* Es el fallback si se recorta (ADR-018).

**Consecuencias.**
- (+) Responde a J-05 con una pieza concreta.
- (−) Es "segundo en recortarse"; si se recorta, J-05 queda sin pieza visible (ver huecos en la matriz de trazabilidad).
- (−) Hay que confirmar cómo se llama desde el Sprite sin llave local (PA-09, R-18).

**Requisitos y riesgos relacionados.** FR-16; NFR-01; J-05; T-21; R-18.

---

## ADR-011 Consolidación nocturna ligada al sueño del Sprite y a checkpoints

**Estado:** Propuesto. Falta probar cuándo corre (PA-12) y si el checkpoint se puede crear desde el flujo (SUP-09).

**Contexto.** La neuroplasticidad poda lo que no se usa; "dormir es consolidar". El Sprite duerme tras ~30 s sin actividad (C-12) y sus checkpoints guardan solo el disco, no RAM ni procesos (C-13). Mientras duerme no corre ningún proceso. Scott Johnston (J-01) valora usar la plataforma con una solución encima.

**Decisión.** Night Consolidation aplica el olvido λ según el tiempo pasado, poda los lazos bajo el umbral y crea un checkpoint ("la red de ayer"). Se ejecuta como paso antes de dormir o al despertar (SUP-08). Todo el estado de lazos vive en disco, nunca solo en RAM. Al despertar se muestra el diff contra el checkpoint anterior.

**Alternativas consideradas.**
- *Proceso nocturno programado.* No corre si el Sprite duerme; además mantenerlo despierto cuesta (C-11).
- *Olvido continuo en memoria.* Se pierde al dormir (C-13).
- *Sin poda.* La red solo crece; pierde la idea de plasticidad y el paso 5 del demo.

**Consecuencias.**
- (+) El sueño, que es una restricción de costo, se vuelve parte del producto.
- (+) El checkpoint da historia diaria que se puede comparar.
- (−) Si el checkpoint no se puede crear desde el flujo, el diff se hace contra una copia propia del archivo de lazos, y se dice (SUP-09).
- (−) Estado en RAM perdido si no se escribe a disco (R-19).

**Requisitos y riesgos relacionados.** FR-12, FR-13; NFR-03, NFR-04; C-12, C-13; J-01; T-16, T-17, T-18; R-19.

---

## ADR-012 Historia sembrada como eventos, nunca como pesos dibujados

**Estado:** Aceptado.

**Contexto.** Una red recién creada está vacía y el demo no tendría qué mostrar (R-05). El usuario exige honestidad sobre lo sembrado (U-05). J-03 valora que cada dato tenga su origen.

**Decisión.** La historia previa se siembra como una lista de eventos (adopción, resultado, fallo) marcados "sembrado". Los pesos se obtienen aplicando la regla a esos eventos. No existen valores de W escritos a mano.

**Alternativas consideradas.**
- *Pesos dibujados a mano.* Rápido, pero deshonesto: la red "aprendida" no la habría calculado la regla.
- *Red vacía.* Demo pobre; el paso 3 tardaría demasiado.

**Consecuencias.**
- (+) La regla queda probada también sobre la historia sembrada.
- (+) Reproducible: los mismos eventos dan los mismos pesos.
- (−) Diseñar eventos creíbles lleva algo de tiempo.

**Requisitos y riesgos relacionados.** FR-02, FR-18; NFR-07; U-05; J-03; T-24; R-05.

---

## ADR-013 Topología de comunicación entre Sprites de cuentas distintas

**Estado:** Propuesto. Se decide tras la primera prueba (T-01).

**Contexto.** El demo necesita tres Sprites de dos cuentas que se hablen (FR-19). La URL de un Sprite es privada por defecto y se puede hacer pública (C-14); una URL pública puede mantenerlo despierto y el plan no tiene tope de gasto (C-11, C-12). No está validado que Sprites de cuentas distintas se comuniquen sin exponer endpoints (SUP-02).

**Decisión propuesta.** Un solo Sprite con URL pública: el anfitrión, detrás del Invite Gate. Los demás Sprites le hablan por HTTPS con su invitación. Las alternativas quedan como plan B según lo que muestre T-01.

**Alternativas consideradas.**
- *URL pública en cada Sprite.* Más simple de cablear, más costo y más Sprites despiertos.
- *Entrada MCP.* Mencionada en el contexto como forma de entrada; depende de lo que soporte el cliente.
- *Archivos compartidos en Box como buzón.* Evita URLs públicas; más lento y menos directo para el demo.

**Consecuencias.**
- (+) Un único punto expuesto, con invitación.
- (−) Si T-01 falla, hay que rehacer el cableado; por eso es lo primero que se prueba.

**Requisitos y riesgos relacionados.** FR-19; NFR-03, NFR-04, NFR-10; C-11, C-12, C-14; T-01, T-32; R-07, R-08, R-21.

---

## ADR-014 Tope de gasto sublineal con techo duro

**Estado:** Aceptado. Forma exacta de la función y valor del techo abiertos (PA-03).

**Contexto.** El riesgo de estafa larga (R-01): un agente se porta bien para subir el tope y luego abusa. El gancho exige que el tope crezca con la confianza.

**Decisión.** El tope sin aprobación es una función creciente y lenta de W, con mínimo en W = 0 y un techo duro fijo. Sobre el techo siempre se pide aprobación humana. La regla ya satura por el término (1 − W); la función del tope agrega crecimiento lento.

**Alternativas consideradas.**
- *Tope lineal en W.* Crece demasiado rápido para una estafa larga.
- *Sin techo.* Un lazo alto podría autorizar cualquier monto.
- *Tope fijo por contraparte.* Es la infraestructura estática que se quiere superar (Cloudflare MPP).

**Consecuencias.**
- (+) El daño máximo de una estafa larga está acotado por el techo.
- (+) Propiedades simples de probar (T-07).
- (−) Calibrar la función es parte del foso y lleva tiempo; en el demo se usan valores provisionales y se dicen.

**Requisitos y riesgos relacionados.** FR-05; NFR-11; T-07; R-01.

---

## ADR-015 Pagos siguientes como registro simulado y marcado

**Estado:** Aceptado.

**Contexto.** Link pide aprobación humana por cada compra (C-16). El gancho promete que, después de la primera, la compra "pasa sola" dentro del tope. La §6 del contexto ya marca los pagos siguientes como "registro simulado y marcado". U-05 exige decirlo.

**Decisión.** Los pagos dentro del tope después de la primera compra se registran en un libro propio con la etiqueta "simulado", visible en pantalla, diario y /proof. No se presentan como pagos reales.

**Alternativas consideradas.**
- *Pedir aprobación en Link para cada pago y ocultarlo.* Deshonesto y contradice el gancho.
- *Presentar el registro como real.* Viola U-05 y pondría en riesgo la credibilidad ante J-03 y J-06 (R-16).

**Consecuencias.**
- (+) El demo muestra la lógica completa con honestidad.
- (−) El gancho depende de que Link (u otra billetera) permita autorizaciones por tope en el futuro; se dice como límite.

**Requisitos y riesgos relacionados.** FR-07, FR-17; NFR-07; U-05; T-09, T-25; R-16.

---

## ADR-016 Porcentaje de exploración hacia lazos débiles o nuevos

**Estado:** Aceptado. Porcentaje abierto (PA-03).

**Contexto.** Una red hebbiana tiende a que el más conocido se lleve todo ("el rico se hace más rico", R-03); los nuevos nunca acumulan historia.

**Decisión.** Explorer reserva un porcentaje configurable de las elecciones para lazos débiles o nuevos, con semilla fija para reproducibilidad.

**Alternativas consideradas.**
- *Sin exploración.* Concentración y red cerrada.
- *Elección uniforme.* Ignora la historia; pierde el sentido del lazo.

**Consecuencias.**
- (+) Los nuevos tienen una vía de entrada.
- (−) Una parte de las elecciones va a contrapartes menos probadas; con el tope mínimo en W bajo, el costo está acotado.

**Requisitos y riesgos relacionados.** FR-14; NFR-08; T-19; R-03.

---

## ADR-017 Página /proof con controles negativos y etiquetas

**Estado:** Aceptado.

**Contexto.** La investigación inicial fijó un listón de honestidad (/proof, BUILD_STATUS, replays marcados). Robert-George Crupa (J-06) valora /proof con controles que deben fallar y declarar qué escribió la IA. U-05 exige separar real, sembrado y simulado.

**Decisión.** Una página /proof servida desde un Sprite muestra cada cambio de tope con su causa, controles negativos con resultado esperado y observado (agente raro, contraparte nueva, intento sobre el techo, invitación inválida, instrucción dentro de datos de Apify), etiqueta de cada fila y enlace al README que declara lo escrito por IA.

**Alternativas consideradas.**
- *Solo el video del demo.* No deja evidencia verificable.
- *Solo el README.* No muestra resultados en vivo.

**Consecuencias.**
- (+) Responde directo a J-06 y J-03.
- (+) Obliga a que cada control negativo exista como prueba.
- (−) Si /proof se sirve desde el Sprite público, debe respetar NFR-03 (sin sondeos).

**Requisitos y riesgos relacionados.** FR-17, FR-20; NFR-06, NFR-07, NFR-14; U-05; J-03, J-06; T-23, T-25, T-26; R-06, R-16.

---

## ADR-018 Alcance mínimo y orden de recorte

**Estado:** Aceptado. Lo "primero en recortarse" no está nombrado en el contexto (PA-10).

**Contexto.** Unas 40 horas, una o dos personas (C-10). La §6 del contexto fija qué no se toca y qué se recorta.

**Decisión.**

| Pieza | No se toca | Si falta tiempo |
|---|---|---|
| Regla y tabla de niveles | ✔ | — |
| Tres Sprites de dos cuentas | ✔ (probar primero) | — |
| Jev como juez, con respuestas grabadas | ✔ | — |
| Diario en Box | ✔ | — |
| Servicio con Apify y Ollama | | Segundo en recortarse: resultado fijo marcado "simulado" |
| Primera aprobación en Link | | Aprobación en pantalla, marcada |
| Pagos siguientes dentro del tope | | Ya es simulado (ADR-015) |
| Continuidad en Pinecone | | Comparación simple, dicho en README |
| Historia previa | | Eventos sembrados; nunca pesos a mano |

**Alternativas consideradas.**
- *Construir todo real.* No cabe en 40 horas con margen para entregar antes de las 20:00 CR.
- *Recortar Box o Jev.* Romperían la trazabilidad y el juicio, que son lo que distingue a Standing de un rate limiter.

**Consecuencias.**
- (+) Siempre queda un demo coherente.
- (+) Box en "no se toca" garantiza C-02 si se cae Apify (SUP-04).
- (−) Recortar Apify y Ollama deja a J-05 y J-06 con menos piezas visibles; J-06 conserva /proof.

**Requisitos y riesgos relacionados.** FR-06, FR-08, FR-15, FR-16; C-02, C-10; T-29; R-09, R-13.
