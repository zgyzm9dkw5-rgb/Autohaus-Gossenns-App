# Payroll PDF policy proposal — isolated tests only

The proposed private trigger validates an active same-company administrator, employee and uploader, expected document path and matching Storage object metadata, and valid month/year. It preserves immutable document identity and server timestamps. Restrictive metadata and Storage policies compose with existing tenant and activation restrictions; they do not replace them or affect other buckets. Authorized administrators may manage legitimate historical documents and unlinked uploads. Existing records are not modified.

Actual PostgreSQL 17 tests used a synthetic schema to verify company isolation, published-only employee document access, pending/inactive denial, administrator upload/cleanup, history handling, path/metadata checks and composition with a readiness policy. No real documents or Storage operations were used.

## Bucket configuration (separate staging operation)

Supabase specifies that storage schema records are read-only: [Storage schema design](https://supabase.com/docs/guides/storage/schema/design). Use official Storage API [updateBucket](https://supabase.com/docs/reference/javascript/storage-updatebucket) for bucket restrictions.

The helper `tests/local/payroll-bucket-config.mjs` accepts only an explicitly authorized independent-staging Storage client; it has no embedded credentials, client creation or auto-execution. It refuses unexpected public/missing state, sets private PDF-only 25 MiB, and verifies the returned settings. Its tests use a mock client.

On an independently provisioned Supabase test stack the declarative configuration equivalent is:

```toml
[storage.buckets.payroll-pdfs]
public = false
file_size_limit = "25MiB"
allowed_mime_types = ["application/pdf"]
```

Review global size limit and independent staging settings. MIME restrictions enforce declared content type, not a byte-level or malware scan; those further server-side controls and publication workflow lifecycle are separate work.

## Reproduce

From repository root, `node tests/local/payroll-bucket-tests.mjs` requires no dependencies or network. For isolated SQL testing, use the pinned embedded Postgres package and a fresh loopback-only database:

```sh
cd tests/local
export EMBEDDED_POSTGRES_ENTRY="$PWD/node_modules/embedded-postgres/dist/index.js"
PG_TEST_PORT=15435 node payroll-db.mjs ../../docs/reviewed-sql/04-payroll.sql "/tmp/pp-payroll-qa-$(date +%s)"
```

Before separately authorized rollout, review the real staging schema and existing policies, use count-only data checks, test actual PDF upload/download and access denial with synthetic accounts, and verify cleanup. Do not execute the Storage helper on a shared production client. The SQL proposal is not applied automatically and preserves records.
