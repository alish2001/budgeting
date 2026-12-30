# Measuring import and edit costs

The benchmark used synthetic data on an isolated local PostgreSQL 19 beta server with Bun 1.5.0. It exercises the saved-key writer, starting with an empty plan. It excludes HTTP, pricing refresh, provider latency and database CPU. Process CPU is the sum of user and system time. These figures describe a single local run and cannot predict Vercel charges.

| Operation | Elapsed | Application CPU | Process RSS after operation |
| --- | ---: | ---: | ---: |
| First 50,000 purchases | 12.59 s | 3.10 s | 218 MiB |
| Next 620 unchanged purchases | 279 ms | 36 ms | 222 MiB |

The old deletion lookup alone ran for over 60 seconds before the benchmark was canceled. The revised lookup uses two non-null exclusion sets. Sorting into a plan reads its rules without reconstructing every purchase. Pairing skips a scan if nothing needs pairing.

The separate wire-format test in `src/lib/__tests__/spending-patch.test.ts` includes long UTF-8 notes. A 29,038,930-byte snapshot produced a 105-byte patch for one amount edit and 57 batches for an initial upload. The largest transaction patch was 512,020 bytes. Headers and other plan metadata are extra.

For hosted validation use a preview account with synthetic data. Compare function CPU, duration, memory and traffic for an initial import, an unchanged sync, and one edit. Record response sizes and counts only. Avoid logging credentials and purchase data.

## Account reads and edits

A production Next.js build with an authenticated synthetic account and 50,000 purchases on the local PostgreSQL fixture returned these uncompressed JSON body sizes. These exclude headers and are independent of Vercel billing.

| Request | Upload | Download |
| --- | ---: | ---: |
| Dashboard, 600 purchases in the selected month | 0 B | 112,654 B |
| Same scope and revision, HTTP 304 | 0 B | 0 B |
| Change one amount | 234 B | 14 B |
| Check after saving, HTTP 304 | 0 B | 0 B |

The dashboard keeps visited months in tab memory. A new revision invalidates previously loaded months. Explore, Wrapped and exports can request all pages, 1,000 rows at a time. A tab reload starts fresh.

## The assistant’s purchase tools

Before (`main` at 52b1d0f, purchases worked out in the page) and after (worked out in the database), on an account with 50,000 made-up purchases over five years. One run each of a production build in Chromium, with the site and PostgreSQL 16 on the same computer, so there is no network delay in it. The model is played by a script and its own time and traffic are left out.

| Request | Until it’s done | Requests | Sent | Received | Statements | Database | Server CPU | Page |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Groceries last year | 6.4 s → 381 ms | 51 → 2 | 0 B → 137 B | 1.0 MB → 1.8 KB | 821 → 21 | 4.4 s → 129 ms | 1.2 s → 40 ms | 1.7 s → 527 ms |
| One shop, 4,000 purchases | 6.6 s → 1.4 s | 55 → 3 | 577 KB → 425 B | 1.0 MB → 2.7 KB | 879 → 52 | 4.2 s → 460 ms | 1.1 s → 40 ms | 2.1 s → 1.3 s |
| Undo it | 474 ms → 419 ms | 4 → 1 | 505 KB → 132 B | 2.7 KB → 1.1 KB | 57 → 22 | 136 ms → 210 ms | 70 ms → 20 ms | 624 ms → 767 ms |
| Redo it | 387 ms → 357 ms | 4 → 1 | 577 KB → 133 B | 2.7 KB → 1.1 KB | 58 → 22 | 176 ms → 154 ms | 330 ms → 20 ms | 608 ms → 719 ms |
| 100 shops at once | 10.9 s → 1.9 s | 55 → 3 | 618 KB → 4.7 KB | 1.0 MB → 3.2 KB | 879 → 52 | 4.8 s → 608 ms | 1.3 s → 50 ms | 5.1 s → 1.5 s |
| Describe 100 shops | 37.6 s → 892 ms | 52 → 3 | 11.4 KB → 4.6 KB | 1.0 MB → 4.2 KB | 845 → 64 | 4.3 s → 224 ms | 1.4 s → 60 ms | 32.6 s → 674 ms |
| Find and link transfers | 8.9 s → 1.9 s | 52 → 4 | 157 KB → 341 B | 1.0 MB → 4.4 KB | 838 → 68 | 4.0 s → 745 ms | 860 ms → 120 ms | 4.4 s → 1.3 s |

Sent and received are bodies as they travel, compressed where the server compresses them. The first request of each run used to download every purchase: 8.5 MB before compression. Page is time the browser spent working. Times vary by some tens of milliseconds from run to run, which is about the difference in “Undo it” and “Redo it”; what those save is the 500 KB upload.

To measure again, on a database with nobody real in it and `pg_stat_statements` on:

```sh
bun scripts/measure/seed.ts someone@example.com
node scripts/measure/assistant.mjs http://localhost:3000 someone@example.com <password> /tmp/result.json
```
