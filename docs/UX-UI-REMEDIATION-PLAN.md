# Curve UX/UI remediation plan

**Methodology:** TDD for behavioral defects and interaction components; incremental design-system migration for visual work  
**Source audit:** [`UX-UI-AUDIT.md`](./UX-UI-AUDIT.md)  
**Design reference:** [Linear interface patterns curated by SaaSUI](https://www.saasui.design/application/linear)  
**Official logo:** [Curve Logo.png](../images/Curve%20Logo.png)  
**Status:** Proposed implementation plan

## 1. Objective

Resolve every audited finding F-01 through F-16 and move Curve toward a coherent, production-grade interface inspired by Linear's interaction model and component discipline.

The target is **Linear-inspired, not a pixel-for-pixel clone**. Curve should emulate the reference's information density, command-first workflows, restrained surfaces, predictable overlays, list ergonomics, settings structure, and empty-state clarity while retaining Curve's brand, terminology, domain model, colors, and original assets, including the official logo at [`images/Curve Logo.png`](../images/Curve%20Logo.png). Do not copy Linear trademarks, proprietary assets, or exact trade dress.

## 2. Success criteria

The remediation is complete when:

1. Every F-01–F-16 acceptance criterion in this document passes.
2. Every visible control works, explains why it is unavailable, or is removed.
3. Date-only values are stable across supported timezones.
4. Every primary demo workflow can be completed without external credentials.
5. Reports, Architecture, Customer Evidence, and Settings use the same visual system as Issues and Dashboard.
6. Dialogs, menus, command search, drawers, tables, and empty states satisfy the interaction contract below.
7. Relevant unit, component, accessibility, and Playwright tests pass with no unexplained console or network errors.
8. The 1440 px reference viewport and documented 1024 px minimum both pass visual review.

## 3. Linear-inspired interface contract

### 3.1 Product principles

- **Command first:** Keep global search and action discovery available from `Cmd/Ctrl+K`; expose shortcuts where they are useful, not only in documentation.
- **Dense but calm:** Prefer compact rows, narrow toolbars, restrained borders, and deliberate whitespace over large cards and ornamental surfaces.
- **Context preserving:** Open issues in a drawer over the source view; keep filters, grouping, selected item, timeline range, and scroll position in URL or local view state.
- **Progressive disclosure:** Keep default views simple; move secondary actions into menus, popovers, or property panels.
- **Immediate feedback:** Every mutation shows pending, success, error, and recovery states. Never announce success for simulated or unpersisted behavior.
- **Keyboard parity:** Any operation offered with a pointer must have a discoverable keyboard path where practical.
- **Consistent availability:** Disabled, permission-limited, unconfigured, and planned functionality must have distinct, explicit treatments.

### 3.2 Visual tokens

Create semantic tokens before restyling individual screens. Exact values may be tuned through visual review, but the hierarchy is fixed.

| Token group | Direction |
| --- | --- |
| Canvas | Warm/cool neutral application background; no gradients except brand moments. |
| Surfaces | One primary surface plus subtle raised/hover surfaces; avoid unnecessary cards. |
| Borders | Low-contrast separators for rows and panels; stronger border only for focus/selection. |
| Text | High-contrast primary, readable secondary, subdued tertiary; tertiary must remain legible. |
| Accent | Preserve Curve purple for selection, primary actions, focus, and active indicators. |
| Status | Semantic colors always paired with text or icons. |
| Radius | Compact 6–8 px controls, 8–10 px panels, 10–12 px dialogs; avoid inconsistent rounding. |
| Shadow | Minimal; use borders and surface contrast first. Reserve stronger shadows for overlays. |
| Spacing | 4 px base scale with 4/8/12/16/24/32 steps. |
| Motion | 120–180 ms for hover/open/selection, disabled under reduced motion. |

### 3.3 Typography and density

- 13–14 px operational body text.
- 12 px secondary metadata minimum; 10–11 px only for exceptional overlines or compact badges.
- 20–24 px page titles; 14–16 px section titles.
- 32–36 px standard desktop rows; 40–44 px for rows carrying multi-line content.
- 28–32 px compact controls with a sufficiently large combined hit area; critical icon-only actions must meet accessible target guidance.
- Use tabular numerals for counts, dates, metrics, and identifiers.
- Truncate only after allocating flexible width to the primary label; expose full text on focus/hover when truncation remains necessary.

### 3.4 Core component inventory

Implement these under `src/components/ui/` or a feature-local domain layer before screen-by-screen restyling:

1. `Dialog` — Radix-backed focus trap, initial focus, Escape, backdrop, inert background, focus restoration.
2. `Menu` / `DropdownMenu` — arrow-key navigation, typeahead, Escape, focus restoration.
3. `CommandMenu` — grouped search results, recent actions, keyboard hints, empty/error states.
4. `PageHeader` — compact title, description, breadcrumbs, primary/secondary actions.
5. `Toolbar` — filter, display, grouping, saved-view, selection, and count regions.
6. `DataList` / `DataTable` — visible headers, flexible primary column, row selection, context menu, loading skeleton.
7. `EmptyState` — icon, title, explanation, primary next action, optional secondary help.
8. `StatusBadge`, `CountBadge`, `Property`, `AvatarGroup`, `ProgressBar` — shared visual and semantic behavior.
9. `Metric` — separate interactive and static variants.
10. `SplitPane` / `DetailDrawer` — source context plus detail, correct focus and URL state.
11. `InlineFormSection` — consistent label, hint, validation, pending, error, save/cancel states.
12. `AvailabilityNotice` — variants for permission, configuration, demo limitation, planned, and destructive restrictions.
13. `Skeleton` and `ErrorState` — consistent async boundaries.

Do not introduce another UI dependency until the existing Radix packages and local primitives have been evaluated. Prefer extending the current stack.

### 3.5 Screen patterns from the reference

The supplied reference highlights Linear login, onboarding, integrations, modals, empty states, search, dashboards, and settings. Apply those patterns as follows:

- **Login:** Keep Curve's centered, low-distraction card; refine focus, error, and loading states rather than redesigning it wholesale.
- **Navigation:** Compact dark sidebar, clear active row, collapsible labels, restrained workspace switcher, command/search access.
- **Issue lists:** Dense rows, visible grouping and filtering, keyboard selection, flexible title column, subtle separators.
- **Drawers/modals:** Minimal headers, property grid, strong close behavior, secondary actions in overflow menus.
- **Search:** Command palette with grouped entities/actions, exact-match priority, shortcut hints, and keyboard-first navigation.
- **Empty states:** Short explanation plus one useful next action; avoid raw text floating in the canvas.
- **Dashboards:** Compact metrics and data views with drill-down affordances only where interaction exists.
- **Settings:** Stable left navigation, descriptive section header, grouped form cards/rows, explicit save state and permissions.
- **Integrations:** Provider identity, connection state, owner/scopes, last sync, health, and one contextual action per row.

## 4. Delivery strategy

### 4.1 Workstreams

| Workstream | Scope | Findings |
| --- | --- | --- |
| A. Correctness and trust | Persistence, date handling, truthful actions | F-01, F-02, F-08, F-09 |
| B. Interaction foundation | Dialogs, menus, shortcuts, metrics | F-06, F-07, F-12 |
| C. Planning workflows | Roadmap controls, project rows, range state | F-04, F-11, F-13 |
| D. Surface completion | Settings and empty-state actions | F-05, F-10 |
| E. Visual convergence | Shared Linear-inspired system and typography | F-03, F-14 |
| F. Runtime quality | Polling and development diagnostics | F-15, F-16 |

### 4.2 Recommended phases

#### Phase 0 — Baseline and visual contract

1. Capture Playwright screenshots and accessibility snapshots for every route at 1440 × 1000 and 1024 × 768.
2. Add a route/state manifest to the E2E suite.
3. Add semantic design tokens and shared component stories/test fixtures.
4. Record baseline console errors and network requests so later phases can prove improvement.

**Exit gate:** Current behavior is reproducible; no remediation starts without a failing test or visual baseline for the affected behavior.

#### Phase 1 — Correctness and broken controls

Resolve F-01, F-02, F-04, F-06, F-08, F-09, and F-13. These defects undermine trust and should precede broad visual work.

**Exit gate:** No known visible no-op remains in core work, roadmap, report, or shortcut flows.

#### Phase 2 — Accessible interaction primitives

Resolve F-07 and F-12; introduce Dialog, Menu, Metric, EmptyState, and shared page/toolbar primitives.

**Exit gate:** Keyboard-only Playwright flows pass for create, search, edit, close, overflow menu, and shortcut help.

#### Phase 3 — Surface completion

Resolve F-05 and F-10. Implement the highest-value Settings tabs and actionable demo empty states.

**Exit gate:** Every navigation destination either provides a complete workflow or is explicitly gated and not presented as ready.

#### Phase 4 — Linear-inspired convergence

Resolve F-03, F-11, and F-14. Migrate screens in this order: Reports → Architecture → Customer Evidence → Settings → Project detail → Dashboard/My Work polish.

**Exit gate:** Six-pillar UI review scores at least 3/4 in every pillar, with no top-level route appearing unstyled.

#### Phase 5 — Runtime and developer quality

Resolve F-15 and F-16; run full regression, accessibility, visual, and production-build verification.

**Exit gate:** No unexplained client errors, request storms, failed mutations, or visual-regression failures.

## 5. Finding-by-finding implementation plan

### F-01 — Created reports do not appear

**Outcome:** A created report is immediately visible, selected, reloadable, and available for narrative/approval/delivery.

**Implementation:**

1. Write a failing runtime/API test that creates a report and retrieves it through the same adapter used by the GET route.
2. Verify demo-mode repository lifecycle is shared across route handlers instead of recreated per module/request.
3. Return the canonical created report from POST and optimistically insert it into `reports` before revalidation.
4. Revalidate with GET; reconcile by ID rather than replacing a successful local result with a stale empty response.
5. Add visible pending and inline error states to the create dialog.
6. Keep the created report selected after refresh and URL navigation.
7. Exercise narrative, approval/rejection, delivery, and retry after creation.

**Likely files:**

- `src/components/reports-view.tsx`
- `src/app/api/v1/reports/route.ts`
- `src/modules/reports/application/runtime.ts`
- `src/modules/reports/application/runtime.test.ts`
- `e2e/` report workflow specification

**Tests:** Runtime create/list test, API POST→GET test, component state reconciliation test, Playwright create→visible→reload scenario.

**Acceptance:**

- POST returns 201 and the new dataset version appears once.
- Refresh and hard reload preserve the report.
- Failed revalidation does not erase a confirmed creation; it shows a recoverable warning.
- Downstream report actions operate on the selected created ID.

### F-02 — Date-only values display one day early

**Outcome:** Date-only domain values remain the selected calendar day in every timezone.

**Implementation:**

1. Introduce `parseDateOnly` and `formatDateOnly` utilities distinct from instant/date-time formatting.
2. Represent date-only values as validated `YYYY-MM-DD` strings at UI/API boundaries.
3. Replace `new Date(value)` use for due dates, initiative dates, project targets, roadmap labels, and overdue comparisons.
4. Compute “overdue” against the workspace calendar date and timezone, not browser-local midnight assumptions.
5. Audit serialization in issue, project, initiative, and update forms.

**Likely files:** `src/lib/utils.ts`, work domain schemas, dashboard/roadmap/detail components, associated tests.

**Tests:** Unit tests under UTC, America/Los_Angeles, and Asia/Tokyo; Playwright saves `2026-08-15` and asserts `Aug 15` after reload.

**Acceptance:** Date-only values never shift; date-times still show the intended localized instant.

### F-03 — Reports, Architecture, and Evidence are visually unintegrated

**Outcome:** Advanced modules look and behave like first-class Curve screens using the Linear-inspired component contract.

**Implementation:**

1. Build shared `PageHeader`, `EmptyState`, `DataTable`, `CountBadge`, `SplitPane`, `Property`, and `InlineFormSection` primitives.
2. Replace undefined classes (`empty-state`, `data-table`, `count-badge`) with implemented primitives and tested styles.
3. Remove one-off inline layout from the three modules where a semantic primitive exists.
4. Use a compact list/detail pattern for Reports and Architecture.
5. Use tabbed entity lists plus a focused composer for Customer Evidence.
6. Add skeleton, empty, populated, partial-error, and permission-limited states.
7. Capture route-level visual snapshots at 1440 and 1024.

**Likely files:** `src/components/reports-view.tsx`, `architecture-view.tsx`, `customer-evidence-view.tsx`, `src/components/ui/*`, `src/app/globals.css`.

**Acceptance:** No raw inline empty content; headers/actions align consistently; all three screens pass the shared spacing/type/interaction checklist.

### F-04 — Roadmap range and filter controls are inert

**Outcome:** Month, Quarter, Year, and initiative filters change the roadmap and survive drill-down/back navigation.

**Implementation:**

1. Define a pure roadmap view model for range, visible dates, lane ordering, and bar placement.
2. Store `range`, active state, owner/team, and optional date window in URL parameters.
3. Render timeline headers and bar geometry from the selected range rather than fixed labels.
4. Implement the Active initiatives filter as a popover with selected count and clear action.
5. Preserve parameters when opening and closing project detail.
6. Add empty and no-match states without losing filter controls.

**Likely files:** roadmap section in `workspace-app.tsx`, a new feature-local roadmap application module, query parser tests, Playwright roadmap specification.

**Tests:** Pure range calculations, URL parse/serialize, filter combinations, Playwright Month→project→Back state preservation.

**Acceptance:** Every roadmap control changes visible state and has `aria-pressed`/selected semantics; URL reproduces the view.

### F-05 — Most Settings tabs are placeholders

**Outcome:** Settings navigation reflects real capabilities; the highest-value administration flows are complete.

**Implementation:**

1. Inventory existing APIs and authorization for General, Members, Teams, Workflows, Labels, Import, API/MCP, and AI.
2. Deliver vertical slices in this order: Members → Teams → Workflows → Labels → General → API/MCP → Import → AI.
3. For unavailable slices, hide behind a feature flag or render a clear Planned/Requires configuration notice without a fake Configure action.
4. Use a Linear-inspired settings pattern: stable left nav, compact section heading, grouped rows/forms, explicit save bar, permission explanation.
5. Add dirty-state protection, validation, optimistic feedback with rollback, and audit confirmation.
6. Enforce role/capability checks in UI and API.

**Likely files:** Settings implementation currently in `workspace-app.tsx`, feature modules/API routes, authorization tests.

**Acceptance:** No generic “ready to configure” placeholder remains; each visible tab has a working task or explicit noninteractive availability notice.

### F-06 — Shortcut help does not open

**Outcome:** Sidebar button and `?` open the same accessible shortcut reference.

**Implementation:**

1. Write failing tests for `open-shortcut-help` dispatch and sidebar activation.
2. Add `shortcutHelpOpen` state and handle the existing hotkey command.
3. Render a shared Dialog grouped by General, Navigation, and Issue actions.
4. Display platform-correct `Cmd`/`Ctrl` labels.
5. Prevent global shortcuts while typing, composing, or when conflicting overlays own input.
6. Restore focus to the sidebar trigger when closed from that entry point.

**Likely files:** `workspace-hotkeys.ts`, `workspace-hotkeys.test.ts`, `workspace-app.tsx`, shared Dialog.

**Acceptance:** `?` and the button open one dialog; Escape closes it; all listed shortcuts match implemented behavior.

### F-07 — Dialog focus is not contained

**Outcome:** Every modal follows one accessible interaction model.

**Implementation:**

1. Standardize on Radix Dialog using the already installed dependency.
2. Create one wrapper for title/description, close button, body, footer, initial focus, and destructive confirmation.
3. Migrate Create Issue, Search, report composers, initiative forms, WIP override, policy editor, cadence/experiment, agent launch, and demand triage.
4. Replace hand-written backdrop click handling.
5. Verify nested popovers/selects function inside dialogs.
6. Add reduced-motion support and scroll locking.

**Tests:** Extend `src/components/ui/dialog-focus.test.tsx`; add Playwright Tab/Shift+Tab/Escape/focus-return scenarios.

**Acceptance:** Background is unreachable while open; focus cycles inside; close returns to trigger; accessible title and description exist.

### F-08 — Summarize is simulated

**Outcome:** Summarize either produces a persisted/visible result or is absent.

**Implementation:**

1. Decide the product contract: generated issue digest with source references, timestamp, and regeneration.
2. Add an application service and permission/capability check; do not call providers directly from the component.
3. Render idle, generating, result, stale, error, and unavailable states in the drawer.
4. Include issue description, comments, activity, blockers, and linked evidence according to privacy policy.
5. Log/audit invocation without logging sensitive content.
6. If AI configuration is missing, replace the action with an explicit availability notice or hide it.

**Acceptance:** No success toast without visible output; failures are recoverable; generated content is clearly labeled and source-grounded.

### F-09 — Archive and Delete are permanently disabled

**Outcome:** Lifecycle actions are permission-aware, explained, and safe.

**Implementation:**

1. Define archive semantics, restoration window, delete eligibility, and retention policy.
2. Implement Archive as the default reversible action with confirmation and Undo.
3. Restrict Delete to authorized roles and already-archived issues if that matches policy.
4. Require explicit destructive confirmation that includes the issue identifier.
5. Remove inaccessible menu items when policy says they should not be discoverable; otherwise show a disabled reason.
6. Record activity/audit events and invalidate affected lists/views.

**Tests:** Authorization, archive visibility, restore, delete denial, destructive confirmation, list reconciliation.

**Acceptance:** No unexplained disabled item; archive is reversible; unauthorized deletion cannot be invoked through UI or API.

### F-10 — Empty states do not lead to recovery

**Outcome:** Every empty state explains the condition and offers the next valid action.

**Implementation:**

1. Adopt the shared `EmptyState` primitive.
2. Demand: provide “Add sample demand” in demo or explain configured intake sources; provide import/integration link where authorized.
3. Architecture: provide Extract snapshot, Ingest snapshot, or setup guidance based on capability.
4. Reports: provide Create snapshot and ensure F-01 makes it usable.
5. Evidence: provide Add customer or Add evidence based on current tab.
6. Distinguish true empty, filtered empty, loading, error, and permission states.

**Acceptance:** Every top-level empty screen has one relevant primary action or an explicit reason no action is possible.

### F-11 — Project issue titles truncate despite available space

**Outcome:** Project issue rollups prioritize readable titles while retaining status metadata.

**Implementation:**

1. Create a project-specific issue-row layout rather than reusing the dense global issue grid.
2. Allocate a flexible `minmax(240px, 1fr)` title column before fixed metadata.
3. Add visible or visually hidden column labels as appropriate.
4. Preserve full title on focus/hover and accessible name.
5. Verify long identifiers, translated text, badges, and 1024 px behavior.

**Acceptance:** Representative titles are readable at 1440; truncation only occurs when space is genuinely exhausted.

### F-12 — Non-action metrics look interactive

**Outcome:** Static metrics and drill-down metrics have distinct semantics and visual affordances.

**Implementation:**

1. Split `Metric` into a semantic static card (`article`) and interactive metric link/button.
2. Give interactive cards hover, focus, pointer, destination label, and optional arrow.
3. Remove hover lift and button semantics from static cards.
4. Ensure every interactive metric has a real destination and URL-backed filter.
5. Add component tests for rendered element and keyboard activation.

**Acceptance:** No focusable metric is a no-op; visual affordance accurately predicts behavior.

### F-13 — Last 30 days control is inert

**Outcome:** Dashboard range is either configurable or clearly static.

**Implementation:**

1. Define supported ranges (for example 7, 30, and 90 days) and backend query behavior.
2. Store the selected range in `?range=` and pass it consistently to dashboard metrics/charts.
3. Implement a compact range menu with selected state.
4. Update headings, comparisons, empty messages, and exported data to the selected range.
5. If backend support is deferred, replace the button with noninteractive “Last 30 days” metadata immediately.

**Acceptance:** The control cannot remain an inert button; selected range is reproducible by URL and reflected in data labels.

### F-14 — Metadata is too small

**Outcome:** Dense screens remain compact while operational text is comfortably legible.

**Implementation:**

1. Replace scattered pixel sizes with semantic type tokens.
2. Raise operational metadata to at least 12 px and body/row labels to 13–14 px.
3. Reserve 10–11 px for overlines, badges, and nonessential tertiary labels only.
4. Recalculate row height and column width after type changes.
5. Measure contrast for primary, secondary, tertiary, status, disabled, and sidebar text.
6. Test browser zoom at 200% and text spacing overrides.

**Acceptance:** No critical content depends on sub-12 px text; WCAG 2.2 AA contrast and reflow checks pass.

### F-15 — Agent-run polling is excessive

**Outcome:** Agent data stays fresh without request storms or hidden-tab activity.

**Implementation:**

1. Add request-count instrumentation to reproduce exact polling behavior.
2. Poll only while at least one run is active; stop when all runs reach terminal states.
3. Pause when the document is hidden or the drawer/panel is closed.
4. Prevent duplicate intervals across remounts and React development behavior.
5. Use exponential backoff after failures and a single refresh after mutations.
6. Evaluate Supabase Realtime/server events before expanding polling.

**Likely file:** `src/components/agent-run-panel.tsx`.

**Tests:** Fake-timer component tests and Playwright request counting for idle, active, hidden, and closed states.

**Acceptance:** Idle panels issue no recurring requests; active polling follows the documented interval; cleanup is immediate.

### F-16 — Development console is dominated by CSP errors

**Outcome:** Local UI QA has a clean signal while production CSP remains strict.

**Implementation:**

1. Separate development and production CSP generation without weakening production.
2. Document why any development-only `unsafe-eval` allowance is required and scope it narrowly.
3. Verify production build emits the strict policy and runs without inline-style violations from application code.
4. Add favicon and verify static asset paths.
5. Make E2E fail on unexpected console errors and request failures, with an explicit allowlist only for unavoidable tooling noise.
6. Run the authoritative visual audit against `next build && next start` in CI.

**Likely files:** middleware/proxy security-header implementation, security-header tests, app metadata/static assets, Playwright config.

**Acceptance:** Production has no CSP regression; local/CI audit output contains no unexplained console error; favicon returns 200.

## 6. Cross-cutting audited UX friction plan

The audit also identified systemic concerns beyond individual findings. Address them through these rules:

| Friction | Remediation rule |
| --- | --- |
| Working and non-working actions look alike | Add explicit availability variants; prohibit no-op handlers and simulated success. |
| No shared availability language | Use `AvailabilityNotice` with Permission, Configuration, Demo, Planned, and Destructive variants. |
| Empty states are terminal | Require one next action or a documented reason no action is possible. |
| Advanced modules feel separate | Migrate them to shared page/list/detail/form primitives before adding visual flourishes. |
| Settings overpromises | Show only complete or explicitly gated destinations. |
| Issue columns are inferred | Add headers, display configuration, and accessible descriptions. |
| Board overflow is hard to discover | Add edge fade, state count, horizontal controls, and keyboard scrolling. |
| Context can be lost | Preserve filters, range, selected entity, and return location in URL state. |

## 7. Missing-functionality backlog mapping

| Audit backlog | Planned destination |
| --- | --- |
| Archive/delete | F-09 work package |
| Real summarization | F-08 work package |
| Shortcut overlay | F-06 work package |
| Issue assignee/team/project/label editing | Follow-up core issue property phase after Phase 2 primitives |
| Visible list headers and configurable fields | F-11 plus DataList work in Phase 2 |
| Saved-view naming/ownership/rename/delete | Dedicated vertical slice in Phase 3 |
| Roadmap scale and filters | F-04 work package |
| Initiative/project property completeness | Planning follow-up after F-04 |
| Settings administration | F-05 work package |
| Architecture extraction/ingestion | F-10 work package plus architecture vertical slice |
| Advanced demo fixtures | F-10 work package |
| Report lifecycle | F-01 work package |
| Shared async states | F-03 component foundation |

## 8. Test and verification strategy

### 8.1 TDD rules

- Behavioral defects start with the smallest failing unit/component test.
- Public workflow fixes add a Playwright regression scenario.
- Visual changes update intentional snapshots only after review.
- Do not assert implementation details when user-observable behavior can be asserted.

### 8.2 Required checks per pull request

1. Formatting and lint with zero warnings.
2. Typecheck.
3. Affected unit/component tests.
4. Relevant Playwright route/workflow tests.
5. Accessibility scan plus keyboard scenario for changed overlays/menus/forms.
6. Visual snapshots at 1440 and 1024 for changed screens.
7. Console/network failure assertion.
8. Production build for CSP, routing, and styling changes.
9. Manual review against the Linear-inspired contract and Curve brand constraints.

### 8.3 Evidence packet

For each remediated finding, store:

- Before/after screenshot.
- Route, viewport, test ID, and commit revision.
- Accessibility snapshot.
- Console errors and failed network requests.
- Acceptance-criterion checklist.
- Known limitations or follow-up issue.

## 9. Pull request slicing

Keep changes reviewable and independently releasable:

1. `fix(dates): preserve date-only values across timezones` — F-02.
2. `fix(reports): surface newly created snapshots` — F-01.
3. `fix(shortcuts): add accessible shortcut reference` — F-06/F-07 primitive start.
4. `feat(roadmap): implement URL-backed range and filters` — F-04/F-13 where shared.
5. `refactor(ui): add dialog menu empty-state and metric primitives` — F-07/F-10/F-12.
6. `fix(issues): implement truthful lifecycle and summary states` — F-08/F-09.
7. `feat(settings): implement members teams and workflows` — first F-05 vertical slices.
8. `refactor(reports): migrate to Linear-inspired list-detail layout` — F-03 Reports.
9. `refactor(architecture): migrate to evidence list-detail layout` — F-03/F-10 Architecture.
10. `refactor(evidence): migrate customer evidence workspace` — F-03 Evidence.
11. `fix(projects): improve issue rollup readability` — F-11.
12. `refactor(ui): standardize typography and density` — F-14.
13. `perf(agent): poll only active visible runs` — F-15.
14. `chore(dev): separate development and production CSP diagnostics` — F-16.

Do not combine broad visual migration with correctness fixes in one PR unless the correctness fix depends on the new primitive.

## 10. Definition of done

A finding can be marked complete only when:

- Its acceptance criteria pass.
- The relevant route is covered in Playwright.
- Loading, success, empty, error, disabled, and permission states are handled where applicable.
- Keyboard, focus, and accessible-name behavior has been verified.
- The implementation follows the Linear-inspired contract without copying protected assets or branding.
- The final diff contains no unrelated formatting, dependency, schema, or configuration changes.
- Documentation and the audit matrix are updated with resolution evidence.

## 11. Risks and controls

| Risk | Control |
| --- | --- |
| A “Linear redesign” becomes a wholesale rewrite | Migrate shared primitives incrementally and preserve working domain flows. |
| Visual similarity erases Curve identity | Keep Curve color, brand, terminology, and domain components; borrow patterns, not assets. |
| Dense UI harms accessibility | Pair density with readable type, focus visibility, keyboard parity, and semantic structure. |
| Placeholder removal hides planned work | Track planned capabilities in backlog/roadmap, not as active-looking product controls. |
| Parallel changes conflict in `workspace-app.tsx` | Extract feature components before large migrations and keep PRs narrow. |
| Demo fixes diverge from production | Run the same application service contracts against demo and Postgres adapters. |
| CSP is weakened to silence development errors | Apply environment-specific policy and assert strict production headers in tests. |

## 12. Final product review checklist

- [ ] Core shell resembles the reference's compact, command-oriented ergonomics while remaining recognizably Curve.
- [ ] Every route has designed loading, empty, error, and populated states.
- [ ] Lists favor readable titles and subtle separators over oversized cards.
- [ ] Properties and secondary actions use consistent menus/panels.
- [ ] Search, shortcuts, and navigation work entirely from the keyboard.
- [ ] Settings uses a stable navigation and grouped form pattern.
- [ ] Reports, Architecture, and Evidence are visually indistinguishable in maturity from Issues.
- [ ] All F-01–F-16 findings have linked tests and evidence.
- [ ] No no-op, fake-success, or unexplained disabled control remains.
- [ ] Date, persistence, polling, CSP, and accessibility regressions are covered in CI.
