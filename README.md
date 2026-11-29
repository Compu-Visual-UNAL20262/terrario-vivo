<!-- @owner Ángel -->

# 🌱 terrario-vivo

Simulador 2D interactivo de ecosistemas con **L-Systems paramétricos sensibles al entorno**: corte transversal con tallos y raíces, competencia entre 2 especies por bioma y física ambiental (luz, nutrientes, obstáculos y flujo) en una grilla 2D. Desplegable en **Vercel**.

- **Frontend:** 100 % estático (zero-build) en `public/` — HTML5 + CSS3 + JavaScript ES6+ vanilla + `p5.js v1.11.3` servido localmente.
- **Backend:** Vercel Serverless Functions en `api/` (Node.js ESM).
- El frontend **funciona al 100 % aunque `/api` no esté disponible** (p. ej. abriendo `public/` con Live Server).

---

## 🚀 Puesta en marcha local

### Opción 1 — Solo frontend (Live Server) — recomendado para el Día 1

No requiere Node ni backend. El `ApiClient` detecta que `/api/health` no responde y degrada con elegancia (la Galería queda informativa, la simulación funciona completa).

1. Abre la carpeta `public/` con la extensión **Live Server** de VS Code (o cualquier servidor estático).
2. Navega a `index.html`.

También puedes usar el script incluido (no requiere la extensión):

```bash
npm run dev     # sirve public/ en http://127.0.0.1:8000
```

> Importante: ábrelo desde la **raíz de `public/`** para que las rutas relativas `./src/...` y `./lib/p5.min.js` resuelvan con la coincidencia exacta de mayúsculas/minúsculas.

### Opción 2 — Full stack (frontend + funciones serverless)

Requiere Node ≥ 18 y la CLI de Vercel.

```bash
npm install
npm run dev:vercel     # => vercel dev --listen 3000
```

- Frontend: `http://localhost:3000/`
- Salud del backend: `http://localhost:3000/api/health`

> **⚠️ Error `vercel dev must not recursively invoke itself`:** ocurre cuando el
> *Development Command* del proyecto en Vercel ejecuta el script `dev` y ese
> script es a su vez `vercel dev` (bucle). Por eso el script `dev` de este repo
> sirve el **frontend estático** (no `vercel dev`), y las funciones se levantan
> con `npm run dev:vercel`. Si usas `vercel dev`, en *Project Settings → General
> → Development Command* deja el valor por defecto / vacío (no pongas `vercel dev`
> ni `npm run dev:vercel`); Vercel sirve `public/` y `api/*` automáticamente
> gracias a `outputDirectory: "public"` en `vercel.json`.

Para la Galería (Opción A) copia `.env.example` a `.env` y define `DATABASE_URL` (Neon). Sin base de datos, los endpoints de terrarios responden `501 Not Implemented` de forma documentada.

### Scripts disponibles

| Script | Qué hace |
|--------|----------|
| `npm run dev` | Sirve `public/` en `http://127.0.0.1:8000` (estático, sin backend). |
| `npm run dev:static` | Alias explícito del anterior. |
| `npm run dev:vercel` | `vercel dev` en el puerto 3000 (frontend + funciones serverless). |
| `npm run deploy` | Despliegue a producción (`vercel --prod`). |

---

## 🧱 Estructura del proyecto

```text
terrario-vivo/
├── .gitignore                      # @owner Ángel
├── .env.example                    # @owner Ángel
├── package.json                    # @owner Ángel — Node ESM; deps: @neondatabase/serverless, zod, nanoid
├── vercel.json                     # @owner Ángel — outputDirectory: public + funciones /api/*
├── README.md                       # @owner Ángel
├── api/                            # @owner Ángel — Serverless Functions
│   ├── health.js                   # GET /api/health
│   ├── _lib/
│   │   ├── db.js                   # Stub Neon + SQL de la tabla terrariums
│   │   ├── validators.js           # Esquemas Zod (contrato v1)
│   │   └── rateLimit.js            # Rate limit en memoria por IP
│   ├── terrariums/
│   │   ├── index.js                # GET lista / POST guardar (stub 501)
│   │   └── [id].js                 # GET por ID (stub 501)
│   └── generate-species.js         # Opción B / IA (stub 501)
└── public/
    ├── index.html                  # @owner Ángel — #canvas-root + #hud-root + scripts en orden estricto
    ├── style.css                   # @owner Ariadna — layout oscuro
    ├── sketch.js                   # @owner Ángel — composición DI + loop p5
    ├── lib/p5.min.js               # @owner Ángel — p5.js v1.11.3 local
    └── src/
        ├── config.js               # @owner Ángel — CONFIG congelado
        ├── core/
        │   ├── ApiClient.js        # @owner Ángel
        │   └── SimulationEngine.js # @owner Ángel
        ├── environment/
        │   ├── EnvironmentGrid.js  # @owner Deivid
        │   └── BrushTool.js        # @owner Deivid
        ├── lsystem/
        │   ├── Ecosystems.js       # @owner Nicolas
        │   ├── LSystemEngine.js    # @owner Nicolas
        │   └── TurtleRenderer.js   # @owner Nicolas
        └── ui/
            ├── AppState.js         # @owner Ariadna
            ├── UIManager.js        # @owner Ariadna
            └── ParticleSystem.js   # @owner Ariadna
```

---

## 👥 Propiedad por archivo y estrategia de ramas

El proyecto lo desarrollan 4 personas en paralelo. Cada archivo lleva un encabezado `// @owner <Nombre>`. Respeta estrictamente la separación para minimizar conflictos de merge.

| Owner       | Archivos principales |
|-------------|----------------------|
| **Ángel**   | Infra (`package.json`, `vercel.json`, `.gitignore`, `.env.example`), todo `api/`, `config.js`, `core/ApiClient.js`, `core/SimulationEngine.js`, `sketch.js`, `index.html` |
| **Deivid**  | `environment/EnvironmentGrid.js`, `environment/BrushTool.js` |
| **Nicolas** | `lsystem/Ecosystems.js`, `lsystem/LSystemEngine.js`, `lsystem/TurtleRenderer.js` |
| **Ariadna** | `ui/AppState.js`, `ui/UIManager.js`, `ui/ParticleSystem.js`, `style.css` |

**Ramas sugeridas** (una por owner, PR hacia `main`):

```
main
├── feat/angel-core
├── feat/deivid-environment
├── feat/nicolas-lsystem
└── feat/ariadna-ui
```

Regla práctica: nadie edita archivos de otro owner sin acordarlo. Si un contrato cambia, se actualiza aquí primero.

---

## 🔌 Contratos entre módulos (v3.1)

### Orden de carga en `index.html`
`p5` → `config` → `AppState` → `Ecosystems` → `EnvironmentGrid` → `LSystemEngine` → `TurtleRenderer` → `ParticleSystem` → `ApiClient` → `SimulationEngine` → `BrushTool` → `UIManager` → `sketch`.

Todos como `<script defer>` con rutas relativas `./...`. Sin bundlers, sin `type="module"` en el navegador.

### Flujo de tick del `SimulationEngine` (6 pasos)
1. `envGrid.update(tickDt, appState)`
2. `snapshot = envGrid.createSnapshot()`
3. `plant.step(snapshot, { tropismStrength, nutrientAvailability })` → propuestas de segmento (sin grilla viva).
4. Validación: raycast `segmentHitsObstacle(...)` + `envGrid.consumeNutrients(cx, cy, cost, biomeId)` atómico.
5. `plant.commitProposals({ accepted, rejected })` → `turtleRenderer.buildGeometry(plant, accepted)` → `envGrid.addOpacity(...)` y un único `envGrid.recomputeLight()` al final si hubo cambios.
6. Métricas: `fps`, `plantCount`, `activeApexCount`, `totalSegments`, `tickCount`, `lastTickStats`.

### Escena serializable (v1)
`{ version: 1, biomeId, environment, seeds, customSpecies }` — producida por `exportScene()` y reconstruida por `importScene(payload)`.

### Biomas y especies (`Ecosystems`)
| Bioma | Especie 1 | Especie 2 |
|-------|-----------|-----------|
| `FOREST` | `forest_pioneer` (Helecho Pionero) | `forest_canopy` (Árbol de Dosel) |
| `CORAL_REEF` | `coral_fan` (`flowAlignment: perpendicular`) | `coral_branch` (`flowAlignment: oblique`) |
| `ARID_CAVE` | `arid_cactus` (Cactus Columnar) | `arid_lichen` (Liquen Rastrero) |

---

## 🛰️ API (`/api`)

| Método + ruta | Estado | Contrato |
|---------------|--------|----------|
| `GET /api/health` | ✅ implementado | `{ ok, service, features, time }` |
| `GET /api/terrariums[?biome=]` | 🟡 stub 501 | `{ ok, items[] }` |
| `POST /api/terrariums` | 🟡 stub 501 (valida body) | `{ title, author, biomeId, sceneData, thumbnail? } → { ok, id }` |
| `GET /api/terrariums/:id` | 🟡 stub 501 | `{ ok, item }` |
| `POST /api/generate-species` | 🟡 stub 501 (Opción B) | `{ prompt, biomeId } → { ok, preset }` |

El esquema SQL de la tabla `terrariums` está documentado en [`api/_lib/db.js`](./api/_lib/db.js).

> **Nota sobre Zod:** el *contrato* de validación es **v1**, implementado con el paquete `zod` en su línea estable actual (3.x). No confundir la versión del contrato con la versión del paquete.

---

## 📦 Límites de seguridad (`CONFIG`)

Canvas `960×600`, celda `10px` (grilla `96×60`), tick `0.25s`, máx. `2` ticks de catch-up por frame, `MAX_PLANTS 50`, `MAX_MODULES_PER_PLANT 1500`, `MAX_BRANCH_DEPTH 8`, `MAX_ROOT_DEPTH 4`, `MAX_SEGMENTS_PER_TICK 100`, `MAX_PLANT_AGE 60`, `MAX_PARTICLES 300`. `CONFIG` está congelado con `Object.freeze` recursivo.

---

## ✅ Estado actual

Esqueleto funcional ejecutable (Día 1): la simulación corre el flujo completo de 6 pasos con stubs funcionales. Coloca una **Semilla** 🌰 sobre el canvas y observa cómo brota (tallo hacia arriba, raíz hacia abajo) consumiendo nutrientes del sustrato y proyectando sombra sobre el mapa de luz.
