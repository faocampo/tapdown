# Curve UX/UI audit

> Implementation roadmap: [`UX-UI-REMEDIATION-PLAN.md`](./UX-UI-REMEDIATION-PLAN.md), including the Linear-inspired interface contract based on [the supplied SaaSUI reference](https://www.saasui.design/application/linear).

**Methodology:** Heuristic UX review plus task-based Playwright UAT  
**Audit date:** 2026-07-23  
**Environment:** `CURVE_DEMO_MODE=true`, `KANBAN_PERSISTENCE_MODE=demo`, Next.js development server  
**Viewport:** Desktop Chrome, 1440 × 1000  
**Scope:** Every visible workspace destination, detail state, settings tab, major overlay, and representative mutation flow

## Executive summary

Curve already has a credible foundation for a desktop product-delivery workspace. The shell, My Work, Issues, Initiatives, Roadmap, Dashboard, and project/initiative detail views share a restrained visual language, clear hierarchy, and useful information density. Issue creation, issue editing, comments, quick-filter drill-down, URL-backed view state, sidebar collapse, and detail navigation were generally understandable and responsive.

The experience is not yet top-notch because the product surface is split between a polished core and several unfinished modules. Reports, Architecture, and Customer Evidence render like unstyled internal tools; most Settings destinations are placeholders; several prominent controls do nothing; report creation succeeds at the API but does not appear in the UI; and date-only values can display one day early. These gaps reduce trust because implemented, placeholder, and unavailable actions look similar.

### Overall assessment

| Pillar | Grade | Assessment |
| --- | ---: | --- |
| Visual hierarchy | 3/4 | Strong in core screens; weak or absent in Reports, Architecture, and Evidence. |
| Layout and responsiveness | 3/4 | Core desktop layouts use space well; some nested rows truncate despite ample width. |
| Typography and legibility | 2/4 | Consistent type system, but extensive 9–11 px metadata is unnecessarily difficult to scan. |
| Consistency and polish | 2/4 | Shared shell is cohesive; newer modules do not consistently use the same components/styles. |
| Interaction and feedback | 2/4 | Core issue flows work, but inert and simulated actions undermine predictability. |
| Accessibility | 2/4 | Good semantic landmarks and many accessible names; dialog focus containment and menu behavior need work. |

**Overall: 2.3/4 — promising core, material completion and consistency work required.**

## Highest-priority findings

| ID | Severity | Category | Finding |
| --- | --- | --- | --- |
| F-01 | Critical | Non-working | A report snapshot returns `201`, but Reports remains in “No report snapshots.” |
| F-02 | High | Non-working | Date-only values shift one day earlier after save in a negative-UTC timezone. |
| F-03 | High | UI design | Reports, Architecture, and Customer Evidence lack the layout/polish of the core product. |
| F-04 | High | Non-working | Roadmap range and filter controls are inert. |
| F-05 | High | Missing | Eight Settings destinations contain generic placeholder copy rather than management functionality. |
| F-06 | High | Non-working | Keyboard shortcut help is exposed by button and `?` command but never opens. |
| F-07 | High | Accessibility | Custom dialogs do not contain focus or restore it consistently. |
| F-08 | Medium | Missing | “Summarize” reports success without generating or displaying a summary. |
| F-09 | Medium | Missing | Archive and Delete are permanently disabled with no explanation. |
| F-10 | Medium | UX friction | Empty Demand and Architecture screens offer no in-context next action. |

## Detailed findings

### F-01 — Created reports do not appear

- **Severity:** Critical
- **Route:** `/w/curve/reports`
- **Category:** Non-working component
- **Reproduction:**
  1. Open Reports.
  2. Select **Create snapshot**.
  3. Keep Executive audience and confirm.
  4. Observe `POST /api/v1/reports` return `201`, followed by `GET /api/v1/reports` and the delivery request.
  5. Observe that the page still says **No report snapshots**; manual Refresh does not reveal the report.
- **Expected:** The new frozen snapshot becomes selected and its review, narrative, approval, and delivery UI appears.
- **Actual:** The success path is invisible, preventing all downstream report workflows.
- **Impact:** Users cannot trust whether the operation completed and cannot continue the report lifecycle.
- **Recommendation:** Make demo persistence shared across POST/GET runtime boundaries, verify the refreshed response includes the new record, and add an end-to-end assertion that the created dataset version becomes visible.
- **Source:** `src/components/reports-view.tsx:51-81`.

### F-02 — Date-only values display one day early

- **Severity:** High
- **Route:** `/w/curve/issues?selected=…`
- **Category:** Non-working component / data correctness
- **Reproduction:**
  1. Create an issue and open Edit.
  2. Set Due date to `2026-08-15`.
  3. Save.
  4. The issue row displays **Aug 14**.
- **Expected:** A date-only field remains Aug 15 in every timezone.
- **Actual:** `new Date("2026-08-15")` is interpreted at UTC midnight and formatted in local time.
- **Impact:** Due dates, targets, and roadmap dates can communicate the wrong commitment date.
- **Recommendation:** Parse date-only strings as calendar dates rather than instants, or format them with `timeZone: "UTC"`. Add regression coverage in a negative-UTC timezone.
- **Source:** `src/lib/utils.ts:8-10`.

### F-03 — Newer modules are visually unintegrated

- **Severity:** High
- **Routes:** `/w/curve/reports`, `/w/curve/architecture`, `/w/curve/evidence`
- **Category:** UI design
- **Observed:**
  - Empty-state icons and copy sit inline rather than in a designed panel.
  - Reports places heading actions against the far viewport edge and renders empty content as a single text line.
  - Architecture has no styled empty-state container or clear action hierarchy.
  - Customer Evidence presents dense form controls without the spacing, panel hierarchy, and scanning rhythm of Issues or Dashboard.
  - Shared classes such as `empty-state`, `data-table`, and `count-badge` are used but have no definitions in `globals.css`.
- **Impact:** These screens look unfinished and lower confidence in otherwise sophisticated capabilities.
- **Recommendation:** Create shared `EmptyState`, `DataTable`, `CountBadge`, split-pane, and form-section primitives. Apply the same page width, panel, spacing, heading, and action patterns used by core screens. Eliminate ad hoc inline layout where a reusable component is appropriate.
- **Source:** `src/components/reports-view.tsx:106-109`, `src/components/architecture-view.tsx:124-128`, `src/app/globals.css` (missing class definitions).

### F-04 — Roadmap range and filter controls do nothing

- **Severity:** High
- **Route:** `/w/curve/roadmap`
- **Category:** Non-working component
- **Reproduction:** Select **Month**, **Year**, or **Active initiatives**.
- **Expected:** Timeline scale, labels, and bar positions update; the filter opens or changes the visible initiatives.
- **Actual:** No state, URL, or visual result changes.
- **Impact:** The primary planning surface advertises controls that cannot be used.
- **Recommendation:** Implement URL-backed range/filter state and preserve it when opening/closing project detail. Until implemented, remove the controls or visibly label them as unavailable.
- **Source:** `src/components/workspace-app.tsx:448-450`.

### F-05 — Most Settings tabs are placeholders

- **Severity:** High
- **Route:** `/w/curve/settings`
- **Category:** Missing functionality
- **Affected:** General, Members, Teams, Workflows, Labels, Import center, API & MCP, AI assistant.
- **Observed:** Each tab shows generic “ready to configure” copy and a Configure button rather than actual settings.
- **Impact:** Navigation implies a complete administration product while only Integrations and Agent execution expose substantive content.
- **Recommendation:** Prioritize Members, Teams, and Workflows because they support the core issue model. Hide unavailable destinations behind feature flags or mark them clearly as planned. Do not use an active-looking Configure button for a placeholder.

### F-06 — Shortcut help has two dead entry points

- **Severity:** High
- **Scope:** Workspace shell
- **Category:** Non-working component
- **Reproduction:**
  1. Select **Keyboard shortcuts** in the sidebar; nothing opens.
  2. Press `?`; `resolveWorkspaceHotkey` returns `open-shortcut-help`, but `WorkspaceApp` never handles that command.
- **Expected:** A shortcut reference dialog opens with Create, Search, Issues, Roadmap, and close commands.
- **Impact:** Keyboard-first operation is a documented product principle, but discovery is broken.
- **Recommendation:** Add one shared shortcut-help dialog and connect both triggers. Include focus containment, Escape close, and focus restoration.
- **Source:** `src/components/workspace-hotkeys.ts:23-37`, `src/components/workspace-app.tsx:177-188,349`.

### F-07 — Dialog focus is not contained

- **Severity:** High
- **Scope:** Create issue, search, report composer, Kanban dialogs, initiative forms
- **Category:** UX friction / accessibility
- **Observed:** Custom `role="dialog"` overlays set initial focus in some cases but do not consistently trap focus, mark the background inert, or restore focus to the opener.
- **Expected:** Tab and Shift+Tab cycle within the active modal; closing returns focus to its trigger.
- **Impact:** Keyboard and assistive-technology users can move into obscured background controls and lose context.
- **Recommendation:** Use the existing Radix Dialog dependency or a shared accessible dialog primitive instead of bespoke overlays.

### F-08 — Summarize is simulated

- **Severity:** Medium
- **Scope:** Issue drawer
- **Category:** Missing functionality
- **Reproduction:** Select **Summarize**.
- **Expected:** A generated summary appears with loading, error, provenance, and regeneration states.
- **Actual:** A toast says “AI summary generated,” but no summary is generated or displayed.
- **Impact:** False success feedback damages trust in AI features.
- **Recommendation:** Implement the complete result state or remove the action. Never announce completion for a no-op.
- **Source:** `src/components/workspace-app.tsx:670`.

### F-09 — Archive and Delete are unexplained dead ends

- **Severity:** Medium
- **Scope:** Issue drawer → More actions
- **Category:** Missing functionality
- **Observed:** Both actions are permanently disabled and provide no reason or permission explanation.
- **Impact:** Users cannot tell whether the limitation is role-based, state-based, or unfinished.
- **Recommendation:** Implement Archive first with confirmation and undo. Hide Delete unless authorized; when disabled, provide a visible reason or tooltip.
- **Source:** `src/components/workspace-app.tsx:670`.

### F-10 — Empty states do not lead to recovery

- **Severity:** Medium
- **Routes:** Demand, Architecture, Reports
- **Category:** UX friction / missing functionality
- **Observed:**
  - Demand displays zero items across all status tabs but offers no way to ingest or simulate a request.
  - Architecture tells users to run an extractor or ingest a snapshot without offering either action or documentation link.
  - Reports offers a next action, but it currently fails to surface the created result (F-01).
- **Recommendation:** Every empty state should explain why it is empty and provide the next valid action. In demo mode, offer deterministic sample data so reviewers can inspect the complete workflow.

### F-11 — Project issue titles truncate despite available space

- **Severity:** Medium
- **Route:** `/w/curve/roadmap?project=p1`
- **Category:** UI design / UX friction
- **Observed:** Linked issue titles render as “Create the n…” and “Add keyboar…” while most of the panel width is unused.
- **Impact:** Users cannot scan project scope and must open each issue to identify it.
- **Recommendation:** Define a project-detail row grid rather than reusing the dense issue-list grid. Give title the flexible column and keep metadata compact.

### F-12 — Non-action metrics look interactive

- **Severity:** Medium
- **Routes:** My Work, Dashboard, initiative detail
- **Category:** UX friction
- **Observed:** `Metric` always renders a `<button>`, even when no `onClick` is supplied. Completed and some detail metrics therefore look and behave like drill-down cards but do nothing.
- **Recommendation:** Render noninteractive metrics as `<article>`; reserve hover lift, pointer cursor, button semantics, and focus treatment for drill-down metrics.
- **Source:** `src/components/workspace-app.tsx:373-390`.

### F-13 — Date range control is inert

- **Severity:** Medium
- **Routes:** My Work and Dashboard
- **Category:** Non-working component
- **Observed:** **Last 30 days** is styled as an action but has no handler. Metrics and chart wording imply a range that cannot be changed.
- **Recommendation:** Implement a range menu with URL-backed state or render a noninteractive caption until alternate ranges exist.
- **Source:** `src/components/workspace-app.tsx:370-371`.

### F-14 — Metadata is too small for sustained use

- **Severity:** Medium
- **Scope:** Product-wide
- **Category:** UI design / accessibility
- **Observed:** Labels, chart axes, roadmap metadata, activity entries, timestamps, and policy metadata frequently use 9–11 px text.
- **Impact:** The interface feels crisp at first glance but becomes tiring to scan, particularly on lower-density displays or for users with reduced vision.
- **Recommendation:** Establish a 12 px minimum for secondary metadata and 13–14 px for operational content. Keep 10 px only for exceptional overlines or compact decorative labels. Re-check contrast of `--faint` text at each size.
- **Source:** `src/app/globals.css:48-54,63,69,83,93,103-108` and flow styles later in the file.

### F-15 — Issue drawer generates excessive agent-run polling

- **Severity:** Medium
- **Scope:** Issue drawer
- **Category:** Performance / UX quality
- **Observed:** While the created issue drawer was open, the browser repeatedly requested `/api/v1/issues/{id}/agent-runs`, often multiple times per second.
- **Impact:** Avoidable backend load, noisy diagnostics, and potential battery/network cost.
- **Recommendation:** Confirm effect dependencies, use one controlled polling interval with visibility awareness, stop polling when the drawer closes, and prefer realtime invalidation where available.

### F-16 — Development console is dominated by CSP errors

- **Severity:** Low for production, Medium for developer experience
- **Scope:** Every route in development
- **Category:** Observability
- **Observed:** Each navigation produced roughly 18 console errors because strict CSP blocks Next.js development `eval()` and devtools inline styles; `favicon.ico` also returned 404 during the initial baseline.
- **Impact:** Real client-side errors are difficult to distinguish from expected development noise, weakening QA signal.
- **Recommendation:** Provide a development-only CSP compatible with Next dev tooling while keeping production strict, or run authoritative UI audits against a production build. Add the favicon.

## UX friction and confusing operations

1. **Action credibility is inconsistent.** Working controls, no-op controls, simulated success, and permanently disabled actions share the same visual treatment.
2. **The product lacks an availability language.** There is no consistent “coming soon,” “requires configuration,” “permission required,” or “not available in demo” treatment.
3. **Empty states are often terminal.** Demand and Architecture explain little about how data arrives and offer no immediate recovery.
4. **Core and advanced surfaces feel like different products.** Issues and Dashboard are composed and legible; Reports/Architecture/Evidence expose raw implementation structure.
5. **Context is preserved well in issue/project details**, but roadmap scale/filter context cannot exist because those controls are not implemented.
6. **Settings information architecture is premature.** Ten destinations create expectations far beyond the currently implemented administration surface.
7. **Dense data rows lack visible column headers.** Users must infer the meaning of state, label, priority, assignees, and date from iconography and position.
8. **Board horizontal discovery is weak.** Columns overflow horizontally, but the existence and extent of off-screen states are not obvious.

## Missing functionality inventory

### Core work management

- Issue archive and authorized deletion.
- Real issue summarization with a visible output.
- Shortcut reference overlay.
- Editable assignees, team, project, and labels from the issue drawer.
- Clear column headers and user-configurable visible fields in the issue list.
- A complete saved-view lifecycle with naming, ownership, rename, and delete states.

### Planning

- Functional roadmap Month/Quarter/Year scale.
- Active-initiative and additional roadmap filters.
- Initiative/project creation and edit coverage across all displayed properties.
- Better project issue rollup controls and non-truncated titles.

### Administration

- General workspace settings.
- Member invitation, role management, suspension/removal.
- Team CRUD and membership.
- Workflow/state editor and transition rules.
- Label CRUD.
- Import center execution/history.
- API token and MCP management.
- AI assistant configuration.

### Advanced modules

- In-product architecture extraction/ingestion.
- Demo fixtures for Demand, Architecture, Reports, and Evidence.
- Reliable report snapshot refresh and the resulting approval/delivery lifecycle.
- Consistent designed empty, loading, error, and success states.

## Positive findings

- The login screen is focused, balanced, and visually confident.
- The workspace shell has a clear information architecture and strong active-state treatment.
- Sidebar collapse works and materially improves horizontal space.
- My Work and Dashboard communicate priorities with low cognitive overhead.
- Metric-card drill-down for Assigned, Blocked, and Overdue preserves intent in URL filters.
- Issue creation opens the created issue immediately, enabling a natural continue-editing flow.
- Issue title, description, priority, and due-date editing provides understandable save/cancel states.
- Comments can be created and expose an author-scoped Edit affordance.
- Issue detail preserves list context in a drawer and restores URL state.
- Initiatives and Roadmap provide understandable drill-down into detail views.
- Initiative detail includes an actual edit state and a clear back action.
- Project detail combines status, linked work, and update composition in one context.
- Kanban tabs preserve the selected team/view in URL parameters.
- Semantic landmarks, accessible names, live status messages, and keyboard opening of issue rows are present across much of the core UI.

## Screen coverage matrix

| Surface | States exercised | Result |
| --- | --- | --- |
| Root | Redirect to demo workspace | Pass |
| Login | Configured email/password form | Pass; visually strong |
| Workspace shell | Navigation, switcher, search trigger, notifications, collapse, shortcuts | Collapse works; shortcut help fails |
| My Work | Metrics, charts, projects, active issues, drill-down | Core pass; date-range control inert |
| Issues | List, board, query, quick filters, filter/display controls, saved views, selection | Core rendering pass |
| Issue workflow | Create, drawer, edit, priority, due date, comment, overflow | Create/edit/comment pass; date defect and missing actions found |
| Initiatives | Directory, create dialog, detail, edit state, back | Pass |
| Demand | New/accepted/deferred/declined empty states | Empty; no meaningful demo workflow available |
| Roadmap | Timeline, project drill-down, project detail, update form | Detail pass; scale/filter fail |
| Dashboard | Metrics, priority, throughput, project drill-down | Pass; non-action cards and range affordance confusing |
| Kanban Flow | Board, analytics, policy, reviews/experiments, team selector | Loads; advanced visual density and empty-chart presentation need polish |
| Architecture | Empty state and refresh | Loads; no in-product extraction and weak styling |
| Reports | Empty, create modal, successful POST, refresh | Critical failure: created report absent |
| Customer Evidence | Customers, requests, evidence composer surface | Loads; weak layout integration and no demo data |
| Settings | All 10 tabs; Integrations and Agent execution data states | 8 tabs are placeholders |
| Initiative detail | Metrics, projects, Edit, Back | Pass |
| Project detail | Metrics, issues, update composer, Back | Pass with title truncation |
| Overlays | Create issue, search, issue drawer, create initiative, create report, menus/popovers | Functional coverage varies; shared focus behavior incomplete |

## Recommended delivery sequence

### P0 — Restore correctness and trust

1. Fix date-only parsing/formatting and add timezone regression tests.
2. Fix report demo persistence/UI refresh and add a complete Playwright report lifecycle test.
3. Replace simulated success on Summarize with real behavior or remove it.
4. Remove, implement, or explicitly label every inert control.

### P1 — Complete advertised primary workflows

1. Implement roadmap scale/filter behavior.
2. Implement shortcut-help overlay and keyboard focus behavior.
3. Complete the highest-value Settings modules: Members, Teams, Workflows.
4. Give Demand, Architecture, Reports, and Evidence deterministic demo fixtures.

### P2 — Unify the product visually

1. Build reusable empty/loading/error state components.
2. Build shared data-table, count-badge, split-pane, modal, and form-section primitives.
3. Bring Reports, Architecture, and Evidence onto the core page/panel spacing system.
4. Increase operational text sizes and verify contrast.
5. Correct project-detail issue row allocation and add visible issue-list headers.

### P3 — Accessibility and resilience

1. Replace custom dialogs with the existing Radix primitive and test focus containment/restoration.
2. Implement full keyboard interaction for custom menus and context menus.
3. Add Playwright keyboard-only scenarios for create, search, issue edit, filter, and close flows.
4. Add visual regression snapshots for every top-level route and empty/error state.
5. Reduce issue drawer polling and make loading/error states explicit.

## Suggested acceptance bar for “top-notch”

- Every visible control either works, explains why it is unavailable, or is not rendered.
- No mutation reports success without a visible, persisted result.
- Date-only values remain stable across timezones.
- Every top-level screen uses the same page, panel, typography, empty-state, and feedback language.
- All dialogs contain focus, close with Escape, and restore focus.
- All primary workflows are executable in demo mode without external credentials.
- Core body text is comfortably readable and status is never conveyed by color alone.
- Playwright captures a screenshot, accessibility snapshot, console errors, and failed requests for every route in CI.

## Audit limitations

- The requested scope was desktop only; mobile and the documented 1024 px minimum were not evaluated.
- External deliveries, third-party integrations, and real authentication were not executed because the audit used demo mode.
- Strict development CSP generated Next.js devtool errors. Findings tied to app behavior were separated from this known development noise.
- The working tree contained pre-existing edits to `src/components/workspace-app.tsx`; this audit did not modify production code.
