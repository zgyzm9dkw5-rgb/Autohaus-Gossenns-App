# PersonalPilot stability review (source only)

Base: main `1a4a471da3cdd5a488ee0716232af9a0eef510d6`, 30 December 2026. Preserve any subsequent visual redesign on main; merge individual tested functional changes rather than overwrite index.html. This candidate has not been merged, deployed, or connected to production.

## Changes

- Version the employee-access Edge source, invitation template, and code table definition. Failed, *definitively rejected* password updates can restore the same unexpired code using compare-and-set; ambiguous operations fail closed instead of silently reusing codes. Finalization status is checked and retried idempotently; partial inserts are recovered only for an identical, same-company managed account. Completed claims can be replaced immediately; ambiguous claims hold for 10 minutes, exceeding the documented hosted Edge worker limit of 400 seconds. No credentials or raw code stored in logs.
- New managed employee dashboard entry checks server readiness; the separately reviewed restrictive RLS and storage policies enforce readiness and current server session, not a user-editable flag.
- Correct annual leave calculation across years and RLP holidays, pagination, stored half-day adjustment and negative balance visibility; prevent accidental repeat review and overlapping known requests. Add administrator annual entitlement/carryover management UI and separately reviewed SQL. Worktime SQL protects start/end timestamps and concurrent updates; payroll metadata/Storage isolation is a separately reviewed SQL follow-up in this candidate.
- Add source-only CI regression on QA branches; no change to function deployment workflow or direct live configuration. Never dispatch deployment workflows from QA.

## Tests

`python scripts/check_app.py`, `node tests/employee-access.mjs`, `node tests/leave-regression.mjs index.html`, `node tests/leave-admin-ui.mjs index.html` passed on merged candidate. Real Chromium mobile viewport 390×844, pinned actual Supabase JS, all HTTP intercepted: 6/6 passed (74 requests, zero unknown network requests): admin create/reveal, OTP mismatch/wrong/pass/automatic login, number/password relogin and replay denial, admin reset/new password, bulk partial recovery, pending orphan refused dashboard.

Real isolated Supabase Auth v2.201.0 + PostgreSQL 17.12 + local SMTP catcher: actual legacy invitation/confirmation/password/relogin/reset/replay refusal, 3 consecutive invites and pending resend worked. Real personal-number managed alias/password/reset worked; old refresh and old access /user rejected and the old server session row was removed.

The reviewed Edge handler also passed combined real local Auth + PostgreSQL query adapter tests: concurrent redemption one winner, concurrent create one identity/profile/code, expiry, retry after injected DB code-insert failure, honest failure after injected activation-state write fault, real reset/session revocation, same-company admin checks, and five sequential employee accounts without SMTP. This adapter does not test the actual PostgREST HTTP wire protocol. Restrictive RLS tested in true PostgreSQL 17.12 against a synthetic schema with existing permissive policies: 8/8 pass (admin/legacy, pending, code table privacy/write denial, activation, stale session, inactive, managed orphan). Leave and worktime SQL separately passed real PostgreSQL 17.12 tests against synthetic schema, including two-connection races. Payroll proposal also passed synthetic real PostgreSQL 17.12 policy tests and the official Storage API helper passed mocked configuration tests; no actual Storage server or PDF operations were exercised.

See [local test runner](../tests/local/README.md) for reproduction and [reviewed SQL](reviewed-sql/README.md) for controlled staging and rollback. No claim is made that hosted production End-to-End has been verified.
