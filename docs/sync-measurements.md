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

The dashboard keeps visited months in tab memory. A new revision invalidates previously loaded months. Explore, Wrapped, exports and assistant purchase tools can request all pages, 1,000 rows at a time. A tab reload starts fresh. The first upgrade of a previously signed-in browser also uploads a recovery copy in bounded chunks. Recovery copies are included only on backup download.
