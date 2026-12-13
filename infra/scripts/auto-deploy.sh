#!/usr/bin/env bash
# Local helper: deploy when AWS env config exists, otherwise skip with an alert.
#
# Usage:
#   auto-deploy.sh                          # readiness check only
#   auto-deploy.sh staging api=... web=...  # roll out when ready
#
# Looks for `.env.aws` at the repo root (see `.env.aws.example`).
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
check="$root/infra/scripts/check-aws-env.sh"
deploy="$root/infra/scripts/deploy.sh"

env_name=""
if [[ $# -gt 0 && "$1" != *=* ]]; then
  env_name="$1"
  shift
fi

# Soft + require credentials for a real local rollout. Missing config → alert, exit 0.
ready="false"
while IFS= read -r line; do
  printf '%s\n' "$line"
  case "$line" in
    READY=*) ready="${line#READY=}" ;;
    DEPLOY_ENVIRONMENT=*)
      if [[ -z "$env_name" ]]; then
        env_name="${line#DEPLOY_ENVIRONMENT=}"
      fi
      ;;
  esac
done < <("$check" --soft --require-role)

if [[ "$ready" != "true" ]]; then
  echo "Skipping deploy: AWS env file/config is missing. Copy .env.aws.example to .env.aws and add the required keys."
  exit 0
fi

env_name="${env_name:-staging}"

if [[ $# -eq 0 ]]; then
  echo "AWS deploy config is ready for '$env_name'."
  echo "Pass image args to roll out, e.g.:"
  echo "  $0 $env_name api=<ecr>/onetickets/api:<tag> web=<ecr>/onetickets/web:<tag>"
  exit 0
fi

exec "$deploy" "$env_name" "$@"
