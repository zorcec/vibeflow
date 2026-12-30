# UI package — design-system conventions (P8)

How to add a component. The scaffold (`scripts/scaffold-component.mjs`)
does all of this for you — `node packages/ui/scripts/scaffold-component.mjs <Name>`
— read below only to understand *why* it does what it does, or when hand-editing.

## Compose on `cn` / `cva`

- Import both from the primitives folder index, never a deep file path:
  `import { cn, cva } from "../primitives"` (inside `src/`),
  never `../primitives/cn`. Outside the package, import the package entry
  (`@vibeflow-tools/ui`) or a declared subpath (`./primitives`) — never a
  `…/src/…` file path.
- Visual states go in a `cva` variant map with `defaultVariants`; resolve with
  `widgetStyles({ tone })` and merge caller overrides last:
  `cn(widgetStyles({ tone }), className)`.
- Every key of the variant map needs a story proving it renders.

## Tokens only, no raw values

- Colours, surfaces, shadows come from the token→utility map in
  `src/primitives/theme.css` (`@theme inline` over `--t-*`): `bg-bg`,
  `text-text`, `border-border`, `bg-accent-soft`, `shadow-card`, …
- Never raw hex / rgba in markup or styles (`#fcd34d`, `rgba(…)`, inline
  `style={{ color: … }}`) — the six-theme sweep cannot see through them and
  the next theme silently breaks the component. (Legacy `StatusBadge`-style
  inline styles predate this rule; do not copy them.)
- No arbitrary Tailwind values (`w-[137px]`, `text-[13px]`, `bg-[#fff]`).
  If no token utility fits, the token is missing — add it to `theme.css`
  (and the per-theme blocks in `src/kanban/themes.css`), don't route around it.

## Stories: one per variant/state, with `play` + axe

- Location `stories/<Name>.stories.tsx`, `title: "Design System/<Name>"`,
  `decorators: [themeDecorator]` (the six-theme harness), callbacks as
  `storybook/test` `fn()` spies. Full pattern: `stories/play-pattern.md`.
- Every exported story has a `play` that (1) calls
  `await expectNoA11yViolations(canvasElement)` from `stories/a11y.ts`
  (story-level axe — the component sweep cannot see story-added markup),
  (2) scopes queries to `within(canvasElement)`, never `document`/`screen`,
  (3) drives one user-visible behaviour with `userEvent` and asserts its
  effect (spy payload, text change). No `waitForTimeout`, no arbitrary sleeps.

## Tests

- **No unit tests** (owner directive 2026-12-30): the CLI and UI unit suites
  (including jsdom render tests, six-theme sweep, story-matrix and template
  guards) were removed. Do not add mocked or unmocked unit/component/logic
  tests.
- The `test:stories` suite runs every story's `play` in headless chromium —
  that is the design-system behavior proof, and a story that passes in jsdom
  but breaks in a real browser fails there.
- User-visible CLI/kanban/overlay behavior is proven by feature-list rows linked
  to path-named Playwright tests (`<feature-id>.test.ts`); web behavior is
  proven by the same path-named feature tests in its feature catalog. Do not
  duplicate that coverage with unit tests.
- The scaffold does not generate a unit test; the story + its `play` is the
  design-system behavioral coverage.

## Template — `src/templates/` (not shipped, cannot rot)

- `TemplateWidget.{tsx,stories.tsx}` is the smallest correct component: typed
  props, `cva` tones, `cn` merge, token-only classes, two stories with axe +
  interaction plays.
- It is real code, not a sketch: `tsc --noEmit` typechecks the component, so
  drift breaks the build instead of rotting silently. The template *story* is
  the one exception: it imports `stories/a11y` + `.storybook/ThemeDecorator`,
  which live outside the tsconfig `rootDir` (`./src`), so it is excluded there.
- Excluded from the shipped entry: `src/index.ts` never re-exports it.
- The scaffold copies these files with `TemplateWidget` → `<Name>` (plus the
  three import-path rewrites documented at the top of the script). Fix the
  template, not the copies — every future component inherits the fix.

## Scaffold — `scripts/scaffold-component.mjs`

`node packages/ui/scripts/scaffold-component.mjs <Name>` writes three things:
component (`src/components/<Name>.tsx`), story (`stories/<Name>.stories.tsx`),
and the package-entry export in `src/index.ts` — so no hand edits are needed.
It refuses (non-zero exit, clear message) to overwrite an existing component
or entry export and refuses names that aren't PascalCase (`/^[A-Z][A-Za-z0-9]*$/`).
