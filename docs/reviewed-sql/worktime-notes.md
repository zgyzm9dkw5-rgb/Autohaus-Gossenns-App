# PersonalPilot work-time hardening — independent proposal
No live database or repository changes. Synthetic PostgreSQL 17 migration test passed on separate local instance.
 
## Compatible with current UI
The existing `clockIn` inserts only company and employee IDs; `clockOut` sends a non-null device timestamp indicating intent to finish. Trigger stamps start/created/end from the PostgreSQL server clock, rejects cross-company and spoofed employees/inactive profiles, only closes open own sessions, preserves immutable IDs, owner, start, created time and note. Existing unique partial index (one open per employee) and range check remain unchanged. Two-connection synthetic test proved one start succeeds, duplicate fails 23505, and only one close changes a row.
 
## Reproduce in independent local PostgreSQL only
Requires embedded-postgres pinned 17.12.0-beta.19 and Node. Set EMBEDDED_POSTGRES_ENTRY to the absolute package dist/index.js, then choose unused loopback port and fresh DB path:
 
```sh
PG_TEST_PORT=15435 node personalpilot-worktime-db-tests.mjs personalpilot-worktime-proposal.sql fresh-local-pg
```
 
Test uses minimal synthetic schema, matching observed work_sessions constraints and RLS; test password is local synthetic, no service credentials. Tested malicious client timestamps, immutable start/note, inactive/cross-company/spoof, own admin clock, other employee access, concurrent starts/ends. No frontend or live Supabase integration tested.
 
## Rollout
Review exact latest schema and OTP RLS policies before applying to a completely separate Supabase staging project. Trigger uses independent non-exposed schema and does not replace existing/OTP RLS. Check server jobs that write work_sessions, since automatic/direct maintenance writes without auth.uid are intentionally denied. Existing records are not modified; if a legacy open session starts in future, close rejects until a reviewed correction rather than silently fabricating time. This does not add pauses, manual corrections, time export, or payroll computation. Those need explicit policy and audited operations; do not claim these features complete. Production rollout requires separate approval and actual browser test with synthetic accounts.
