# BrewGraph Web

This is the Quasar frontend for BrewGraph OSS.

## Layout

- `src/core/` — a framework-free package of BrewGraph client logic. Other
  BrewGraph clients can vendor this directory on its own, pinned to a specific
  commit of this repository.
- `src/modules/`, `src/views/`, `src/fragments/` — application adapters,
  stores, Vue presentation, and API integration.

The core must not depend on Vue, Pinia, a UI library, authentication, a network
client, browser APIs, or application-specific API calls. Application code adapts
core functions to its own state, permissions, wording, and UI.

## Theme

Quasar brand colours live in `src/ui/theme.ts`; the matching CSS variables
(font stack, radius, palette, light/dark) live in `src/styles/app-theme.css`.

## Development

Start the active frontend from this directory:

```sh
npm run dev  # http://localhost:5174
```

Vite uses the configured strict development port so it fails clearly if that
port is already in use.

The OSS private-registry build pipeline packages this frontend as the
`brewgraph-web` image. Docker Hub publication remains a separate manual release
step.

## Browser tests

Two Playwright suites run in Chromium:

- `npm run test:e2e:smoke` drives the UI against a mocked API (`e2e/web.smoke.spec.js`).
- `npm run test:e2e:real` (`make test-e2e-real`) drives the UI against the real API:
  it starts the FastAPI app on a throwaway SQLite database (`test-results-real/data`,
  recreated every run) and the Vite dev server in front of it, so the real validation,
  serializers and routers are exercised. Each flow ends by reading what the API
  stored back through the API. It runs in well under a minute and nothing leaves
  the machine.

The real suite needs the API's Python environment (`api/.venv`, or set
`BREWGRAPH_API_PYTHON`) and Chromium (`npx playwright install chromium`). Two flows
need more of the host and are skipped with a reason when it is missing: the fake device
that answers config fetch and discovery binds a private LAN address of the host on port
8080 (the API only calls private addresses, never loopback), and the discovery list is
read from Redis (`REDIS_HOST`, default `127.0.0.1`, port 6379).
