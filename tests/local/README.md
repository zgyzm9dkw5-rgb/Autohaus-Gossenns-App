# Isolated test harness

All identities, passwords, codes, DB data and mail recipients are synthetic. No real Auth credentials are needed. Do not point these scripts at any external or production project. Browser network is intercepted before navigating, service workers blocked, nonallowlisted requests aborted. Local Auth and PostgreSQL bind only 127.0.0.1. Test dependencies are pinned; downloading the public packages and Auth binary is required, not contacting the user's project. The scripts use Linux x86-64, Node 22+, Python/Playwright.

```sh
# from repository root
cd tests/local
npm ci --ignore-scripts
./node_modules/.bin/esbuild sdk-entry.mjs --bundle --platform=browser --format=esm --outfile=sdk.mjs
node --input-type=module -e "import chromium from '@sparticuz/chromium';console.log(await chromium.executablePath())"
# default browser path /tmp/chromium; override CHROMIUM_PATH if necessary
python candidate-browser-qa.py

# SQL tests use fresh local directories; no Unix sockets needed
node employee-access-rls.mjs
export EMBEDDED_POSTGRES_ENTRY="$PWD/node_modules/embedded-postgres/dist/index.js"
PG_TEST_PORT=15433 node leave-admin-db.mjs ../../docs/reviewed-sql/02-leave-admin.sql "/tmp/pp-leave-qa-$(date +%s)"
PG_TEST_PORT=15435 node worktime-db.mjs ../../docs/reviewed-sql/03-worktime.sql "/tmp/pp-time-qa-$(date +%s)"
PG_TEST_PORT=15435 node payroll-db.mjs ../../docs/reviewed-sql/04-payroll.sql "/tmp/pp-payroll-qa-$(date +%s)"
node payroll-bucket-tests.mjs

# official Supabase Auth release, pinned; extract to a fresh local path
mkdir -p /tmp/pp-gotrue-local
curl -fL https://github.com/supabase/auth/releases/download/v2.201.0/auth-v2.201.0-amd64.tar.xz -o /tmp/pp-gotrue-local/auth.tar.xz
printf '%s  %s\n' 6a2110cdb80b5931993e9def0c01c0e844d4aa5eef70753343d336c1dd87e63c /tmp/pp-gotrue-local/auth.tar.xz | sha256sum -c -
tar -xf /tmp/pp-gotrue-local/auth.tar.xz -C /tmp/pp-gotrue-local
GOTRUE_LOCAL_DIR=/tmp/pp-gotrue-local node real-auth-and-edge-qa.mjs
```

The embedded PG package reconstructs its symlinks locally. The Auth runner migrates a disposable instance, captures emails in memory and shuts down both servers, using synthetic DB/service credentials only. It tests the actual GoTrue API and actual SQL claims; a lightweight adapter substitutes for PostgREST, not the database or Auth. The browser test uses real app HTML and real SDK but fake intercepted Auth/REST/function responses. The isolated SQL tests mirror relevant policy patterns, not the full hosted schema.
