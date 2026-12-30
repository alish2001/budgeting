# Oversight - Budget Planner

A modern budgeting web application that helps you track expenses using the **50/30/20 rule** (50% Needs, 30% Wants, 20% Savings).

## Features

- See what you spend a month or a year, and what's left over
- Type `Groceries 550` and press Enter. Sums and `1200/yr` work too
- Enter a Canadian salary before tax, with an RRSP match, and get your take-home pay
- Track debts and see when they’re paid off
- See what you actually spent: import a bank CSV or type purchases in. Never part of a share link
- Explore spending at any level of detail, with finer tags from your own AI if you like (`⌘K`, “Explore spending”)
- List what you own, from a TFSA to a car, and see your net worth and where it’s heading
- **Plan**, **Flow** and **Future** views of the same numbers
- **Lab** to try a decision first: buy a car or a home, finance something, take a pay cut
- Undo anything, download backups
- Share a link that never sends your numbers to the server
- Share a Lab simulation as a link others can look around in, with your net worth left out unless you add it
- Try it with a sample plan; a short tour points out the rest
- `⌘K` for everything, `?` for the shortcuts
- Light and dark, phone and desktop

![The plan view](docs/screenshots/plan-light.png)

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) v1.1.0+
- Node.js v20.9.0+

### Installation

```bash
bun install
bun dev
```

Open [http://localhost:3000](http://localhost:3000)

### Production

```bash
bun run build
bun run start
```

### Permanent storage (optional)

Signed-out plans stay in the browser. On sign-in, an existing account replaces the guest plan. An empty account takes the guest plan. Signed-in edits live in memory until the database acknowledges them, so wait for saving to finish before leaving.

Apply migration 0011 before deploying the account client. For people upgrading while signed in, it stores the old financial keys in a private recovery copy before removing them from local storage. Download a backup to get these copies under `browserRecovery`. Each entry maps the original storage keys to their exact JSON strings. Start over also erases recovery copies.

```bash
docker compose up --build        # Postgres, login and the app on http://localhost:3000/rewind
```

Sign in as `demo@example.com` with `oversight-demo` to look around ten made-up years. To use another Postgres, build with
`NEXT_PUBLIC_BACKEND=on`, and set `DATABASE_URL`, `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` when it runs. On Neon, set `NEON_AUTH_BASE_URL` instead of the last two to use its hosted login.

Set `KEYS_SECRET` (`openssl rand -base64 32`) to let people save a Lunch Money key and stay in sync. It encrypts those keys, so keep it out of the database and give each environment its own. Without it, Oversight only offers a one-time import. On Vercel, tick **Production** only: previews make their own, and can’t open keys saved on the live site.

To try syncing with made-up money, run `bun src/backend/__tests__/fake-lunch-money.ts`, which says what to do next.

```bash
bun run db migrate               # create or update the tables
bun run db prices                # fetch exchange rates and work out loans and values again
LUNCH_MONEY_KEY=... bun run db lunch-money you@example.com   # the key is used once and never saved
bun run db assistant you@example.com                         # the assistant, and the say over who else has it
```

The assistant needs `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` (talking and dictation need the second), and is off for everyone until
someone switches it on for them. It stops at $5 a person and $10 in all each month, unless `ASSISTANT_PERSON_LIMIT` and `ASSISTANT_TOTAL_LIMIT` say otherwise. To try it without a key or a bill, set `ASSISTANT_MODEL=stand-in`.

`/rewind` on a site without a database runs the same Postgres tables inside the page, on made-up money.

## Tech Stack

- **Framework**: Next.js 16 (App Router, Turbopack)
- **Runtime**: Bun
- **Language**: TypeScript
- **Styling**: Tailwind CSS v4
- **UI**: ShadCN/UI (Radix UI)
- **Charts**: hand-built SVG
- **State**: React Context API

## Deployment

Configured for Vercel with Bun runtime. See `vercel.json` for configuration.

## Author

Ali Shariatmadari
