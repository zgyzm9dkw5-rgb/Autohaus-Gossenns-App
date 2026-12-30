> In this QA candidate, both referenced UI patches are already integrated. Do not apply them again. Run repository tests/leave-regression.mjs and tests/leave-admin-ui.mjs. SQL remains a separate reviewed proposal.

# PersonalPilot vacation allowance and approval hardening
2026-12-30. Source base: main 1a4a471da3cdd5a488ee0716232af9a0eef510d6 (index.html blob aabee4c7c7c41a1e0d134fbaf1a88e66f9473956), identical to rebuild d4c3fa15eb8425d3adc699e8ec0d98952019ba98.
 
## Scope
The earlier patch `personalpilot-leave-fixes-1a4a471d.patch` must be applied first. Then apply `personalpilot-leave-admin-ui.patch` against the resulting source. Both modify only index.html; the entitlement patch adds an admin panel, year selection, stored-value/default loading, save via RPC, race/error guards, and preserves OTP logic. The annual standard employee profile stays unchanged, while an administrator can edit any chosen year separately. Input supports 0–60 entitlement days and 0–365 carryover days, both in half-day steps.
 
The separately gated SQL proposal creates a dedicated non-exposed schema, restricted audit table, authenticated public SECURITY INVOKER wrapper for a private SECURITY DEFINER RPC with explicit active admin and same-company active target checks, validation, row locking and audit. It also adds a BEFORE UPDATE trigger on existing leave_requests that maintains compatibility with the current pending-only client review: active same-company admin must approve or reject pending only; cannot modify the original request fields; reviewed_by and reviewed_at are always server-owned. Does not alter OTP, profiles, existing allowance data, employee accounts, mail, or production source.
 
## Test only
Use a new local/test database with synthetic records; do not run the SQL on the shared production backend. These artifacts are not a production deployment.
 
```sh
# checkout exact base or verify equivalent index.html blob
git apply --unidiff-zero --check personalpilot-leave-fixes-1a4a471d.patch
git apply --unidiff-zero personalpilot-leave-fixes-1a4a471d.patch
git apply --unidiff-zero --check personalpilot-leave-admin-ui.patch
git apply --unidiff-zero personalpilot-leave-admin-ui.patch
node personalpilot-leave-tests-1a4a471d.mjs index.html
node personalpilot-leave-admin-ui-tests.mjs index.html
# local embedded-postgres package pinned to 17.12.0-beta.19
# set EMBEDDED_POSTGRES_ENTRY to absolute path to its dist/index.js
# choose a fresh local directory and unused loopback port
PG_TEST_PORT=15433 node personalpilot-leave-admin-db-tests.mjs personalpilot-leave-admin-proposal.sql fresh-local-pg
```
 
Tests performed: actual patch applied to scratch copy, Node regression and admin UI tests passed (isolated frontend functions with mocked DOM/Supabase); real PostgreSQL 17 test of SQL against synthetic schema mirroring the observed live columns/constraints/RLS passed, including authorization, year-specific upsert, unchanged default, audit old/new, invalid amounts, cross-company/anonymous/inactive rejection, review tampering rejection, server timestamps, and two-connection concurrent request review and allowance audit serialization.
 
## Remaining before production
- Review exact latest branch and latest DB schema, RPC names, grants, exposed schemas, existing triggers and any jobs that update leave_requests. Do not expose personalpilot_leave_private in Data API. Verify in independent real Supabase/PostgREST staging with real admin authorization and mocked/synthetic employee application, then run advisors and regression. Test browser UI (including mobile) through normal entry point. User authorization required before rollout; no existing data migrated.
- This is not a full database-side vacation ledger. Authoritative workday, cross-device overlap and entitlement ledger rules are separate implementation scope. Add further audited rules after business decisions (half-days, carryover, exceptions, old request handling), including employee-level locking and authoritative RLP workday allocation across years. Current patch preserves within-year stored days and shows negative allowance rather than hiding overspend. Server trigger intentionally blocks unauthorized status edits and arbitrary review fields, not vacation cancellation workflows. 
- Normal approval supports pending→approved/rejected only; any later cancellation/correction must be a separate audited authorized operation. Existing server jobs needing administrative backfills should have a dedicated reviewed mechanism; trigger rejects direct unauthenticated updates.
