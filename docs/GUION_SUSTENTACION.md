# 🎬 Guión Técnico de Sustentación — Terrario Vivo (`15:00` exactos)

> **Formato:** Presentación en vivo de **15:00 minutos** (`13:45` exposición + `01:15` margen/Q&A) sobre **una única pantalla compartida por Farid**, con **15 micro-relevos dinámicos** entre los 4 integrantes.

---

## 1. Protocolo Piloto–Co-pilotos (Farid + Ángel, Nicolas, Ariadna)

### Reglas de sincronización voz–pantalla
1. **Regla del 1–2–3 (Cero silencios):** Farid **nunca** navega en silencio ni espera a terminar un clic para que empiece el siguiente hablante. Apenas escucha el *cue* del compañero saliente, pulsa el atajo (`1–5`, `H`, `F`, `Space`) en `< 1` segundo mientras el nuevo hablante arranca su frase.
2. **Prohibido dirigir a Farid en voz alta:** Nunca decir *"Farid, dale clic arriba a la izquierda..."* ni usar frases robóticas (*"a continuación mi compañero..."*). El hablante describe el **fenómeno** que ya está ocurriendo en pantalla.
3. **Teclado como metrónomo:** Farid opera casi toda la demo con la mano izquierda en **`1–5`**, **`H`**, **`Space`**, **`F`**, **`R`** y la derecha en el mouse. Los clics en el HUD se reservan solo para cambiar pestañas (`Ambiente` / `Observar` / `Jugar`), cargar los 3 experimentos curados y abrir los modales (`Editor de Gramática` e `IA`).
4. **Prompt de IA pre-escrito en portapapeles:** Para el Acto IV, Farid tiene el prompt copiado (`Ctrl+V`) para no perder 15 segundos tipeando frente al jurado.

### Balance de participación (Exposición: `13:45` + Margen: `01:15` = `15:00`)

| Integrante | Rol en Demo | Intervenciones | Tiempo total | Capas técnicas que defiende |
| :--- | :--- | :---: | :---: | :--- |
| **Farid** | Piloto único + HUD & Física | 5 | **3:40** | Problema, Pixel-Art HUD (`sketch.js`, `style.css`), Escáner `[H]`, `BrushTool.js`, cierre |
| **Nicolas** | Motor L-System & Headless | 4 | **3:30** | Open L-Systems (`LSystemEngine.js`), `PX=2` (`TurtleRenderer.js`), `Ecosystems.js`, `core/` & `cli/` |
| **Ángel** | Arquitectura, Loop & IA | 3 | **3:20** | `SimulationEngine.js` (6 pasos + `createSnapshot()`), rendimiento `60 FPS`, `api/generate-species.js` |
| **Ariadna** | Estado, UX & Portabilidad | 3 | **3:15** | `AppState.js`, `ParticleSystem.js`, Inspector, Climas, `GrammarEditor.js`, códec `b2.`/`z2.` |

---

## 2. Escaleta Maestra (`00:00` – `15:00`)

| Tiempo | Duración | Acto / Escena | Quién habla | Criterio de rúbrica cubierto |
| :--- | :---: | :--- | :--- | :--- |
| `00:00 – 00:45` | `0:45` | **Acto I ·** Gancho en `FOREST` + el problema clásico | **Farid** | Story Telling · Problema / Objetivo |
| `00:45 – 01:40` | `0:55` | **Acto I ·** Open L-Systems y render `PX = 2` | **Nicolas** | Problema / Objetivo · Reto técnico |
| `01:40 – 02:35` | `0:55` | **Acto I ·** Loop de 6 pasos y `createSnapshot()` | **Ángel** | Reto técnico (desacoplamiento) |
| `02:35 – 03:20` | `0:45` | **Acto I ·** Estado reactivo (`AppState`) y partículas | **Ariadna** | Reto técnico · Impacto visual |
| `03:20 – 04:10` | `0:50` | **Acto II ·** `canopy_competition` + Escáner `[H]` | **Farid** | Maestría técnica (Escena 1) |
| `04:10 – 05:05` | `0:55` | **Acto II ·** Luz de sotobosque, *Crown Shyness* y senescencia | **Nicolas** | Maestría técnica · Reto técnico |
| `05:05 – 05:55` | `0:50` | **Acto II ·** Vector solar `[4]` y Poda `[5]` en vivo | **Farid** | Maestría técnica (Escena 1) |
| `05:55 – 07:10` | `1:15` | **Acto II ·** Inspector Biológico (auxinas) y Climas | **Ariadna** | Maestría técnica · Impacto visual |
| `07:10 – 07:55` | `0:45` | **Acto III ·** `reef_current` y `arid_oasis` (tropismos) | **Farid** | Maestría técnica (Escena 2) · Visual |
| `07:55 – 08:45` | `0:50` | **Acto III ·** Buffers `plantLayer` / `_terrainCache` (`60 FPS`) | **Nicolas** | Reto técnico (optimización) |
| `08:45 – 09:50` | `1:05` | **Acto III ·** 1 barrido de luz/tick y poda `parentSegId` | **Ángel** | Reto técnico (escala 50 plantas) |
| `09:50 – 11:05` | `1:15` | **Acto IV ·** `GrammarEditor` en vivo + códec `b2.`/`z2.` | **Ariadna** | Maestría técnica (Escena 3) · Reto |
| `11:05 – 12:25` | `1:20` | **Acto IV ·** Laboratorio IA seguro (Zod) + replay | **Ángel** | Maestría técnica (Escena 3) · Reto |
| `12:25 – 13:15` | `0:50` | **Acto IV ·** SDK Headless `core/` y CLI `terrario` | **Nicolas** | Maestría técnica (portabilidad) |
| `13:15 – 13:45` | `0:30` | **Acto IV ·** Cierre en pantalla completa `[F]` + síntesis | **Farid** | Impacto visual · Story Telling |
| `13:45 – 15:00` | `1:15` | **Margen / Buffer** de ritmo y preguntas rápidas | **Todos** | Manejo del tiempo (`15:00` exactos) |

---

## 3. Guión Técnico Completo (Acto por Acto, con Micro-Relevos)

### Acto I — El Problema y el Primer Latido (`00:00 – 03:20`)

#### `[00:00 – 00:45]` · Farid (Piloto y HUD / Física)
- **Acción de Farid en pantalla:** Navegador abierto en `FOREST` (*Bosque Templado*) con 2–3 plantas creciendo. Pulsa **`F`** para mostrar la vista limpia en pantalla completa y luego vuelve al HUD Pixel-Art (`F`), señalando el letrero colgante y la hotbar inferior.
- **Guión hablado:**
  > "En computación gráfica, un L-System clásico es una fórmula ciega: expande una cadena de símbolos en el vacío sin saber si hay sombra, roca o nutrientes. Si choca con algo, lo atraviesa.
  > **Terrario Vivo** cierra ese lazo: convertimos una gramática formal en un organismo que compite por luz y suelo dentro de un simulador físico 2D en tiempo real, envuelto en un HUD Pixel-Art de `1440×600` con 3 biomas contrastantes."
- **Cue / Puente:** Farid pulsa **`1`** (abre el *Seed Drawer*) y planta un *Árbol de Dosel* (`forest_canopy`) mientras dice: *"Pero para que ese brote responda al entorno sin volverse caótico, primero tuvo que nacer como una gramática formal abierta."*

---

#### `[00:45 – 01:40]` · Nicolas (Motor L-System y Render `PX = 2`)
- **Acción de Farid en pantalla:** Deja crecer el *Árbol de Dosel* recién plantado; acerca el cursor suavemente a las ramas y raíces para que se aprecie el pixelado nítido.
- **Guión hablado:**
  > "Exacto. En `LSystemEngine.js`, cada especie compila su axioma y reglas sobre un alfabeto estricto de siete tokens: `F, X, +, -, [, ], &`, impulsado por un generador pseudoaleatorio LCG de 32 bits propio de cada planta, lo que garantiza determinismo total.
  > Cada individuo administra una reserva energética dual entre `0` y `1.6`: las raíces absorben nutrientes y las hojas captan luz. Y todo se dibuja en `TurtleRenderer.js` sobre una grilla virtual `PX = 2` de `720×300` píxeles reales sin suavizado, manteniendo la estética pixel-art."
- **Cue / Puente:** *"Ahora, hacer que cincuenta plantas así consulten el entorno en cada cuadro sin crear dependencias circulares fue nuestro primer gran reto de arquitectura."*

---

#### `[01:40 – 02:35]` · Ángel (Arquitectura Central y Loop de 6 Pasos)
- **Acción de Farid en pantalla:** Pulsa **`Space`** para pausar un instante y luego avanza un tick manual (botón de paso en barra rápida) o reanuda con **`Space`**, ilustrando el avance discreto por ticks.
- **Guión hablado:**
  > "Nuestro frontend es *zero-build*: `17` scripts clásicos ordenados en `index.html` sin bundler. Para evitar que la biología mute directamente la física, `SimulationEngine.js` ejecuta un loop fijo de `0.25` segundos en 6 pasos.
  > Primero avanza la física celular en `EnvironmentGrid.js` y genera un **snapshot inmutable** (`createSnapshot()`). En el paso 3, las plantas solo leen ese snapshot y devuelven propuestas de segmentos. En el paso 4 el motor valida colisiones y consumo, y recién en el paso 5 comitea la geometría. Cero acoplamiento circular."
- **Cue / Puente:** *"Y para que cada cambio en ese motor se refleje al instante en pantalla sin acoplar la lógica al DOM..."*

---

#### `[02:35 – 03:20]` · Ariadna (Estado Reactivo y Partículas)
- **Acción de Farid en pantalla:** Cambia brevemente entre las pestañas `Ambiente` / `Observar` / `Jugar` del panel colgante y aplica un toque de abono con **`3`** para disparar partículas de feedback.
- **Guión hablado:**
  > "...todo pasa por `AppState.js`, un store reactivo *pub/sub* con *setters* acotados que sincroniza la interfaz y las 3 pestañas del HUD sin reconstruir el DOM.
  > A su lado, `ParticleSystem.js` añade vida ambiental —polen, lluvia, hojas caídas o confeti al superar retos— con una cola FIFO estrictamente acotada a `300` partículas para que lo visual nunca degrade el frame rate."
- **Cue / Puente:** *"Veamos qué pasa cuando llevamos estas reglas a una crisis real de competencia por la luz."*

---

### Acto II — Competencia, Crisis y Resiliencia en el Dosel (`03:20 – 07:10`)

#### `[03:20 – 04:10]` · Farid (Escena 1: `canopy_competition` y Escáner `[H]`)
- **Acción de Farid en pantalla:** En la pestaña `Jugar` (o barra rápida), hace clic en **`1. Competencia de Dosel`** (`canopy_competition`). Deja correr ~8–10 segundos hasta que los 2 *Árboles de Dosel* cubran a los *Helechos Pioneros*. Pulsa **`H`** para activar el **Escáner Ecológico** y mueve el cursor sobre los helechos bajo la sombra y sobre el claro central.
- **Guión hablado:**
  > "Cargamos el experimento *Competencia de Dosel*: dos árboles de dosel y tres helechos pioneros. Al principio todos crecen, pero apenas las copas superiores se cierran, los helechos quedan en sombra.
  > Al activar el **Escáner Ecológico** con la tecla `H`, la sonda bajo el cursor nos muestra la caída de luz y nutrientes en tiempo real sobre la grilla de `144×60` celdas, y aparecen puntos amarillos sobre los ápices de los helechos: entraron en estado `DORMANT`."
- **Cue / Puente:** Farid mantiene el cursor sobre el helecho sombreado para mostrar la lectura de luz baja junto a las copas vecinas.

---

#### `[04:10 – 05:05]` · Nicolas (Sotobosque, *Crown Shyness* y Senescencia)
- **Acción de Farid en pantalla:** Alterna el filtro del Escáner (`Luz` → `Todo`) o señala con el cursor el espacio entre las dos copas de los árboles.
- **Guión hablado:**
  > "Aquí ocurren tres mecanismos biológicos reales. Primero, cuando la luz cae por debajo del `minLight` de la especie (`0.10` en el helecho), el brote no muere: pasa a latencia reversible `DORMANT`.
  > Segundo, en el cálculo solar incorporamos **luz difusa de sotobosque** (`DIFFUSE = 0.30`), permitiendo que especies tolerantes sobrevivan en claros parciales.
  > Tercero, noten el espacio entre las copas: las ramas superiores consultan `readCanopyDensity` en una vecindad `5×5` para evitar superponerse (*Crown Shyness*), mientras las hojas viejas atraviesan `4` etapas de senescencia y caen reciclando nutrientes al suelo."
- **Cue / Puente:** *"La pregunta natural es: ¿podemos rescatar esos helechos dormantes alterando la física del terrario?"*

---

#### `[05:05 – 05:55]` · Farid (Vector Solar `[4]` y Poda `[5]`)
- **Acción de Farid en pantalla:**
  1. Pulsa **`4`** (`VECTOR`) y arrastra en el cielo en diagonal para inclinar el ángulo del sol hacia los helechos dormantes; espera 3–4 segundos a que despierten.
  2. Pulsa **`5`** (`PRUNE`) y corta una rama líder de uno de los árboles de dosel, mostrando la poda en cascada y la entrada de luz directa.
- **Guión hablado:**
  > "Con la herramienta **Vector** (`4`) inclinamos el ángulo solar para inyectar luz lateral al sotobosque. Inmediatamente, los helechos cercanos rebasan su umbral mínimo y despiertan.
  > Y si cambiamos a **Podar** (`5`) y cortamos una rama dominante del árbol, la copa se abre en cascada, la luz vuelve a bajar al suelo y el árbol reacciona activando brotes que estaban bloqueados."
- **Cue / Puente:** Farid hace clic en el árbol recién podado (activando el **Inspector Biológico**) y pulsa **`H`** para limpiar el mapa de calor.

---

#### `[05:55 – 07:10]` · Ariadna (Inspector Biológico, Auxinas y Climas)
- **Acción de Farid en pantalla:** Con el **Inspector Biológico** abierto sobre el árbol podado, señala brevemente la línea de brotes (`activos / dormantes / auxina`). Luego va a la pestaña `Ambiente` y activa **`Lluvia fértil`** (y opcionalmente el **ciclo diurno**).
- **Guión hablado:**
  > "En el **Inspector Biológico** vemos la fisiología exacta de esa planta: su relación raíz/tallo, reserva energética y el conteo de brotes activos, dormantes e inhibidos por **auxina** (marcados en violeta `#a78bfa`). Al podar la rama líder, se rompe la dominancia apical y esos brotes laterales se liberan.
  > Desde la pestaña `Ambiente` también podemos someter al ecosistema a presets climáticos como *Lluvia fértil* —que multiplica la regeneración del suelo por `1.6×`— o activar el **ciclo diurno**, que cuantiza el ángulo solar cada `2°` con un piso nocturno de `0.35`."
- **Cue / Puente:** *"Pero un bosque templado es solo un tercio del problema. ¿Qué pasa cuando cambiamos por completo las leyes del medio?"*

---

### Acto III — Biomas Extremos y Rendimiento a 60 FPS (`07:10 – 09:50`)

#### `[07:10 – 07:55]` · Farid (Escena 2: `reef_current` y `arid_oasis`)
- **Acción de Farid en pantalla:**
  1. Carga **`2. Corriente Marina`** (`reef_current`): deja correr ~10 segundos para mostrar `Coral Abanico` (`coral_fan`) orientándose perpendicular al flujo y `Coral Ramificado` (`coral_branch`) creciendo oblicuo.
  2. Carga **`3. Oasis Subterráneo`** (`arid_oasis`): pulsa **`H`** (capa `Nutr.`) para mostrar las bolsas de nutrientes desplazadas a la derecha de los `Cactus Columnar` (`arid_cactus`) y cómo sus raíces se curvan hacia el abono; opcionalmente refuerza con **`3`** (`FERTILIZER`).
- **Guión hablado:**
  > "En `Arrecife de Coral`, la corriente marina reemplaza al viento: el *Coral Abanico* se orienta perpendicular al flujo para maximizar captura, mientras el *Coral Ramificado* crece oblicuo corriente abajo.
  > Y en `Cueva Árida`, el Escáner nos revela bolsas subterráneas de nutrientes: las raíces del *Cactus Columnar* ejecutan **quimiotropismo**, desviándose hacia la derecha para alcanzarlas, mientras los líquenes se anclan directo sobre la roca."
- **Cue / Puente:** Farid pulsa **`H`** para apagar el escáner y dejar ver limpio el arte pixel de la cueva/arrecife.

---

#### `[07:55 – 08:45]` · Nicolas (Render Incremental `PX = 2` y Buffers sin `Math.random()`)
- **Acción de Farid en pantalla:** Mantiene el terrario corriendo suavemente (puede activar brevemente clima `Tormenta de arena` o `Vendaval` para que se vea el vaivén).
- **Guión hablado:**
  > "Dibujar cientos de segmentos, texturas de roca y vaivén por viento cuadro a cuadro destruiría el rendimiento. Por eso `TurtleRenderer.js` mantiene un buffer offscreen `plantLayer` incremental: en crecimiento normal solo dibuja los segmentos nuevos y reutiliza *stamps* compilados en `_spriteCache`, aplicando el vaivén sobre bandas horizontales de `12 px` solo al componer.
  > De forma similar, `EnvironmentGrid.js` cachea el terreno en `_terrainCache` usando un hash determinista `_cellHash` —cero `Math.random()`— y difunde nutrientes con doble buffer `Float32Array`."
- **Cue / Puente:** *"Y en el motor de simulación, esa misma disciplina nos permite sostener `60 FPS` incluso al límite de población."*

---

#### `[08:45 – 09:50]` · Ángel (Escalabilidad a 50 Plantas, 1 Barrido de Luz y Poda Topológica)
- **Acción de Farid en pantalla:** Si hay un cactus o árbol grande, hace una poda rápida con **`5`** o planta un par de semillas extra con **`1`** para mostrar fluidez sin caídas de FPS.
- **Guión hablado:**
  > "El techo de seguridad en `config.js` es de `50` plantas y `1500` módulos por planta. Para no colapsar la CPU, garantizamos **como máximo un solo barrido de luz (`recomputeLight`) por tick**, sin importar cuántas ramas crecieron.
  > Además, en escenas densas (`> 1500` segmentos) los rebuilds por senescencia se regulan cada `64` ticks, los obstáculos se saltan si el contador es cero, y cada segmento guarda un `parentSegId` persistente para que podar una rama elimine su subárbol exacto en una sola pasada."
- **Cue / Puente:** *"Hasta aquí usamos especies nativas. ¿Qué pasa si el usuario quiere diseñar su propia especie o inventar una con inteligencia artificial?"*

---

### Acto IV — Gramática en Vivo, IA Segura, Portabilidad y Cierre (`09:50 – 13:45`)

#### `[09:50 – 11:05]` · Ariadna (Editor de Gramática en Vivo y Códec `b2.`/`z2.`)
- **Acción de Farid en pantalla:**
  1. Abre el **Editor de Gramática** (desde pestaña `Observar` / botón de gramática).
  2. Modifica ligeramente el ángulo `θ` o agrega un giro en `rules.X` para mostrar la validación en tiempo real y la **vista previa SVG de 40 ticks** actualizarse al instante; cierra el modal con `Esc`.
  3. Pulsa **Compartir** para copiar el enlace `#scene=` / `?s=` (toast de confirmación).
- **Guión hablado:**
  > "En `GrammarEditor.js` abrimos el motor al usuario: puede editar axioma, reglas, ángulo y profundidades con validación instantánea en `GrammarValidator.js` y una vista previa SVG determinista de `40` ticks.
  > Y cuando quiere compartir su ecosistema, nuestro códec elige automáticamente el formato más compacto: binario `b2.`, comprimido `z2.` con LZ77, o enlace corto `?s=` en Neon PostgreSQL deduplicado por SHA-256, guardando solo diferencias de grilla y eventos cronológicos."
- **Cue / Puente:** *"Esa misma validación estricta fue clave para nuestro siguiente paso: dejar que un LLM diseñe especies nuevas sin romper el simulador."*

---

#### `[11:05 – 12:25]` · Ángel (Laboratorio de Especies IA y Replay Determinista)
- **Acción de Farid en pantalla:**
  1. Abre el **Laboratorio de Especies IA** (desde el botón `+ IA` en el *Seed Drawer* o pestaña `Jugar`).
  2. Pega el prompt preparado (`Ctrl+V`, ej: *"Planta bioluminiscente de cuevas con ramas arqueadas y raíces profundas"*), pulsa **Generar** y, apenas llega la especie `custom_*`, la planta con **`1`** en el bioma activo.
- **Guión hablado:**
  > "El Laboratorio IA llama a `api/generate-species.js`, una función serverless con `fetch` nativo que encadena **Google Gemini Flash** (con fallback a **OpenAI**) bajo un *rate limit* de `6` peticiones por minuto.
  > El peligro con los LLMs es que alucinen símbolos inválidos o valores extremos que congelen el navegador. Por eso aplicamos doble defensa: filtramos la gramática al alfabeto `{F, X, +, -, [, ], &}` y pasamos todo por `sanitizeSpeciesPreset` y **Zod** (`segmentLength` acotado entre `5` y `20`, profundidades limitadas). Si pasa, recibe un ID `custom_*`, se registra en vivo y queda serializable para **replay determinista**."
- **Cue / Puente:** *"Y como el motor biológico no depende ni de `p5.js` ni del navegador, todo lo que ven aquí también vive fuera de la web."*

---

#### `[12:25 – 13:15]` · Nicolas (SDK Headless `core/` y CLI `terrario`)
- **Acción de Farid en pantalla:** *(Opción A — Solo navegador, recomendada)*: Exporta un **SVG** o **PNG** rápido desde el HUD, o mantiene la especie IA creciendo mientras Nicolas explica. *(Opción B — Micro-demo terminal 20 s)*: Si van sobrados de tiempo, Farid cambia 15 s a la terminal y ejecuta `node cli/terrario.mjs species --biome CORAL_REEF`.
- **Guión hablado:**
  > "Separamos el núcleo en un SDK headless (`core/index.mjs`) que ejecuta mundos deterministas en Node.js mediante `createWorld()` sin DOM ni `p5.js`.
  > Gracias a que `SegmentStyle.js` y `SvgExport.js` son compartidos entre navegador y servidor, nuestra CLI `cli/terrario.mjs` puede simular y exportar SVGs multicapa (`roots`, `stems`, `foliage`, `terminals`) o *sprite sheets* con `atlas.json` listos para motores de videojuegos, respaldado por `17` suites automatizadas en `npm test`."
- **Cue / Puente:** *"Todo ese motor formal, físico y de exportación converge en una sola experiencia visual."*

---

#### `[13:15 – 13:45]` · Farid (Cierre Visual en Pantalla Completa `[F]`)
- **Acción de Farid en pantalla:** Pulsa **`F`** para dejar el terrario en **pantalla completa** limpio, con la especie IA conviviendo con las nativas bajo el clima/ciclo diurno activo.
- **Guión hablado:**
  > "Eso es **Terrario Vivo**: gramáticas formales que sienten la luz, el agua y el suelo; física celular a `60 FPS`; portabilidad binaria en la URL; e inteligencia artificial acotada por reglas biológicas. Todo corriendo directo en el navegador, sin build y con respaldo headless. Muchas gracias."
- **Cue / Puente:** Mirada al jurado para abrir el espacio de preguntas dentro del margen (`13:45 – 15:00`).

---

## 4. Mapa de Cobertura de Rúbrica

| Criterio de Rúbrica | Dónde y cómo queda demostrado |
| :--- | :--- |
| **1. Story Telling** | Hilo continuo (*de la fórmula ciega al ecosistema que compite, entra en crisis, se adapta y se comparte*) con **15 micro-relevos** causales sobre una única pantalla, sin transiciones robóticas. |
| **2. Definición del problema / objetivo** | **Acto I (`00:00–01:40`):** Farid plantea por qué los L-Systems clásicos son cerrados/estáticos; Nicolas muestra cómo Open L-Systems + reserva dual `[0, 1.6]` cierran el lazo con el entorno. |
| **3. Reto técnico** | **Actos I, III y IV:** `createSnapshot()` inmutable + loop de 6 pasos (Ángel); `PX=2` incremental + `_terrainCache` sin `Math.random()` + 1 `recomputeLight()`/tick (Nicolas & Ángel); códec `b2.`/`z2.` (Ariadna); sanitización `{F,X,+,-,[,],&}` + Zod (Ángel). |
| **4. Demostración de maestría técnica** | **Actos II, III y IV:** Escena 1 (`canopy_competition`, `[H]`, `DORMANT`, `[4]` Vector, `[5]` Poda + auxinas), Escena 2 (`reef_current` + `arid_oasis` quimiotropismo), Escena 3 (`GrammarEditor` SVG 40 ticks + IA `custom_*` + SDK/CLI headless). |
| **5. Resultado final / Impacto visual** | Pantalla completa `[F]` al inicio y al cierre, HUD Pixel-Art (`1440×600`), 3 biomas contrastantes, partículas acotadas (`300`), climas y ciclo diurno (`2°`). |
| **6. Manejo del tiempo (`15:00`)** | Exposición de **`13:45`** + **`01:15`** de margen/Q&A = **`15:00` exactos**; cada integrante habla entre **3:15 y 3:40**. |

---

## 5. Checklist Pre-Demo (5 min antes) y Plan B

### Checklist Pre-Demo
1. **Servidor listo:** Verificar `npm run dev` en `http://localhost:3000` (o URL de Vercel) con `.env.local` cargado (`GEMINI_API_KEY` / `DATABASE_URL` activos) y probar 1 llamada previa al Laboratorio IA para evitar *cold start*.
2. **Pestañas de respaldo precargadas:**
   - **Pestaña 1 (Principal):** App limpia en `FOREST` lista para `[F]`.
   - **Pestaña 2 (Respaldo offline):** Escena `#scene=` ya codificada con una especie `custom_*` + ecosistema complejo por si falla la red/IA.
3. **Portapapeles de Farid:** Copiar el prompt de IA: `"Planta bioluminiscente de cuevas con ramas arqueadas y raíces profundas"`.
4. **Zoom del navegador al `100%`** y notificaciones del sistema operativo en **No Molestar**.
5. **Cronómetro visible** para los 4 integrantes con marcas en `03:20` (fin Acto I), `07:10` (fin Acto II), `09:50` (fin Acto III) y `13:45` (cierre).

### Plan B de Contingencia

| Escenario | Qué hacer exactamente | Qué se protege |
| :--- | :--- | :--- |
| **Van `-60 s` atrasados al minuto 10:00** | En el Acto IV, **Nicolas** omite cambiar a la terminal CLI y describe el SDK/CLI en **25 s** mientras la especie IA crece en el navegador; **Ariadna** muestra la vista previa SVG del `GrammarEditor` sin crear una segunda especie manual. | Se mantienen todos los criterios de rúbrica y los 4 hablantes. |
| **Van `-90 s` atrasados al minuto 07:10** | En el Acto III (`Escena 2`), **Farid** carga solo `reef_current` **o** `arid_oasis` (ahorrando 40 s), y en Acto IV se fusiona la explicación del SDK headless en 20 s antes del cierre `[F]`. | Se llega al cierre en `13:45–14:00` sin cortar IA ni `GrammarEditor`. |
| **Falla el Wi-Fi o la API de Gemini/OpenAI** | Si el servidor local corre con `npm run dev:ai-mock` (`LOCAL_AI_MOCK=1`), la IA responde determinísticamente sin internet. Si están en entorno estático (`npm run dev:static`) o falla la red, Farid cambia a la **Pestaña 2 (`#scene=`)**, carga la especie `custom_*` ya serializada y **Ángel** explica la validación Zod + replay determinista sobre esa especie. | Cero bloqueo en vivo; demuestra portabilidad offline `b2.`/`z2.`. |
