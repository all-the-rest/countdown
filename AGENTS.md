# AGENTS.md

Countdown — a web-based clone of the TV game show with solo and WebRTC multiplayer modes.

**Rules only, no decisions:** This file contains rules only — instructions that apply to any work in this repo. Lasting decisions, rationale, measurements and history live in `docs/` (feature rules in `docs/features/`, architecture in `docs/architecture.md`); open items go to `AGENTS.todo.md`, completed work to the git history. Read this file first before making any changes.

## Tech Stack

- **Framework**: Next.js, App Router only (no Pages Router) · **Runtime**: Node.js · **Server**: Express custom server (`server.js`) that also hosts the PeerJS signaling server · **WebRTC**: PeerJS
- **Styling**: Tailwind CSS v4 + daisyUI v5 (daisyUI is mandatory) · **Font**: Lexend Deca via `next/font/google` · **Language**: TypeScript, strict mode (`tsconfig.json`) · **Package manager**: pnpm · **Tests**: Vitest (unit), Playwright (E2E) · **CI/CD**: GitHub Actions + Docker multi-stage → GHCR; Compose-stack updates via `deploy/deploy.sh` or `.github/workflows/deploy.yml` (OIDC, after merge to `main`)
- Pinned versions live in `package.json` / `pnpm-lock.yaml`.
- **No persistent database.** The server's room/player list is volatile in-memory state (`src/lib/db.ts`); scoreboard data is stored in browser `sessionStorage` (`src/lib/scoreboard.ts`). Do not treat either as durable server storage.

## Project Structure

- `server.js` — Express custom server (Next.js + PeerJS on port 3000) · `Dockerfile` — multi-stage build · `deploy/` — docker-compose.yml + deployment instructions
- `src/app/[locale]/` — localized routes: main menu, solo/{letters,numbers,conundrum}, room/[roomId]/… · `src/app/api/` — conundrum, validate, rooms route handlers · `src/proxy.ts` — locale redirect / i18n routing
- `src/lib/game/` — pure round logic: letters, numbers, conundrum, scoring · `src/lib/webrtc/` — PeerJS wrapper (`peer.ts`), leader election, `useMultiplayerRound` · `src/lib/i18n/` — word dictionaries + UI strings per locale · `src/lib/db.ts` — in-memory store · `src/lib/scoreboard.ts`
- `src/components/` — game/UI components · `src/styles/globals.css` — Tailwind v4 imports + daisyUI theme · `public/locales/` — UI translation files (en-GB, en-US, de)
- `tests/unit/` (Vitest) and `tests/e2e/` (Playwright), `tests/screenshots/` (separate config) · `docs/` — project docs (features, architecture)

Follow this layout; do not invent new top-level folders.

## Code Conventions

- **Language**: All code, comments, logs, variable names, and commit messages in English; UI strings only via i18n. Tags are in English — no German in source code.
- **Types**: Always strict TypeScript. No `any` except well-documented edge cases.
- **Exports**: Prefer named exports. Default exports only for Next.js pages and layouts.
- **Naming**: camelCase for variables/functions, PascalCase for components/classes, kebab-case for files.
- **Imports**: Group imports: (1) Node builtins, (2) third-party, (3) internal `@/` aliases.
- **Server components**: Default in Next.js App Router. Use `"use client"` only when needed (state, effects, browser APIs).
- **CSS**: Tailwind utility classes exclusively; no custom CSS files and no inline styles — except referencing a named `@keyframes` animation defined in `globals.css` (see Forbidden Patterns).
- **No comments**: Code should be self-documenting. Add comments only for non-obvious business logic.
- All game logic must be pure functions where possible (testable) — keep it in `src/lib/game/` and cover it with unit tests. WebRTC/PeerJS code must handle disconnects gracefully (leader election: oldest `joinedAt` participant hosts; next-oldest takes over).

## UI Conventions (Tailwind CSS v4 + daisyUI v5)

- Use daisyUI semantic color names (`bg-primary`, `text-base-content`) — never raw Tailwind colors for themed elements; use `base-100` for page backgrounds and `primary` for the single most important element on each page.
- No `dark:` prefix for daisyUI colors — they auto-adapt per theme. Prefer daisyUI component classes over custom CSS; if daisyUI has no matching component, build with Tailwind utilities. Read the daisyUI component docs before coding a themed element.
- Key components: `kbd` for letter/number tiles (yellow border via `border-warning`), `radial-progress` for the timer, `btn` for the buzzer, `navbar` for the top bar, responsive `grid` for the game board.

## Testing

- Unit tests run with Vitest (`pnpm test`, config in `vitest.config.ts`: node environment, `tests/unit/**`); component tests opt into happy-dom per file (`// @vitest-environment happy-dom`) + `@testing-library/react`.
- E2E tests run with Playwright (`pnpm test:e2e`, `playwright.config.ts`) against a built app started via `pnpm start` on :3000.

## CI/CD (GitHub Actions)

- A push to `main` runs `lint` + `typecheck` + Vitest (`test` job) and Playwright E2E (`e2e` job, inside the official Playwright image, after `pnpm build`); both must be green before the Docker image is built and pushed to GHCR. Pull requests run test+e2e but never push/deploy.
- The Docker image is built multi-stage (install → build → prune → slim runner `node:26-slim`) and must stay under 150 MB.
- Deploy Compose changes only with `deploy/deploy.sh` (preview first with `deploy/deploy.sh --dry-run`) or via `.github/workflows/deploy.yml` after a merge to `main`: it syncs only the Compose file to `/opt/stacks/all-the-rest_countdown/compose.yaml` and leaves the host-only `.env` untouched. Never deploy with `docker compose down` or `--build`.
- The service runs at `countdown.all-the.rest` behind a Caddy reverse proxy.

## Getting Started (Local Dev)

```bash
pnpm install
pnpm dev          # Express + Next.js + PeerJS on :3000
pnpm build        # Production build
pnpm start        # Production start
pnpm test         # Vitest
pnpm test:e2e     # Playwright (needs a build)
```

## Mandatory Verification

The flow itself (pull → delegate → independent verify run → commit after **every** round → amend on redo → push + CI watch) is defined centrally in skill `build-verify` (`~/dev/agents-skills`; core rule `.agents/rules/build-verify.md`) — read it there instead of restating it here: verify only after the implementation is finished, always with a separate verifier subagent, verification runs sequentially. What is repo-specific, and therefore what stays here, are the commands this project must pass:

```bash
pnpm lint         # ESLint — must exit 0
pnpm typecheck    # TypeScript strict mode — must exit 0
pnpm test         # Vitest unit tests — all must pass
pnpm build        # Production build — must complete without errors
```

- **`AGENTS.todo.md` discipline**: Only open or unverified TODOs live in `AGENTS.todo.md`. Completed items are removed, not checked off. Before any change, run the `#tag: all` tests (or a targeted tag). Have a subagent review any new TODO before adding it.

## Forbidden Patterns

| Pattern | Why | Fix |
|---------|-----|-----|
| `useMemo` / `useCallback` / `React.memo` / `forwardRef` in components | React Compiler auto-memoizes; manual memoization is an antipattern | Write plain functions/values, let the compiler memoize. Exception: the ref-delegation pattern for hook-order safety stays |
| Calling `useMultiplayerRound` after defining callbacks that use its return values | Temporal dead zone — TypeScript errors and potential runtime crashes | Use the ref-delegation pattern (see `docs/architecture.md`) |
| `<style jsx>` in components | Crashes (`__webpack_require__.n is not a function`) on soft navigation in the Next.js App Router | Define `@keyframes` in `globals.css` and reference by name in inline `style` or a Tailwind `animate-*` utility |
| Inline styles for themed colors | Bypasses daisyUI theming | Use daisyUI color classes (`bg-primary`, `text-base-content`, …) |
| `dark:` prefix for themed elements | daisyUI auto-adapts per theme | Use semantic color names without `dark:` prefix |

> **React Compiler:** Next.js builds with Turbopack, which ignores the Babel-based `reactCompiler` transform. Keep both `reactCompiler: true` and `experimental.turbopackRustReactCompiler: true` in `next.config.ts`, and verify the compiler is active by grepping a built client chunk for `react.memo_cache_sentinel`.

## Gates

Regeln dieser Ebene. Was nur ein Verzeichnis betrifft, gehört in die
`AGENTS.md` **dieses** Verzeichnisses — sie wird geladen, wenn eine Datei
daraus gelesen wird.

Ein Plan in `docs/plans/` beginnt mit `**Status:** Plan | In Arbeit | Done |
Empfehlung, nicht implementiert`.

Die kanonischen Agent-Regeln laufen über `ratchet` (Preset `agent-rules`):
`ratchet check` vor jedem Commit und in der CI.
