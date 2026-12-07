# Shared environment for the how-to video server (sourced by prepare.sh and serve.sh).
# Same as scripts/e2e-server.sh: production build, deterministic mock LLM, synthetic data only,
# local (not demo) deployment so "Copy invite link" shows the link and sample files can be imported.
# Usage: DB=<database> . tutorials/env.sh
export DATABASE_URL="postgresql://aba_app:aba_app_dev@localhost:5432/$DB"
export DIRECT_DATABASE_URL="postgresql://aba_owner:aba_owner_dev@localhost:5432/$DB"
export LLM_PROVIDER=mock LLM_MODEL=mock-model SESSION_SECRET=tour-local-session-secret-0123456789abcdef
export NEXT_DIST_DIR=.next-tour NODE_ENV=production DEPLOYMENT=local
unset DEMO_MODE DEMO_PASSWORD
# Tours sign in many times from one address.
export AUTH_RATE_LIMIT_MAX=100000
