# Reviewed SQL proposals — NOT applied to production

These files are intentionally outside the automatic migration folder. They require separate review, independent real Supabase/PostgREST staging and explicit production rollout authorization. No production data was copied into or modified during tests.

Order for a staged test:

1. Verify the base schema already exists (profiles, companies, Auth, leave, work sessions, documents, storage). Verify all prerequisite migrations in the test project. Verify the historical `supabase/migrations/20261230105715_employee_access_codes_service_only.sql` matches the existing code table and grants; if already applied manually, reconcile migration history rather than blindly replacing it.
2. `01-employee-access-gate.sql`: additive restrictive policies for active account/managed activation and session validity. It preserves current existing permissive policies and legacy email/admin access. Never expose the private schema through Data API. Test admin, pending, activated, reset, revoked and inactive access, including storage.
3. `02-leave-admin.sql`: targeted annual entitlement/carryover RPC, audit table and pending-only review trigger. Test active admin and current business rules. It does not impose atomic leave overlap/entitlement rules across multiple devices.
4. `03-worktime.sql`: server-owned clock start/end and immutable event fields, active same-company access + existing one-open-session uniqueness. Test mobile clock start/stop and two concurrent devices.

Production-safe delivery order, if separately authorized: verify state and take a backup, deploy the reviewed `employee-access` function with gateway JWT verification **disabled** (redeem is public; admin actions validate bearer and active role inside the function), apply gate/leave/worktime SQL under a controlled migration, verify the live project with an authorized synthetic account or separately isolated project, then deploy the compatible UI. Do not invoke real employees or send mail to test a QA branch. Keep the existing production URL/branch untouched during review. A web preview alone does not guarantee database isolation. Configure an independent staging project in the isolated copy.

Roll back via a separately approved release: revert UI first to the last approved known version; restore a compatible known function version if needed. Do not delete the code table, employee profiles, auth accounts or audit logs. If a restrictive SQL policy alone must be removed, drop only the named new policies and function after dependencies are removed, understanding the security gate would be lost. Leave/worktime rollback removes the newly named trigger and RPC/function only, retains existing requests, sessions, balances and audit rows. Prefer a forward fix and keep security guards in place.

Scope: the personal-number workflow targets a single-company installation and requires no email provider. Multi-company account routing, additional abuse controls for broader deployments, and legacy email workflows are separate work.
