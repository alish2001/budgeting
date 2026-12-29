# Oversight - Budget Planner

A modern budgeting web application that helps you track expenses using the **50/30/20 rule** (50% Needs, 30% Wants, 20% Savings).

## Features

- See what you spend a month or a year, and what's left over
- Type `Groceries 550` and press Enter. Sums and `1200/yr` work too
- Enter a Canadian salary before tax, with an RRSP match, and get your take-home pay
- Track debts and see when they’re paid off
- See what you actually spent: import a bank CSV or type purchases in. Never part of a share link
- Explore spending at any level of detail, from a file your own AI tags (`⌘K`, “Explore spending”)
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
