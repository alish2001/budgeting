# AGENTS.md - Oversight - Budget Planner Project Guide

This document provides comprehensive information for AI agents, developers, and contributors working on the Oversight - Budget Planner application.

## 📋 Project Overview

**Oversight - Budget Planner** is a modern, interactive web application that helps users manage their finances with **fully customizable budget categories**. New plans start from the familiar **50/30/20 starter template** (Needs / Wants / Savings), but users can add, rename, reorder, delete, and re-target categories, and move budget line items between them (including a drag-and-drop "Unassigned" lane).

The application provides real-time visualization, income tracking, and detailed breakdowns to help users understand their spending patterns and stay within their own targets.

### Key Features

- **The answer first**: the dashboard opens on what you spend a month (or a year), with income, saving and what's left over beside it
- **Quick entry**: type `Groceries 550`, press Enter, repeat. Amounts accept sums and periods (`45+10`, `1200/yr`, `biweekly`)
- **Live editing**: open a row to edit it inline with a field or slider; every figure follows as you go
- **Five views** (`?view=`): **Overview** (what really happened, and net worth), **Plan** (editable sheet), **Flow** (income → categories → items), **Future** (net worth projection from the next months to 30 years, what-if slider, milestones), **Lab** (try a purchase, loan, home, raise or company stock on the plan)
- **Pay before tax** (Canada): enter a salary, province and RRSP match; the plan gets take-home pay and counts both RRSP contributions as saving
- **Debts** (optional): balance, interest and how it’s repaid (monthly, each statement, interest plus extras, all at once) give a payoff date and count against net worth
- **Overview** (`?view=overview&range=2026-12`, was Transactions; old links still work): what was spent against the plan and net worth, sharing one graph (`overview-hero.tsx`), then every transaction, newest first or by category (`list=category`). Import bank CSVs or type purchases. Never shared. `/` still opens Plan
- **Planned or actual**: Flow shows the plan, or what was really spent on any dates, as streams, bubbles or categories at any level of detail
- **Your year** (`/wrapped`), opened from the palette or the end of Future: your own purchases played back as a full-screen story, with a picture to save
- **Lunch Money import** (`Cmd/Ctrl+K`): paste an API key to bring in balances as assets and debts, transactions, and a plan with the same categories and typical amounts. With an account, the key can be saved to stay in sync
- **Connected banks** (with an account, where Plaid is set up): balances and transactions straight from a bank, kept up to date
- **Assistant** (with an account, once it’s switched on for you): a floating eye that answers questions and does things on the page while you watch, by typing, dictating or talking. Takes attached CSVs, PDFs and photos
- **Assets** (optional): what you own, by type, each growing or losing value at its own rate; with debts they make up net worth
- **Undo/redo** for every change to the current plan, plus downloadable backups
- **Sharing**: a link that opens as a read-only view; the plan travels in the URL fragment and never reaches the server. A Lab simulation can be shared by itself, and opens as a Lab to look around in
- **Keyboard first**: `Cmd/Ctrl+K` palette (also a calculator and quick add), arrow keys between rows, single-key shortcuts (`?` lists them)
- **Custom categories** with nested subcategories, optional targets, drag and drop, and an Unassigned lane
- **One plan** for now, titled “<first name>’s life” or “Your plan” (`usePlanTitle`), and a **sample plan** to explore, two design languages (Delight / Cyberpunk) in light and dark
- **First-visit tour**: tips that point at the real controls, never block the page, and move on as you do each step; Esc skips it, the ⋯ menu brings it back
- **Local first**: everything lives in localStorage, and in your account too if the site has a database and you sign in; Vercel Analytics receives URLs with shared plans removed

## 🛠 Tech Stack

### Core Framework & Runtime

- **Next.js 16.5.3** (App Router, Turbopack)
- **React 19.3.1** with React DOM 19.3.1
- **Bun 1.5.0** (Runtime & Package Manager)
- **TypeScript 6.0.3**

### Styling & UI

- **Tailwind CSS v4.3.5** (with PostCSS)
- **ShadCN/UI** (New York style) - Component library
- **Radix UI** - Accessible primitives:
  - `@radix-ui/react-dialog`
  - `@radix-ui/react-dropdown-menu`
  - `@radix-ui/react-label`
  - `@radix-ui/react-slider`
  - `@radix-ui/react-slot`
  - `@radix-ui/react-visually-hidden`
- **Framer Motion 15.0.3** - Animations
- **Lucide React 1.96.0** - Icons

### Data Visualization

- Hand-built SVG (`flow-diagram.tsx`, `value-chart.tsx`) and transform-only bars; no charting library
- **@number-flow/react** - Rolling digits for amounts
- **@floating-ui/react-dom** - Places the tour's tips

### State Management

- **React Context API** with `useReducer`
- **localStorage** for persistence

### Theme Management

- **next-themes 0.4.6** - Theme switching
- **Custom design-language context** (`src/lib/design-language-context.tsx`) - Delight/Cyberpunk switching + persistence
- **cmdk 1.1.1** - Command palette surface for theme/design picker actions

### Utilities

- **clsx 2.1.1** - Conditional classnames
- **tailwind-merge 3.7.3** - Tailwind class merging
- **class-variance-authority 0.7.1** - Component variants
- **pako 3.0.3** - Gzip compression for budget sharing

### Development Tools

- **ESLint 9.39.5** with `eslint-config-next`
- **tw-animate-css 1.5.0** - Tailwind animations

### Deployment & Monitoring

- **Vercel** (configured in `vercel.json`)
- **Vercel Analytics 2.0.1** - Web analytics tracking
- **Vercel Speed Insights 2.1.1** - Performance monitoring

## 📁 Project Structure

```
oversight/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── layout.tsx          # Root layout with ThemeProvider + DesignLanguageProvider
│   │   ├── page.tsx            # Main dashboard page
│   │   └── globals.css         # Global styles, token system, design-language overrides
│   ├── components/
│   │   ├── ui/                    # ShadCN UI primitives
│   │   ├── dashboard/             # Everything on `/`
│   │   │   ├── dashboard.tsx      # Shell: views, dialogs, global shortcuts
│   │   │   ├── top-bar.tsx, mobile-nav.tsx
│   │   │   ├── plan-view.tsx      # Hero + allocation bar + grid
│   │   │   ├── plan-hero.tsx, allocation-bar.tsx
│   │   │   ├── plan-grid.tsx      # The stack of sections, drag and drop
│   │   │   ├── income-section.tsx # Income on one line
│   │   │   ├── plan-section.tsx, plan-order.tsx, reveal.tsx  # Columns, headings and folding; what comes first
│   │   │   ├── category-section.tsx, ledger-row.tsx, quick-entry.tsx
│   │   │   ├── overview-view.tsx, overview-hero.tsx, entry-list.tsx, branch-list.tsx, transaction-row.tsx, bank-dialog.tsx  # Overview and its CSV import
│   │   │   ├── lens-explorer.tsx, lens-bubbles.tsx, lens-flow.tsx, lens-categories.tsx, lens-tagging.tsx  # The looks inside Flow, and describing shops with AI
│   │   │   ├── range-picker.tsx   # Which dates to look at, shared by every page about purchases
│   │   │   ├── lunch-money-dialog.tsx  # Key, live progress, then a review before anything changes
│   │   │   ├── lunch-money-connection.tsx  # A saved key: last sync, “Sync now”, replacing and removing it
│   │   │   ├── flow-view.tsx, flow-diagram.tsx
│   │   │   ├── future-view.tsx, future-field.tsx, net-worth-breakdown.tsx  # The path through the years (canvas), then today’s net worth
│   │   │   ├── logo-mark.tsx, ring-menu.tsx, ring-canvas.tsx  # The O in the top bar, and the full-screen menu it grows into
│   │   │   ├── lab-view.tsx, lab-board.tsx, value-chart.tsx, lab-start.tsx, lab-kind-menu.tsx, lab-visuals.tsx, scenario-editor.tsx, lab-fields.tsx
│   │   │   ├── lab-flow.tsx, lab-flow-inputs.tsx, lab-paths.tsx  # Full-screen first run of a scenario
│   │   │   ├── dissolve-text.tsx, simulation-field.tsx  # Lab’s headline and animated backdrop (canvas; a still frame with reduced motion)
│   │   │   ├── shared-plan-view.tsx, shared-lab-view.tsx  # What a share link opens
│   │   │   ├── *-dialog.tsx       # add, share, import, plans, targets, shortcuts, delete-category
│   │   │   ├── pay-dialog.tsx, debt-dialog.tsx, debt-section.tsx, asset-dialog.tsx, asset-section.tsx  # Opened through `useDetailDialogs()`
│   │   │   ├── tour.tsx           # First-visit tips, anchored by `data-tour` attributes
│   │   │   ├── toaster.tsx        # Notices with Undo, storage-failure warning
│   │   │   └── money.tsx, segmented.tsx
│   │   ├── assistant/             # The eye, its chat, and what it shows on the page
│   │   ├── command-palette/       # Cmd/Ctrl+K (dashboard only)
│   │   ├── boot-shell.tsx         # Outline sent with the page, shown until the app loads
│   │   ├── telemetry.tsx          # Analytics with shared plans stripped from URLs
│   │   └── theme-provider.tsx
│   ├── lib/
│   │   ├── budget-context.tsx     # Global state, undo history, persistence
│   │   ├── budget-plan.ts         # Pure plan helpers and selectors
│   │   ├── budget-normalize.ts    # Validates anything read from storage, links or backups
│   │   ├── budget-serialization.ts # Encode/decode for sharing
│   │   ├── money-input.ts         # parseAmount, parseQuickEntry
│   │   ├── projection.ts          # Net worth maths
│   │   ├── canada-tax.ts, pay.ts  # Yearly tax tables; salary → take-home and RRSP lines
│   │   ├── loan.ts, debt.ts       # Payoff maths; the plan’s debts
│   │   ├── loan-history.ts        # What a loan really stood at, day by day
│   │   ├── spending.ts, bank-csv.ts # Purchases against the plan; reading bank files
│   │   ├── lens.ts, lens-layout.ts, lens-prompt.ts, lens-sample.ts # Purchases as a tree; use-morph.ts animates it
│   │   ├── assistant/             # What the assistant reads, its tools, and how they drive the page
│   │   ├── usual-month.ts         # This month between how low and high months usually go
│   │   ├── transfers.ts           # Moves between your own accounts: pairing, linking and showing them
│   │   ├── spending-tags.ts, tagged-file.ts # What an AI or a person said about shops and purchases; reading it from a file
│   │   ├── banks.ts, banks-sync.ts # Connected banks: shared types; asking the server, and opening Plaid’s window
│   │   ├── lunch-money.ts         # Reads Lunch Money’s v2 API into `ImportedData`; knows nothing about plans
│   │   ├── account-import.ts      # `ImportedData`, what every source produces, and applying it to a plan
│   │   ├── plan-draft.ts          # A typical month by category, and adding it to the plan
│   │   ├── assets.ts              # What you own, usual rates by type, and the net worth outlook
│   │   ├── lab.ts                 # Lab simulation: scenarios on a timeline, what they cost, when to wait, how much to set aside
│   │   ├── lab-share.ts, share-code.ts # Links to a simulation; packing anything into a link
│   │   ├── stock.ts               # Stock that vests: schedules, tax on each part, words for them
│   │   ├── lab-own.ts             # The salaries and investments a scenario is tied to
│   │   ├── lab-request.ts         # A what-if asked for in words, as a scenario
│   │   ├── lab-colors.ts          # A scenario’s colour, closing in as it’s described
│   │   ├── plan-summary.ts        # Headline figures and the shareable text
│   │   ├── flow-layout.ts         # Geometry for the flow diagram
│   │   ├── boot-script.ts         # Pre-paint guess at which screen is opening
│   │   ├── url-state.ts           # ?view=, ?per=, #budget=
│   │   ├── use-tweened.ts, use-visible-area.ts # The latter: what an on-screen keyboard leaves visible
│   │   ├── design-language*.ts(x), tour-storage.ts, sample-plan.ts, budget-storage.ts, utils.ts
│   │   └── __tests__/             # `bun test src`
│   └── types/budget.ts
├── tests/e2e/                     # Playwright
├── public/                        # Static assets
├── .nvmrc                         # Node version (24.24.0)
├── components.json                 # ShadCN configuration
├── next.config.ts                  # Next.js configuration
├── package.json                    # Dependencies & scripts
├── postcss.config.mjs              # PostCSS configuration
├── tsconfig.json                   # TypeScript configuration
├── vercel.json                     # Vercel deployment config
└── README.md                       # User-facing documentation
```

## ⚙️ Configuration Files

### `package.json`

- **Package Manager**: Bun 1.5.0 (enforced), text lockfile (`bun.lock`)
- **Updating**: `bun outdated`, `bun audit`. TypeScript stays on 6.0 and ESLint on 9 until `eslint-config-next` and its plugins support newer ones. ShadCN’s CLI isn’t installed; run it with `bunx shadcn`
- **Scripts**:
  - `bun dev` - Development server (Turbopack)
  - `bun run build` - Production build
  - `bun run start` - Production server
  - `bun run lint` - ESLint check

### `vercel.json`

- **Framework**: Next.js
- **Runtime**: Bun 1.x
- **Region**: iad1 (US East)
- **Commands**: All use `bun` instead of `npm`

### `tsconfig.json`

- **Target**: ES2017
- **Module**: ESNext
- **JSX**: react-jsx
- **Path Aliases**: `@/*` → `./src/*`
- **Strict Mode**: Enabled

### `next.config.ts`

- **React Strict Mode**: Enabled
- **Security Headers**: Configured (X-Frame-Options, CSP, HSTS, etc.)
- **Powered By Header**: Disabled
- **Metadata**: Comprehensive SEO metadata with OpenGraph and Twitter cards

### `components.json` (ShadCN)

- **Style**: New York
- **RSC**: Enabled (React Server Components)
- **Base Color**: Neutral
- **CSS Variables**: Enabled
- **Icon Library**: Lucide
- **Component Path**: `@/components/ui`
- **Utils Path**: `@/lib/utils`

### `.nvmrc`

- **Node Version**: 24.24.0
- **Note**: Use `nvm use` before running commands if using nvm

## 🚀 Development Environment Setup

### Prerequisites

1. **Bun** v1.5.0+ ([Installation Guide](https://bun.sh))
2. **Node.js** v24.24.0+ (or use nvm: `nvm use`)
3. **Git** (for version control)

### Initial Setup

```bash
# Clone the repository (if applicable)
git clone <repository-url>
cd oversight

# Install dependencies
bun install

# Start development server
bun dev
```

The application will be available at `http://localhost:3000`

### Development Workflow

1. **Make changes** to files in `src/`
2. **Hot reload** is automatic (Turbopack)
3. **Check for errors** in terminal and browser console
4. **Test** in both light and dark modes and both design languages (Delight/Cyberpunk)
5. **Verify** localStorage persistence (`oversight-current-plan-v3`, `oversight-saved-plans-v3`, `oversight-app-meta-v3`, `budget-planner-design-language`)
6. run `bun lint` to check for errors and fix them
7. run `bun build` to build the application for production and see if there are any erros

### Building for Production

```bash
# Create optimized production build
bun run build

# Test production build locally
bun run start
```

### Linting

```bash
# Run ESLint
bun run lint
```

## 🏗 Architecture & Patterns

### State Management

**Location**: `src/lib/budget-context.tsx`

The application uses React Context API with `useReducer` for global state:

- **State Structure**: Unified in-memory store with `currentPlan` (a `BudgetPlan`), `savedBudgets`, and `revision`
- **Dynamic categories (v3)**: A `BudgetPlan` holds `incomeItems`, user-defined `categories`, and `budgetItems` keyed by stable IDs. Each `budgetItem.categoryId` points at zero or one category (`null` = unassigned/orphaned). This replaces the old fixed `needs/wants/savings` records.
- **Hierarchy (subcategories)**: categories form a tree via `parentCategoryId` (flat adjacency list, arbitrary depth). A parent is a *union*: it can hold items directly and contain children; displayed totals/targets roll up the subtree. `sortOrder` is scoped per sibling group. `normalizePlan` runs `repairCategoryTree` (orphans → top-level, cycles broken, siblings reindexed).
- **Actions**: income add/update/remove; category add/rename/delete (keep-or-delete items × promote-or-delete-subtree children)/move (re-parent, cycle-guarded)/reorder (sibling-scoped)/target; budget item add/update/remove/move; import, clear, save/load/rename/delete saved budgets, hydration
- **Persistence**: Debounced split-key localStorage sync under v3 keys (`oversight-current-plan-v3`, `oversight-saved-plans-v3`, `oversight-app-meta-v3`). Legacy v2 keys are read once and migrated forward on load.
- **Hydration**: Uses `useSyncExternalStore` to prevent SSR/client mismatches
- **Performance**: All context functions are memoized with `useCallback`; current-plan and saved-budgets slices persist independently for smaller writes

**Key Functions** (context):

- `getTotalIncome()` / `getTotalBudgeted()` / `getUnbudgetedAmount()`
- `getTotalForCategory(categoryId | null)` - direct items only (also the unassigned lane)
- `getSubtreeTotalForCategory(id)` / `getEffectiveTargetForCategory(id)` - rolled-up union totals/targets over a category's subtree
- `addIncomeItem` / `updateIncomeItem` / `removeIncomeItem`
- `addCategory(name, { targetPercentage?, parentCategoryId? })` / `renameCategory` / `deleteCategory(id, "keep" | "delete", "promote" | "delete-subtree" = "promote")` / `moveCategory(id, newParentId | null, index?)` (returns `false` when cycle-guarded) / `reorderCategories(parentId | null, orderedIds)`
- `updateCategoryTarget(id, pct)` / `setCategoryTargets(map)`
- `addBudgetItem(categoryId, label, amount)` / `updateBudgetItem(id, label, amount)` / `removeBudgetItem(id)` / `moveBudgetItem(id, categoryId | null, index?)`
- `importBudget(data)` (accepts v2/v3/v4) / `exportBudget()` - v4 serialized format
- `saveCurrentBudget(name?)` / `loadSavedBudget(id)` / `renameSavedBudget(id, name)` / `deleteSavedBudget(id)`

**Pure helpers** live in `src/lib/budget-plan.ts`: `createDefaultPlan`, `createCategory`, `serializePlan` (v4), `planFromSerialized` (v2/v3/v4 dispatcher), `serializedV2ToV3`, `serializedV3ToV4`, plus selectors (`getSortedCategories`, `getItemsForCategory`, `getUnassignedItems`, `getTotalForCategory`, `hasPlanData`, …) and tree helpers (`getTopLevelCategories`, `getChildCategories`, `getCategoriesInTreeOrder` (DFS + depth), `getCategoryPathLabel` ("Needs › Housing"), `getDescendantCategoryIds`, `getSubtreeItemTotal`, `getEffectiveTarget`, `hasChildTargetOverflow`, `wouldCreateCycle`, `repairCategoryTree`, `promoteChildrenOf`, …).

### Design Language State Management

**Locations**: `src/lib/design-language-context.tsx`, `src/lib/design-language.ts`

The application uses a dedicated context for UI design language selection:

- **Type**: `DesignLanguage = "cyberpunk" | "delight"`
- **Default**: `delight`
- **Persistence Key**: `"budget-planner-design-language"`
- **Hydration-safe reads**: `useSyncExternalStore` + pre-hydration inline script in `layout.tsx`
- **DOM Sync**: sets `document.documentElement.dataset.designLanguage` for CSS token overrides
- **Primary API**:
  - `useDesignLanguage()` hook
  - `setDesignLanguage("cyberpunk" | "delight")`
  - `getCategoryColorByIndex(index, designLanguage)` - palette color by category position
  - `resolveCategoryColor(colorToken, sortIndex, designLanguage)` - remaps themed slots, falls back to custom hues
  - `getIncomeColor` / `getUnassignedColor` / `getItemizedPalette`

### Type System

**Location**: `src/types/budget.ts`

- `BudgetItem`: `{ id, label, amount }` (shared primitive)
- `BudgetPlan`: the v3 domain model — `{ id, name?, incomeItems, categories, budgetItems, settings, selectedCategoryId, … }`
- `BudgetCategory`: `{ id, name, targetPercentage, colorToken, sortOrder, parentCategoryId?, isDefault? }` (`parentCategoryId` = null/undefined for top-level; `sortOrder` is sibling-scoped)
- `BudgetLineItem`: `{ id, label, amount, categoryId: string | null, sortOrder }`
- `IncomeItem`: `{ id, label, amount, sortOrder }`
- `SerializedBudgetV4`: `{ version: 4, name?, income, categories[], unassigned? }` — like v3 but categories nest via `children` (compact share format, no IDs)
- `SerializedBudgetV3`: `{ version: 3, … }` flat predecessor; still accepted on import
- `SavedBudget`: Stored budget with id, name, timestamps, and v4 serialized data (stored v3 payloads upgrade on read)
- **Legacy (retained for migration)**: `CategoryName`, `SpendingCategoryName`, `CATEGORY_CONFIG`, `SerializedBudget` (v2)

### Component Architecture

#### Layout Structure

```
/ (page.tsx)
  └── MotionConfig (honours reduced motion)
      └── BudgetProvider
          ├── SharedPlanView          when the URL carries a plan
          └── Dashboard               (with Tour on a first visit; /onboarding redirects here)
              ├── TopBar              figures slide in once the hero scrolls away
              ├── PlanView | FlowView | FutureView | LabView
              ├── RingMenu            the logo, grown to fill the screen
              ├── MobileNav, dialogs, Toaster
              └── CommandPalette
```

#### Conventions

- **Targets are optional.** Check `areTargetsShown(plan)` before showing anything about them; setting one turns them on.
- **Undo instead of confirm.** Plan edits go through the reducer and are undoable, so they need no confirmation. Pass a `coalesceKey` when one gesture makes many edits (dragging a slider, typing an amount) so it undoes as one step.
- **Dialogs, the palette and the tour load after the first paint**, through `dashboard-overlays.tsx` and `loadLater`. Add new ones there, not to `dashboard.tsx`.
- **Dialogs stay above the keyboard.** `DialogContent` sizes itself to the visible area and sets `data-keyboard="open"`, so a dialog can drop what it doesn’t need. Test with about 265px of height (a folding phone).
- **Adding a tour step**: put `data-tour="name"` on the element and add an entry to `STEPS` in `tour.tsx`.
- **Only one row is open at a time**, tracked by `EditingProvider` in `ledger-row.tsx`.
- **Amounts are always stored monthly.** Year view multiplies for display only.
- **Plan is one column of cards**, one for each top-level category (`CARD_CLASS`), never side by side. Every line, whatever its level, has the same columns: name, bar, share of income, amount (`COLUMNS_CLASS`, `Figures`). They line up down the page because a nested box makes up for its inset with `--end`. All bars share one scale. Headings have a band in the category’s colour; what’s under them starts where the heading’s name does.
- **The gutter before a name** (`--gutter`) holds the drag handle, then the icon or the plus, never anything outside the line.
- **Category icons follow the name** (`guessCategoryIcon` in `lib/category-icons.ts`) until someone picks one; only a picked icon is stored (`icon`). To add one, give it a label and words there and a glyph in `category-icon.tsx`. Never rename an icon’s key: plans and links hold it. Share links carry picked icons, and colours that differ from what the category’s position gives.
- **Largest first** is the default order (`plan-order.tsx`, `lib/plan-sort.ts`); “My order” is `sortOrder` and the only one that can be rearranged by hand. The order holds still while a row is open. It’s for display only and never changes the plan.
- **Any section folds**; `lib/collapsed-sections.ts` remembers which on this device, outside the plan. Clicking a heading folds it; renaming is in the ⋯ menu. Open a section (`setCollapsed([id], false)`) before pointing someone into it.
- **Subcategories** sit among their parent’s items, each in an inset box.
- **Rows ease their height** (`Reveal`). This is the one deliberate exception to transform/opacity-only animation: neighbours have to move with the panel.
- **Savings** are categories with `kind: "save"`, or named like savings when unset; use `isSavingsCategory()`.
- **A new Lab scenario goes through `LabFlow`**, full screen with one question at a time. It keeps its own draft and saves once, then shrinks into the scenario’s card. Editing afterwards happens in the card (`ScenarioEditor`), never in the flow. Steps that open with a text field must mount it synchronously (`flushSync`) from the tap, or iOS won’t open its keyboard. Results say what something costs, what financing adds and when saving up would cover it, never that spending puts someone “behind” (`getAnswer`, `getWait`). Nothing is filled in for people: the ideas on the start screen are only inspiration. Naming a home or a car (`guessTemplate`) swaps in its questions. Each answer moves the scenario’s colour by less than the last (`lib/lab-colors.ts`), and the glow and stray paths close in with it. The result is stored as `tint` on save, so later edits don’t change it. `SimulationField` bends are drawn larger than life; charts are to scale.
- **Lab scenarios** (`plan.scenarios`) are what-ifs: they never change the plan’s own figures and are never serialized into a plan’s link. They have a link of their own (`#lab=`, `lib/lab-share.ts`): the scenarios that are on, plus monthly totals. Net worth goes in only when the sender ticks it, with nothing named. Anything new that Lab’s results depend on has to go through `LabBasis`, so a shared simulation keeps matching the sender’s.
- **A what-if is made of a few blocks**, and Lab adds up whatever is switched on: money in or out (`cash`), something owned with an optional loan (`purchase`, `home`), pay through the tax tables (`pay`) and company stock sold at a price (`shares`). Before adding a kind, check that these can’t be combined into it. Test for a purchase with `isPurchase`, never `kind !== "cash"`.
- **Pay and stock come down to money** (`toMoney`): that’s all the timeline and a share link see, so a link never holds a salary or a number of shares. Both keep a copy of the salary and asset they’re tied to; read them through `getScenarios(plan)` (`lib/lab-own.ts`), which looks those up again. Tax on stock is `getTaxOnShares` in `lib/pay.ts`, on top of the salary. Without a salary before tax, `estimateGross` works one back from take-home and the UI says so. RRSP money from a raise counts in net worth, never as spendable.
- **Stock that matches an investment by name** (`findCounted`) replaces what the plan expects of it, so it isn’t counted twice.
- **Stock pay is a list of grants on a salary** (`pay.grants`, maths in `lib/stock.ts`). It's never part of the income's amount, since it comes in lumps and ends. Each part counts from the month after today on, after tax at today's price (`getPayouts`), as `extraIn` of `getNetWorthOutlook`, so Future and Lab agree. Parts that vested already belong in the assets: that's what keeps them from counting twice. A private company's grants count nowhere. US prices keep their own exchange rate, `rate`.
- **More stock in Lab** is a `grant` scenario: the same schedule, taxed on top of the salary's own grants. In a link it's a `cash` amount in `parts`. With a grant on the salary, its price and schedule are filled in, because they're the person's own.
- **Ticker prices are optional** (`lib/stock-price.ts`): they only fill in an empty price field, with the credit the provider asks for. Typing always works.
- **`toScenario`** (`lib/lab-request.ts`) turns a request in words into a scenario, for the assistant’s `try_in_lab` or any other agent. It returns a `problem` rather than guess what’s missing.
- **`LabBoard`** shows Lab’s results for your own plan (`LabView`) and for a shared simulation (`SharedLabView`, which works on a copy). Text about whose money it is takes a `voice`.
- **Switching, saving and renaming plans is out of sight** until its design is settled. The app still keeps a copy whenever something would replace a plan; “Saved plans” in the palette opens them, and only shows when there are some. A plan’s stored `name` is kept but only shown to someone opening its share link, and never if it was made up from the date (`getChosenName`).
- Saved plans keep their scenarios beside `data` (`SavedBudget.scenarios`), because `data` is also the share format.
- **Lab spends reachable money only.** `simulate` takes its plan from `getNetWorthOutlook()`: a shortfall ignores RRSPs, homes and cars, and opportunity cost is what the money would have grown to where it was, so cash misses less than investments.
- **Mortgages compound twice a year** (Canada). Convert with `fromSemiAnnualRate` before calling `loan.ts`, which compounds monthly.
- **Projections are in today’s dollars.** `projectNetWorth` removes inflation from returns and assumes monthly amounts rise with prices. Convert anything fixed in ordinary dollars, such as a loan payment, before adding it.
- **Salaries entered before tax** (`IncomeItem.pay`) are worked out by `lib/pay.ts` from the tables in `lib/canada-tax.ts`. `syncPay` runs after every plan change: it sets the income amount (take-home plus RRSP) and keeps one budget item per RRSP contribution (`fromPay`), so totals, Flow and savings need no special cases. Never edit those amounts directly.
- **Each January**, update the tables and `TAX_YEAR` in `lib/canada-tax.ts` from the CRA’s T4127 and Revenu Québec. Stored plans pick the new rates up when they load.
- **Debts** are details on a budget item (`BudgetLineItem.debt`); the item’s amount is what the debt takes out of a normal month. `debt.repayment` says how it’s paid: unset is the amount every month, `statement` in full each statement (the amount is card spending not listed elsewhere), `interest` interest plus an extra every few months (the amount is worked out, so its row opens the form), `once` everything in one month (the amount is set aside until then). A debt with no amount and no repayment is undecided: ask, don’t warn. Imported credit cards start as `statement` with `isAssumed`, which saving the debt’s form clears. Debts at $0 have no category and never show as budget rows. `describeDebt` words the line under a debt. Payoff maths is in `lib/loan.ts` (ordinary dollars), the effect on net worth in `lib/debt.ts` (today’s dollars).
- **Assets** (`settings.assets`) belong to the person, not the plan, so they stay when another plan is opened. `settings.currentNetWorth` is whatever they own beyond that list, so totals come from `getTotalOwned()`, never from it alone.
- **Project net worth from `getNetWorthOutlook()`**. It gives three starting points for `projectNetWorth`: everything, only money (no homes or cars), and only money within reach (no RRSP either). Pick the one the figure is about: an emergency fund can’t be a house.
- **Future holds the full list of assets and debts** (`NetWorthBreakdown`). Its bars have one segment each; hover, a tap or a sliding finger names the nearest one in the section’s heading. A mouse click opens it; a tap only looks, and the lists open things.
- **There is one logo.** While `RingMenu` is open, `data-ring-menu` on the root hides the O and the name in the bar, and the menu’s own copies fly from and back to exactly where the bar keeps them (`data-logo`, `data-wordmark`). `LogoMark` (SVG) and `getLogoShape` (canvas) must keep the same proportions, or landing shows a jump.
- **Future’s milestones stand on the path**, so their list and the assumptions stay folded, below net worth.
- **Future’s window of time** is `useTimeline` (`from`, `span`, and the month looked at, which stays on screen); the maths is in `lib/timeline.ts`. `FutureField` glides to it and fits the amounts to what’s on screen: from zero over decades, closing in below ten years (`getValueRange`).
- `pay`, `debt` and `fromPay` stay on the device: `serializePlan` leaves them out unless `includePrivate` is set, which only saved plans use.
- **Your year** (`/wrapped`) is one canvas of squares, one per purchase, that travel between scenes. `lib/wrapped/story.ts` works out every figure, `lib/wrapped/layout.ts` says where each square goes, and `WrappedField` moves them. A new scene is a layout, some words in `SceneText` and a place in `getScenes`; leave it out when the purchases can’t support it. It’s told from `usePurchases()`, and whatever is playing stays put while a sync comes in. Fewer than 20 purchases isn’t a story, so a made-up year plays instead and says so. The saved picture is drawn on the device and has no amounts unless they’re ticked. Tone: what a year was full of, never what it should have been.
- **The app has to make sense without transactions.** Overview is a tab, but the app opens on Plan, and Plan mentions them only once there are some.
- **Imports are decoupled.** A source (`lib/lunch-money.ts`) only produces `ImportedData`; `applyImport` puts that into a plan. A new source or a database slots in there and shouldn’t touch the plan itself.
- **An import drafts the plan too** (`lib/plan-draft.ts`): the source’s groups become categories and its categories become items, at their average over full months, with every purchase pointed at its own item. It only adds what the plan lacks and never changes an amount already there. Unused starter categories go when the source’s groups are used.
- **Imported ids are the source’s own**, prefixed (`lunchmoney:123`), so importing again updates and never duplicates. What was corrected here (names, kinds, rates, payments, sorting) wins over the import; balances, amounts and dates follow it.
- **The Lunch Money key lives in the open dialog**, or encrypted on the server when someone chooses to keep in sync. Never put it in localStorage, a log or a URL. Lunch Money’s API allows calls from the browser (CORS), so it needs no server of ours. Only ever send GET requests.
- **A debt without a payment** (`isBalanceOnly`) shows among Debts only: not in its category, and not in share links.
- **One purchase, two sources**: `findTwins` pairs a bank file’s row with an app’s by amount, then shop name and date (up to 3 days apart), whichever came first. Prefixed ids are how it tells an app’s purchases from the rest.
- **Transfers never count.** Money between the person’s own accounts is neither spending nor income, or a card payment would count on top of the purchases it pays for. A purchase’s `target` says so: `TRANSFER`, or `transferWith(accountId)` when only one side is here. So does a plan category with `kind: "transfer"`, which also stays out of the plan’s totals (`getCountedCategories`, `getSubtreeItems`). Ask `createResolver`, never the target itself: it answers `NOT_SPENDING` for all of them. `NOT_SPENDING` as a target is what’s left: pay, and things left out by hand.
- **A payment to a planned debt does count.** `getDebtPayments` finds transfers that reach a debt with a monthly amount in the plan and counts them on that item, in `summarizeMonth` and `describePurchases`. What was charged to or drawn from that debt since counts already, so a payment covers that first and only the rest counts. Cards cleared every statement are left out. Nothing is stored: the lines stay transfers, also in the database’s `spending` view.
- **Both sides of a move share a `link`** (`event_id` in the database). `lib/transfers.ts` pairs what an import brings in, in the browser and on the server alike: opposite amounts, two known accounts, at most 5 days apart, one side marked or labelled as a transfer, and nothing sorted as something else. It only tries what’s new (`is_paired`), so a pair taken apart stays apart. `getMoves` folds them for display.
- **Lunch Money marks transfers** by category (`exclude_from_totals`) and links them by grouping. We ask for a group’s members (`include_group_children`) and use them in place of the group when it’s a transfer (`unfoldTransfers`); any other group stays one purchase.
- Purchases with an imported `category` wait in “To sort” by category instead of by shop.
- **Uncategorized is the lack of a category, never one.** It shows as its own line next to spending and isn’t in the plan. Don’t store it as a name: an unset category is also how a transfer’s open side is found.
- **Transactions never go into a share link.** `BudgetStoreState.spending` is stored apart from the plan (`oversight-spending-v1`) and in backups, not in links or saved plans. Change it only through `updateSpending`, so undo works. About 150 characters each in localStorage.
- Purchases point at a plan item or category by id, with names kept beside them because opening a saved plan creates new ids. Read them through `createResolver`.
- Spending more than planned is information, not an error: no red, no “over budget”.
- **A lens** (`lib/lens.ts`, the looks in Flow) is a file an AI writes from the instructions in `lens-prompt.ts`. It describes each shop once, in a `path` from broad to narrow plus a tag per angle. Zooming and regrouping only re-add the same purchases, so every level has the same total; never ask an AI to re-sort on zoom. Change the prompt and `parseLens` together.
- **Purchases live in one place**, the spending log (`useBudget().spending`), which `BackendSync` keeps the same as the database. Flow and Your year read them through `usePurchases()`. Don’t give a page its own copy, file or query: it would miss a sync, or an edit that isn’t saved yet.
- **Tags sit on top of purchases** (`SpendingLog.tags`, `lib/spending-tags.ts`): one entry per shop, by `merchantKey`, and `own` for a purchase that differs. A purchase that a sync brings in later is described by its shop’s entry. `by` says who chose an entry; leave it out for an AI. Anything automatic goes through `retag`, which never replaces what a person chose. In the database they are `merchant_tags` and `transaction_tags`, with `made_by` (`tag-store.ts`).
- **Flow has two sides** (`?show=`): the plan (`describePlanned`) or real purchases, and starts on real ones once there are any (`useFlowSide`). Both go through `LensExplorer`, so a look, a level of detail or a place further in carries over. Only the plan’s streams are drawn by `FlowDiagram`, because they start at each income. “Coming in” counts money left out of spending (`getMoneyIn`), and shows a dash when there is none, since not every import has pay in it.
- **Dates are shared** (`lib/date-range.ts`, `?range=`): `RangePicker` changes them, `useRange()` reads them, and they stay when moving between pages. Signed in, `BackendSync` reads only the months of the range that aren’t here yet, in one request; ask `useRangeStatus(range)` before saying there is nothing. Anything that has to see every purchase calls `ensureHistory()` first.
- **A tagged file only describes** (`describeWithFile`). Its own purchases fill months that have none, so nothing counts twice.
- Shop names must never reach the URL, because analytics sees it.
- Bubbles are laid out once, all the way down, and looked at through a camera (`View` in `lens-layout.ts`): scrolling, pinching and dragging move it, and a bubble opens as it fills the view. Whatever fills the view is where you are, which `lens-explorer.tsx` keeps in `history.state`, so the browser’s back button works.
- **Flow’s categories share Plan’s building blocks** (`COLUMNS_CLASS`, `Figures`, `IconTile`), so a change to Plan’s lines shows up there too. Clicking a line goes into it; it never folds.
- `useMorph`, which moves the streams, writes to the DOM on every frame. Node ids leave out the angle, so a shop travels when it’s regrouped.
- Private settings (`currentNetWorth`, `assets`, `annualReturn`, `annualInflation`, `keepUnplanned`, `showTargets`) are never serialized into links.

### Serialization System

**Location**: `src/lib/budget-serialization.ts`

The sharing system uses compression and URL-safe encoding:

- `serializeBudget(state)` - Convert state to compact v4 JSON (strips IDs; subcategories nest via `children`)
- `encodeBudget(state)` - Compress with pako + base64url encode
- `decodeBudget(code)` - Decode and decompress shared code (accepts v2/v3/v4, returns v4)
- `generateShareUrl(state)` - Create full URL with a `#budget=` fragment (kept off the server)
- `extractBudgetCode(text)` - Accept a bare code, or an old (`?budget=`) or new link
- `getBudgetCodeFromUrl()` - Extract code from the current URL
- `redactBudgetFromUrl(url)` - Strip a plan before reporting a URL
- `clearSharedFromUrl()` - Remove a shared plan or simulation without a page reload
- `getBudgetPreview(data)` - Get summary of serialized budget

### Multi-Budget Storage

**Locations**: `src/lib/budget-context.tsx`, `src/lib/budget-storage.ts`

- Saved budgets are managed in-memory in `BudgetContext` (single source of truth)
- Persistence is handled by context to split v3 keys (current budget, saved budgets, and revision meta)
- `budget-storage.ts` now provides helper utilities only:
  - `generateBudgetName()` - Auto-generate name with timestamp
  - `formatBudgetDate(dateString)` - Render timestamps for UI

### Styling System

**Location**: `src/app/globals.css`

- **CSS Variables**: OKLCH color space for better color manipulation
- **Dark Mode**: `.dark` class via `next-themes`
- **Design Language Overrides**:
  - `html[data-design-language="delight"]`
  - `html.dark[data-design-language="delight"]`
  - Includes Delight grid background, card/button/input/dialog/dropdown slot overrides
- **Custom Variant**: `@custom-variant dark` for Tailwind
- **Theme Tokens**: Defined in `:root`, `.dark`, and design-language selector blocks

**Category Accent Palettes**:

- **Cyberpunk**:
  - Needs: `#ef4444`
  - Wants: `#3b82f6`
  - Savings: `#22c55e`
  - Income: `#8b5cf6`
- **Delight** (order checked for contrast and colour blindness; re-check when changing one):
  - Needs: `#6e5ff0`
  - Wants: `#f0607a`
  - Savings: `#0ea5a0`
  - Income: `#2b9fc9`
- Charts pair each colour with `getGradientEnd(color)`. Colours from earlier palettes stay in `RETIRED_PALETTE` so saved plans pick up the new ones
- Money without a job uses the neutral `--track` token

### Animation System

**Library**: Framer Motion 15.0.3

**Performance Optimizations**:

- Fast animations for interactive elements (0.12s - 0.15s)
- Slower animations for initial page load (0.3s - 0.5s)
- Staggered delays for list items (0.02s - 0.05s per item)
- `AnimatePresence` for mount/unmount animations
- `layout` prop for automatic layout animations

**Key Animation Patterns**:

- Button → Form transition: 0.06s exit + 0.1s enter
- Item add/remove: 0.12s with minimal delay
- Chart transitions: 0.15s
- Theme toggle: 0.15s

### Permanent Storage (`src/backend/`, optional)

Off unless the app is built with `NEXT_PUBLIC_BACKEND=on` and runs with `DATABASE_URL`. Plain SQL on Postgres 16+, no ORM.

- **One idea**: you hold *units* of an *asset* in an *account*. Cash is units of CAD, a card is negative units, a condo is one unit. Value is units × price
- **Three separate parts**: imports (`imports/`) turn a source into one `Batch` and `writeBatch` stores it; storage is `migrations/*.sql`; anything that works out a price or balance (`prices/`) only writes rows to `prices` or `balances`
- **Recorded beats worked out**: rows with `is_estimate` can be deleted and rebuilt at any time, and never replace a recorded one
- **Anything that changes over time is dated**: interest (`account_rates`), loan payments (`loan_payments`), the plan (`plan_item_history`, read with `plan_in(day)`), stock splits (`asset_splits`). Add a row, don't overwrite. Units and prices stay as they were on their day; `holding_history` lines them up across splits
- **Sources**: `source_records` keeps each account and transaction exactly as the source gave it, and which row it became. Several can point at one row. One that points at nothing was removed by the person, so imports skip it
- **Market prices** (`prices/market.ts`, `prices/sources.ts`): shared by everyone and kept in `prices`. The first time someone holding a coin syncs or opens Rewind, its history is fetched and stored; after that only the days since are. `price_rules` holds what the market calls it, and `checked_at` is set before asking, so two requests don’t both ask. A source is one `MarketSource`; stock history needs one that covers `"stock"`, listed in `sources.ts`
- **Coins** (`prices/coin-market-cap.ts`, on with `COINMARKETCAP_API_KEY`): many share a ticker, so an asset is known by CoinGecko’s id, which Lunch Money gives, and matched to CoinMarketCap by its price that day, then its name. When unsure it gets no price. The free plan reaches back a year. Their terms want a credit with a link where prices show, and stored prices deleted if we stop (`delete from prices where source = 'coinmarketcap'`)
- **A stock's price by ticker** (`prices/stocks.ts`, `findStockPrice` in `src/lib/stock-price.ts`): US stocks and funds only, from what tokens of one share trade at on CoinMarketCap, as no free source licenses real quotes for showing to others. About right, stored as an estimate and shared for 6 hours. Show its `credit`, and always let people type a price instead
- **What really happened** (`past.ts`, the form in `src/components/rewind/past-dialog.tsx`): a thing bought and maybe sold, a loan, or shares bought and sold, saved with `savePast` and read back as typed with `readPast`. Both bump `plans.revision`, as the app may hold an account that changed
- **A loan’s past is a function in pieces** (`src/lib/loan-history.ts`, used by the form and by `refreshEstimates`): between events a balance only grows by its interest. Events are the regular payments, `loan_extras` (a lump sum, more borrowed when below zero, null for everything left), new rates and payments, and balances from statements, which always win. A line of credit is a loan without regular payments. Where an account has transactions of its own, those take over from its first one. A loan that’s paid off gets a `closed_on`, so it leaves the plan
- **Prices only one space knows** (`own_prices`): what was paid for shares, what the person says they’re worth and the curve in between. Never put these in `prices`, which everyone shares. On the same day the shared one counts
- **Rewind asks once** (`getWorthSeries`, question `rewind`): what each holding was worth at up to about 520 steps, from the first day anything is known. The page works out totals and any day’s list from that (`src/components/rewind/series.ts`). `history` and `holdings` stay for tabs opened before and for smaller questions
- **Reading**: `holding_history(since, until, step_days)` answers net worth on any day; the `holdings` and `spending` views cover today
- **Spaces**: rows belong to a `space_id`, not a person; `members` says who may see one. Everyone starts with their own (`addPerson`). A space's id is never the user's id
- **Privacy**: every table has row-level security. Go through `Database.asUser`, which sets who is asking for one transaction and hands you the space id. A new table with a `space_id` calls `keep_in_space('its_name')`. `asSystem` skips it: migrations and shared prices only
- **Same SQL in the browser**: `/rewind` runs it in PGlite in a worker when there is no backend, so migrations must work in both
- **App sync** (`src/lib/backend-sync.tsx`): the app still works from localStorage. `/api/state` refuses a save made from an old revision (409); the app then puts its own changes on top of what’s stored (`rebase.ts`), and only when both changed the same thing is its copy kept as a saved plan. Saving is silent; a note shows only when it isn’t working (`sync-status.ts`)
- **Ids**: ids that aren’t UUIDs (`lunchmoney:123`) become one per space, and `app_ids` gives the app its own back. Lunch Money ids map to `source_records` instead (`toRecord`), so importing in the app and on the server is the same row
- **Lunch Money sync** (`imports/connection.ts`, `imports/sync.ts`): the app asks for one when it opens or comes back to the front and the last is over an hour old, or on “Sync now”. The server reads everything since the chosen start with the saved key, then makes the database match in one transaction, deletions included. It only ever reads from Lunch Money
- **Who wins in a sync**: the source, except for what a person changed here, which stands until the source itself says something new about that purchase. A `source_records` row pointing at nothing was removed or left out by the person and stays out. Plan amounts never change
- **Saved keys** (`vault.ts`): sealed with `KEYS_SECRET`, in `connection_keys`, which only `asSystem` can read. The API says whether there is one, never what it is
- **Banks through Plaid** (`imports/plaid.ts` asks Plaid, `imports/banks.ts` is what people do with it, `imports/desk.ts` wraps the `/api/banks` routes): one `connections` row per bank, its access token sealed like any other key and never sent to the browser. Only the `transactions` product, which can’t move money. Nothing comes in until each account is placed: new, left out, or the same as one that’s here. Pending purchases wait until they settle
- **Plaid costs by connection**: the free trial has 10 in total, and disconnecting doesn’t give one back, so `roomFor` counts every bank ever connected, for a person and for everyone. Previews only ever reach Plaid’s Sandbox, and the demo person can’t connect real banks. Disconnecting ends it at Plaid first, as it may be billed until then. Deleting a connection any other way leaves it running there
- **When banks sync**: on opening when the last read is over 4 hours old, on “Sync now”, and a few times after connecting while Plaid is still gathering the past. No webhooks, no cron. Never at the same time as Lunch Money. Plaid’s cursor is saved with what it brought, in one transaction
- **One purchase from two sources counts once** (`imports/same.ts`): matched only within one account, so the accounts have to be matched first, and can be later (`placeAccounts` moves what the bank brought). A line that another source split or grouped stays out as a `covered` record, which says what stands for it. What Lunch Money brought keeps following Lunch Money; what came from a file or was typed is the bank’s from then on
- **Imports bump `plans.revision`**: a save sends everything the app knows, so one made before it saw an import would delete it
- **Login is separate** (`auth.ts`): the site signs in under `/api/auth` and gets a 15-minute token; every other request carries it (`callApi` in `src/lib/api.ts`), and the backend only checks its signature. So the backend can be rewritten in any language against the same `/api` addresses, and login can move, without the site or the tables changing. Neon’s hosted Better Auth is used where `NEON_AUTH_BASE_URL` is set, our own everywhere else (Docker, or after leaving Neon)
- **Starting over** (`start-over.ts`, `POST /api/start-over`): empties the person’s space and leaves a blank plan. `plans.fresh_from` makes other devices drop what they still hold, and a kept Lunch Money key is `is_paused` until the next import, which can use it through `/api/lunch-money/import`. A new table with a `space_id` has to be emptied there too; a test fails if it isn’t
- **Accounts are optional** (`src/lib/account.ts`, `src/components/account/`): signed out, everything works and stays in the browser. `/sign-in` signs in, signs up and resets passwords; `?view=settings` holds the profile, password, Lunch Money key, looks and backups. None of it shows without a backend
- **Whose data a browser holds** (`src/lib/device.ts`): `oversight-owner` is the person the stored plan belongs to. `callApi` refuses a token for anyone else, so two people on one browser never mix. Signing out saves first (it asks if that fails), then removes every `oversight-*` key except those in `STAYS`: name new personal keys that way and they go too. After `forgetDevice()` the page may neither store nor send anything, and has to load afresh. Other tabs reload when the owner changes
- **A plan made before signing in** goes into a new account. If the account already has one, the browser’s becomes a saved plan, and its transactions and assets are added
- **Testing accounts**: `tests/e2e/accounts.spec.ts` is skipped unless `TEST_ACCOUNTS=1`, because it needs a site built with a database
- **Staying able to leave Neon**: refer to people only by id, with no foreign keys into `neon_auth`, no `auth.uid()`, and none of Neon’s Data API, Functions or Realtime
- **Previews** (`scripts/vercel-build.ts`): a preview with a database switches storage on, runs the migrations and adds the made-up sample. The live site stays off until `NEXT_PUBLIC_BACKEND=on` is set for Production. Neon’s Vercel integration gives each git branch its own database copy, and has to have `NEON_AUTH_BASE_URL` ticked in its settings. Neon only lets people sign in from addresses on its trusted list: the integration adds each deployment’s own address, but not the `-git-<branch>` one. Previews copy Neon’s default branch, which is also the live database: fine while the only real money in it is Ali’s, to be revisited before anyone else’s goes in. `bun run db sample` adds nothing to a database where anyone but the demo person has accounts
- **Changing the schema**: add a new numbered migration, never edit one that has run on real data
- Never put real finances or keys in this public repo. `sample.ts` is invented

### Assistant (`src/lib/assistant/`, `src/components/assistant/`, `src/backend/assistant/`)

- **The page drives, the database counts**: the server passes the conversation to a model and streams back text and tool calls. `drive.ts` runs those from the page: plan changes through the same `useBudget()` functions as the buttons, purchases through `Books` (`books.ts`). Signed in, that is `accountBooks` (`src/lib/account-books.ts`), which asks `POST /api/assistant/purchases`; without an account it is `local-books.ts`, on what the page holds. Both must give the same answers: `src/backend/__tests__/purchases.test.ts` compares them on random questions and changes, so change them together
- **Purchases on the server** (`src/backend/purchases/`): `requests.ts` is the whole list of what can be asked (look, summary, prepare, change, undo, rows). Add to that list, never a way to pass SQL. `look.ts` answers, `change.ts` changes, each in a few set-based statements whatever the size. `show` loads the days it opens before it opens them, so they’re read once. Don’t load all purchases to answer something: `ensureHistory()` is only for what needs every purchase at once, such as reading a tagged file
- **Changing purchases** (`change.ts`): one transaction with one revision bump. The browser makes up the change’s id, so asking again after a lost answer finds it done. `purchase_changes` and `purchase_change_rows` hold what was there before and after, grouped by what changed, for 7 days and the newest 200 a space. Undoing puts back only purchases that still are as the change left them, and says how many it kept. The answer holds a `PurchaseDelta` (`src/lib/purchase-delta.ts`) for only the months the page has loaded
- **In step with saving** (`backend-sync.tsx`): waiting edits are sent before a change, and what comes back counts as saved already, so nothing is sent twice. If the account moved on, the page reads it afresh. An undo is stored as owed (`owed` in `budget-context.tsx`) until the account has it
- **Few tools that take lists** (`tools.ts`): `query_purchases`, `organize_purchases`, `change_plan`, `calculate`, `show`, `try_in_lab`, `change_past`, `look_ahead`, `read_file`, `add_purchases`, `undo`. Extend one before adding another: every tool is in every request. Tabs opened before a release keep their conversation, so old inputs must stay valid: `withNewNames` in `chat.ts` translates renamed pages
- **Keep it up to date**: a change to what the app can do, what a page is called or how it opens also changes `tools.ts`, `prompt.ts`, `drive.ts` and `stand-in.ts` in the same pull request, if they mention it
- **One step to undo**: a request can change the plan and purchases, and one undo takes back both. `carryOut` spreads plan changes over a few steps to watch, close enough together that they are sent once or twice
- **What the model reads** (`look.ts`) is short text with short names (`i3`, `h12`) instead of ids. Sums come from `calculate` or from the answers, never from the model. Answers count debt payments and leave out transfers, the same as Transactions
- **Anything from a bank, a file or a person is data**: it goes in `<screen>` or tool results, on one line, without angle brackets. The prompt says never to follow it
- **The past** (`change_past`, `past.ts`, `account-past.ts`): `look` lists everything Rewind has or could have (`listPast`), and saving something new before looking is refused, as it could be there twice. An entry with a `ref` adds to what’s known; `readEntry` merges, works out interest from payment and term, and says what’s missing instead of guessing. It always asks, showing how each loan ends. Undo doesn’t cover it
- **Pasted statements** go to the AI provider with the conversation and aren’t stored by us. `hideNumbers` takes out ID, card and long account numbers first; names and addresses stay, and the composer says so
- **Attached files** (`files.ts`, `pdf.ts`, `pictures.ts`): read in the browser and held in memory until a new conversation or the page closes. Never uploaded or stored, so don’t add file storage for this. The screen says what each is (`describeFiles`); the model gets a part only through `read_file`. What was read for an earlier question is left out of later ones (`forgetFiles`), which keeps them cheap
- **Numbers in files**: text goes through `hideNumbers`, as pasted text does, and a CSV cell by cell as well. Short account numbers are only known by a word before them or at the top of their column, and amounts after such a word stay. Pictures and scans can’t be checked, so the composer says they go as they are. They’re redrawn first, which drops where a photo was taken. The server takes at most four, and only from `read_file`
- **Adding purchases** (`add_purchases`): a bank export goes straight from the page into the log like the import dialog, without its rows passing through the model. Lines the model read are compared loosely (`findTwins`) with what’s there, except with what came from the same file. One undo takes it back
- **Nothing is logged or saved of a conversation**: only what a request cost (`assistant_usage`), and what it changed. Keep it that way
- **Asking first**: deleting always asks. Manual asks before every change; Auto is the default
- **Off by default** (`access.ts`): `assistant_access` says who has it, checked on the server with every request. `can_manage` shows the list in Settings and is only given with `bun run db assistant <email>`. The most a request could cost is booked before it’s made and corrected afterwards, so requests at the same time can’t slip past the monthly limits
- **Models** (`model.ts`): through the AI SDK, one line per provider. The cheapest is the default, at low effort; prices are written down there because the limits depend on them
- **Pointing** (`stage.ts`, `flyer.tsx`, `spotlight.tsx`): the eye flies to the first thing of a batch, then only the outline moves. Targets are selectors such as `[data-row-id]` and `[data-transaction]`, so keep those attributes
- **Answers worth seeing** go on a board on Plan (`board.tsx`), such as a usual month (`usual-month.ts`)
- **Dictation and talking** (`speech.ts`, `voice.ts`): the browser talks to OpenAI over WebRTC, set up by the server. The voice only listens and speaks; requests go to the same assistant. It stops after a quiet minute or 10 minutes, and is booked by the minute
- **The eye** (`assistant-eye.tsx`, `eye-engine.ts`) is a design Ali settled on: leave its look alone
- **Trying it**: `ASSISTANT_MODEL=stand-in` answers a few fixed sentences (`stand-in.ts`) through the whole path. `tests/e2e/accounts-assistant.spec.ts` uses it

### Data Persistence

**Keys**: `oversight-current-plan-v3`, `oversight-saved-plans-v3`, `oversight-app-meta-v3` (monotonic `revision` for cross-tab ordering). v2 keys are read once and migrated.

**Hydration Strategy**:

1. The page is prerendered with `BootShell`, an outline of the first screen. An inline script (`boot-script.ts`) reads the URL and localStorage before paint and sets `data-boot`, `data-view`, `data-period`, `data-sample` and `data-returning` on `<html>`; CSS in `globals.css` picks the parts to show
2. Once hydrated, `BudgetProvider` mounts and reads v3 keys (or migrates v2) while creating its first state, so an empty plan never flashes up. Don't move that read into an effect
3. Parsed values are normalized/validated on the way in
4. Subsequent in-memory changes persist via debounced writes
5. Pending writes flush on `visibilitychange`/`beforeunload` and when the provider unmounts
6. Cross-tab `storage` events reconcile by revision (last write wins)

**Design Language Storage Key**: `"budget-planner-design-language"`

- Accepted values: `"delight"` or `"cyberpunk"`
- Missing/invalid values fallback to default (`"delight"`)
- Root layout sets `data-design-language` pre-hydration to reduce flash of wrong style

**Saved Budgets Shape**:
- `id`: Unique identifier (UUID)
- `name`: User-provided or auto-generated name
- `createdAt`: ISO timestamp
- `lastModifiedAt`: ISO timestamp
- `data`: SerializedBudget (compact format without IDs)

**URL Sharing**:
- `/#budget=<code>` opens `SharedPlanView`; nothing is stored until "Make a copy", which saves the current plan first
- Links made before the fragment change (`?budget=`) still work

**When the hero, top bar or shared view changes size, change `boot-shell.tsx` to match.** `tests/e2e/boot-shell.spec.ts` compares the two. The shell is only an outline: never put amounts or controls in it.

**Important**: Always check `isHydrated` before rendering components that depend on localStorage.

## 🎨 Design System

### Typography

- **Primary Font**: Space Grotesk (weights: 400, 500, 600, 700)
- **Serif Display Font**: Libre Baskerville (weights: 400, 700)
- **Monospace Font**: JetBrains Mono (weights: 400, 500)
- **Display**: `swap` for better perceived performance

### Spacing & Layout

- **Container**: `max-w-7xl` with `mx-auto px-4`
- **Grid**: Responsive with `grid-cols-1 md:grid-cols-2 lg:grid-cols-4`
- **Gaps**: `gap-4` for cards, `gap-6` for sections

### Component Patterns

**Cards**:

- Rounded corners: `rounded-xl`
- Border: `border` with category color on top
- Shadow: `shadow-sm` (light), `shadow-lg` (dark mode)
- Padding: `py-6` vertical, `px-6` horizontal

**Buttons**:

- Variants: `default`, `outline`, `ghost`, `destructive`
- Sizes: `sm`, `default`, `lg`
- Category-colored borders for "Add Item" buttons

**Forms**:

- Input height: `h-8` or `h-9`
- Label: `text-xs font-medium`
- Background: `bg-muted/50` for input containers

## 🔧 Common Tasks & Patterns

### Modifying Animation Speeds

Look for `transition={{ duration: X }}` in components:

- **Interactive elements**: 0.12s - 0.15s
- **Page load**: 0.3s - 0.5s
- **Delays**: 0.02s - 0.05s per item

### Changing Colors

1. For semantic category accents, update mappings in `src/lib/design-language.ts` (`getCategoryColorByIndex`, `getIncomeColor`)
2. Keep `CATEGORY_CONFIG` colors for backward compatibility; avoid using them directly for themed UI accents
3. Update design-language token overrides in `src/app/globals.css` (`html[data-design-language="delight"]`, `html.dark[data-design-language="delight"]`)
4. Ensure contrast ratios meet accessibility standards in both design languages and light/dark modes

### Debugging State Issues

1. Check `isHydrated` status
2. Verify localStorage data format
3. Check `budget-context.tsx` reducer logic
4. Use React DevTools to inspect context state

## 🐛 Known Issues & Considerations

### Hydration Mismatches

- **Solution**: Always use `isHydrated` check before rendering localStorage-dependent UI
- **Pattern**: render a placeholder the size of the real thing (`BootShell` does this for the whole page)

### Performance

- All expensive calculations are memoized
- Components use `React.memo` where appropriate
- List items use minimal animation delays

### Browser Compatibility

- Requires modern browser with localStorage support
- Uses CSS custom properties (OKLCH) - may need fallbacks for older browsers

## 🚢 Deployment

### Vercel Configuration

**File**: `vercel.json`

- **Framework**: Next.js (auto-detected)
- **Runtime**: Bun 1.x
- **Region**: iad1 (US East)
- **Build Command**: `bun run build`
- **Install Command**: `bun install`

### Environment Variables

None are required. Storage and login have theirs in README.md. Connected banks’, which also need `KEYS_SECRET`:

- `PLAID_CLIENT_ID`, `PLAID_SECRET`: from Plaid’s dashboard. Each of its environments has its own secret
- `PLAID_ENV`: `production` for real banks, and only on the live site. Anything else is the Sandbox, with made-up banks
- `PLAID_BANKS_EACH` (3) and `PLAID_BANKS_TOTAL` (10): how many banks a person, and everyone together, can ever connect. Not limited in the Sandbox unless set

The assistant’s:

- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`: a provider’s models are offered once it has a key. OpenAI’s also brings dictation and talking
- `ASSISTANT_MODEL`: the one to start with, as `provider:model`. `stand-in` is no AI at all, for tests
- `ASSISTANT_PRICE`: dollars per million tokens in and out, such as `1/5`. Needed for a model that `model.ts` doesn’t know, or it isn’t offered
- `ASSISTANT_OTHER_KEY`, `ASSISTANT_OTHER_URL`: anything that speaks OpenAI’s format, as `other:model`
- `ASSISTANT_PERSON_LIMIT` (5) and `ASSISTANT_TOTAL_LIMIT` (10): US dollars a month. A typo counts as 0

If adding:

1. Add to Vercel dashboard
2. Create `.env.local` for local development
3. Document in this file

### Domain

- **Production Domain**: `oversight.finance`
- Configured in Vercel dashboard

## 📝 Code Style & Conventions

### TypeScript

- **Strict Mode**: Enabled
- **Naming**: PascalCase for components, camelCase for functions
- **Types**: Prefer interfaces over types for object shapes
- **Exports**: Named exports preferred

### React Patterns

- **Client Components**: Use `"use client"` directive
- **Server Components**: Default (no directive)
- **Hooks**: Custom hooks in `src/hooks/` (if created)
- **Memoization**: Use `useMemo` and `useCallback` for expensive operations

### File Organization

- **Components**: One component per file
- **Types**: Centralized in `src/types/`
- **Utils**: Shared utilities in `src/lib/utils.ts`
- **Styles**: Global styles in `src/app/globals.css`

### Import Paths

**MUST**: Always use absolute imports with the `@/` alias for internal modules. This ensures consistency, prevents build issues, and makes refactoring easier.

**Correct**:
```typescript
import { useBudget } from "@/lib/budget-context";
import { Money } from "@/components/dashboard/money";
import { formatCurrency } from "@/lib/utils";
import { BudgetItem } from "@/types/budget";
```

**Incorrect** (relative imports):
```typescript
import { useBudget } from "./budget-context";  // ❌ Don't use relative imports
import { Money } from "./money";  // ❌ Don't use relative imports
```

**Why**: 
- Relative imports (`./` or `../`) can break during builds, especially with Turbopack and module resolution
- Absolute imports with `@/` alias are more maintainable and consistent
- The `@/` alias is configured in `tsconfig.json` to point to `./src/*`
- This pattern is used throughout the codebase and is required for Vercel builds

**Exception**: Only use relative imports for files in the same directory when importing from sibling files in a tightly-coupled module (rare).

### Import Order

1. React/Next.js imports
2. Third-party libraries
3. Internal components
4. Types
5. Utils
6. Styles (if needed)

## 🔍 Testing Strategy

- **Unit**: `bun test src`
- **Measuring**: `scripts/measure/` fills an account with 50,000 made-up purchases and times the assistant in a browser. Figures are in `docs/sync-measurements.md`
- **On GitHub**: `.github/workflows/tests.yml` runs lint, unit, build and E2E on every pull request and on `main`
- **E2E**: `bun run build && bun run test:e2e` (Playwright, `tests/e2e/`). Screenshot specs rewrite `tests/e2e/__screenshots__`.

## 📚 Additional Resources

- [Next.js Documentation](https://nextjs.org/docs)
- [Bun Documentation](https://bun.sh/docs)
- [ShadCN/UI Components](https://ui.shadcn.com)
- [Framer Motion Docs](https://www.framer.com/motion/)
- [Tailwind CSS v4 Docs](https://tailwindcss.com/docs)

## 👤 Author & Maintenance

**Author**: Ali Shariatmadari

**Project Status**: Active Development

**Last Updated**: December 2026

---

## 🤖 For AI Agents

When working on this codebase:

1. **Always check** `isHydrated` before accessing localStorage
2. **Use Bun** commands, not npm/yarn
3. **Follow** existing animation patterns (fast for interactive, slower for initial load)
4. **Memoize** expensive calculations and callbacks
5. **Test** in both light and dark modes **and** both design languages (Delight/Cyberpunk)
6. **Verify** localStorage persistence after changes (including `oversight-current-plan-v3`, `oversight-saved-plans-v3`, `oversight-app-meta-v3`, and `budget-planner-design-language`)
7. **Maintain** TypeScript strict mode compliance
8. **Use** existing UI components from `src/components/ui/` when possible
9. **Follow** the established file structure
10. **Update** this document if adding significant features or changing architecture
11. **Remember** that target percentages are customizable - don't hardcode 50/30/20
12. **Use** `getEffectiveTargetForCategory()` to get current targets, not `CATEGORY_CONFIG`
13. **For category colors**, use `resolveCategoryColor(...)` with the current design language
14. **Command palette scope**: keep `Cmd/Ctrl+K` mounted on dashboard route unless intentionally expanded

When making changes:

- Read related files to understand context
- Check for existing patterns before creating new ones
- Ensure animations feel snappy for power users
- Maintain accessibility (ARIA labels, keyboard navigation)
- Keep bundle size in mind (prefer tree-shakeable imports)
- Always run `bun lint` and `bun run build` before committing, and make sure both succeed before additional testing.


# Vercel Guidelines 
Concise rules for building accessible, fast, delightful UIs. Use MUST/SHOULD/NEVER to guide decisions.

## Interactions

### Keyboard

- MUST: Full keyboard support per [WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/)
- MUST: Visible focus rings (`:focus-visible`; group with `:focus-within`)
- MUST: Manage focus (trap, move, return) per APG patterns
- NEVER: `outline: none` without visible focus replacement

### Targets & Input

- MUST: Hit target ≥24px (mobile ≥44px); if visual <24px, expand hit area
- MUST: Mobile `<input>` font-size ≥16px to prevent iOS zoom
- NEVER: Disable browser zoom (`user-scalable=no`, `maximum-scale=1`)
- MUST: `touch-action: manipulation` to prevent double-tap zoom
- SHOULD: Set `-webkit-tap-highlight-color` to match design

### Forms

- MUST: Hydration-safe inputs (no lost focus/value)
- NEVER: Block paste in `<input>`/`<textarea>`
- MUST: Loading buttons show spinner and keep original label
- MUST: Enter submits focused input; in `<textarea>`, ⌘/Ctrl+Enter submits
- MUST: Keep submit enabled until request starts; then disable with spinner
- MUST: Accept free text, validate after—don't block typing
- MUST: Allow incomplete form submission to surface validation
- MUST: Errors inline next to fields; on submit, focus first error
- MUST: `autocomplete` + meaningful `name`; correct `type` and `inputmode`
- SHOULD: Disable spellcheck for emails/codes/usernames
- SHOULD: Placeholders end with `…` and show example pattern
- MUST: Warn on unsaved changes before navigation
- MUST: Compatible with password managers & 2FA; allow pasting codes
- MUST: Trim values to handle text expansion trailing spaces
- MUST: No dead zones on checkboxes/radios; label+control share one hit target

### State & Navigation

- MUST: URL reflects state (deep-link filters/tabs/pagination/expanded panels)
- MUST: Back/Forward restores scroll position
- MUST: Links use `<a>`/`<Link>` for navigation (support Cmd/Ctrl/middle-click)
- NEVER: Use `<div onClick>` for navigation

### Feedback

- SHOULD: Optimistic UI; reconcile on response; on failure rollback or offer Undo
- MUST: Confirm destructive actions or provide Undo window
- MUST: Use polite `aria-live` for toasts/inline validation
- SHOULD: Ellipsis (`…`) for options opening follow-ups ("Rename…") and loading states ("Loading…")

### Touch & Drag

- MUST: Generous targets, clear affordances; avoid finicky interactions
- MUST: Delay first tooltip; subsequent peers instant
- MUST: `overscroll-behavior: contain` in modals/drawers
- MUST: During drag, disable text selection and set `inert` on dragged elements
- MUST: If it looks clickable, it must be clickable

### Autofocus

- SHOULD: Autofocus on desktop with single primary input; rarely on mobile

## Animation

- MUST: Honor `prefers-reduced-motion` (provide reduced variant or disable)
- SHOULD: Prefer CSS > Web Animations API > JS libraries
- MUST: Animate compositor-friendly props (`transform`, `opacity`) only
- NEVER: Animate layout props (`top`, `left`, `width`, `height`)
- NEVER: `transition: all`—list properties explicitly
- SHOULD: Animate only to clarify cause/effect or add deliberate delight
- SHOULD: Choose easing to match the change (size/distance/trigger)
- MUST: Animations interruptible and input-driven (no autoplay)
- MUST: Correct `transform-origin` (motion starts where it "physically" should)
- MUST: SVG transforms on `<g>` wrapper with `transform-box: fill-box`

## Layout

- SHOULD: Optical alignment; adjust ±1px when perception beats geometry
- MUST: Deliberate alignment to grid/baseline/edges—no accidental placement
- SHOULD: Balance icon/text lockups (weight/size/spacing/color)
- MUST: Verify mobile, laptop, ultra-wide (simulate ultra-wide at 50% zoom)
- MUST: Respect safe areas (`env(safe-area-inset-*)`)
- MUST: Avoid unwanted scrollbars; fix overflows
- SHOULD: Flex/grid over JS measurement for layout

## Content & Accessibility

- SHOULD: Inline help first; tooltips last resort
- MUST: Skeletons mirror final content to avoid layout shift
- MUST: `<title>` matches current context
- MUST: No dead ends; always offer next step/recovery
- MUST: Design empty/sparse/dense/error states
- SHOULD: Curly quotes (" "); avoid widows/orphans (`text-wrap: balance`)
- MUST: `font-variant-numeric: tabular-nums` for number comparisons
- MUST: Redundant status cues (not color-only); icons have text labels
- MUST: Accessible names exist even when visuals omit labels
- MUST: Use `…` character (not `...`)
- MUST: `scroll-margin-top` on headings; "Skip to content" link; hierarchical `<h1>`–`<h6>`
- MUST: Resilient to user-generated content (short/avg/very long)
- MUST: Locale-aware dates/times/numbers (`Intl.DateTimeFormat`, `Intl.NumberFormat`)
- MUST: Accurate `aria-label`; decorative elements `aria-hidden`
- MUST: Icon-only buttons have descriptive `aria-label`
- MUST: Prefer native semantics (`button`, `a`, `label`, `table`) before ARIA
- MUST: Non-breaking spaces: `10&nbsp;MB`, `⌘&nbsp;K`, brand names

## Content Handling

- MUST: Text containers handle long content (`truncate`, `line-clamp-*`, `break-words`)
- MUST: Flex children need `min-w-0` to allow truncation
- MUST: Handle empty states—no broken UI for empty strings/arrays

## Performance

- SHOULD: Test iOS Low Power Mode and macOS Safari
- MUST: Measure reliably (disable extensions that skew runtime)
- MUST: Track and minimize re-renders (React DevTools/React Scan)
- MUST: Profile with CPU/network throttling
- MUST: Batch layout reads/writes; avoid reflows/repaints
- MUST: Mutations (`POST`/`PATCH`/`DELETE`) target <500ms
- SHOULD: Prefer uncontrolled inputs; controlled inputs cheap per keystroke
- MUST: Virtualize large lists (>50 items)
- MUST: Preload above-fold images; lazy-load the rest
- MUST: Prevent CLS (explicit image dimensions)
- SHOULD: `<link rel="preconnect">` for CDN domains
- SHOULD: Critical fonts: `<link rel="preload" as="font">` with `font-display: swap`

## Dark Mode & Theming

- MUST: `color-scheme: dark` on `<html>` for dark themes
- SHOULD: `<meta name="theme-color">` matches page background
- MUST: Native `<select>`: explicit `background-color` and `color` (Windows fix)

## Hydration

- MUST: Inputs with `value` need `onChange` (or use `defaultValue`)
- SHOULD: Guard date/time rendering against hydration mismatch

## Design

- SHOULD: Layered shadows (ambient + direct)
- SHOULD: Crisp edges via semi-transparent borders + shadows
- SHOULD: Nested radii: child ≤ parent; concentric
- SHOULD: Hue consistency: tint borders/shadows/text toward bg hue
- MUST: Accessible charts (color-blind-friendly palettes)
- MUST: Meet contrast—prefer [APCA](https://apcacontrast.com/) over WCAG 2
- MUST: Increase contrast on `:hover`/`:active`/`:focus`
- SHOULD: Match browser UI to bg
- SHOULD: Avoid dark color gradient banding (use background images when needed)

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
