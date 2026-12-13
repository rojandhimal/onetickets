#!/usr/bin/env bash
# Decide whether AWS deploy config is ready.
#
# Exit codes:
#   0  ready to deploy (prints READY=true)
#   0  not ready, but --soft was passed (prints READY=false and an alert)
#   2  not ready and --soft was not passed
#
# Looks for, in order:
#   1. Already-exported environment variables
#   2. A local .env.aws file (repo root, or path in AWS_ENV_FILE)
#
# Usage:
#   check-aws-env.sh [--soft] [--env-file PATH] [--require-role]
set -euo pipefail

soft=0
require_role=0
env_file="${AWS_ENV_FILE:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --soft) soft=1; shift ;;
    --require-role) require_role=1; shift ;;
    --env-file)
      env_file="${2:?--env-file needs a path}"
      shift 2
      ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
if [[ -z "$env_file" ]]; then
  if [[ -f "$repo_root/.env.aws" ]]; then
    env_file="$repo_root/.env.aws"
  fi
fi

# Load KEY=VALUE lines without executing the file. Skips comments and blanks.
load_env_file() {
  local file="$1" line key value
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    [[ "$line" == *"="* ]] || continue
    key="${line%%=*}"
    value="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    key="${key#"${key%%[![:space:]]*}"}"
    # Strip matching single/double quotes around the value.
    if [[ "$value" == \"*\" && "$value" == *\" ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
      value="${value:1:${#value}-2}"
    fi
    # Skip blank placeholders from the example file so real values can win.
    [[ -z "$value" ]] && continue
    # Do not override variables already set in the environment.
    if [[ -z "${!key+x}" ]]; then
      printf -v "$key" '%s' "$value"
      export "${key?}"
    fi
  done <"$file"
}

if [[ -n "$env_file" ]]; then
  if [[ ! -f "$env_file" ]]; then
    echo "::warning title=AWS env file missing::Expected AWS env file at $env_file but it was not found. See .env.aws.example."
    if [[ "$soft" -eq 1 ]]; then
      echo "READY=false"
      exit 0
    fi
    exit 2
  fi
  load_env_file "$env_file"
  echo "Loaded AWS env from $env_file"
fi

missing=()
enabled="${DEPLOY_ENABLED:-false}"

if [[ "$enabled" != "true" ]]; then
  missing+=("DEPLOY_ENABLED=true")
fi

# Region has a Sydney default in CI; only require it for local --require-role runs.
if [[ -z "${AWS_REGION:-}" ]]; then
  if [[ "$require_role" -eq 1 ]]; then
    missing+=("AWS_REGION")
  else
    export AWS_REGION=ap-southeast-2
  fi
fi

# Role/keys live on the GitHub *environment* (staging/production), not always at
# repository scope. Only enforce them when the caller asks (--require-role) —
# typically the local auto-deploy helper before calling deploy.sh.
if [[ "$require_role" -eq 1 ]]; then
  if [[ -z "${AWS_DEPLOY_ROLE_ARN:-}" && -z "${AWS_ACCESS_KEY_ID:-}" && -z "${AWS_PROFILE:-}" ]]; then
    missing+=("AWS_DEPLOY_ROLE_ARN (or AWS_ACCESS_KEY_ID / AWS_PROFILE for local CLI)")
  fi
fi

if [[ ${#missing[@]} -gt 0 ]]; then
  msg="AWS deploy config is not ready. Missing: ${missing[*]}. Copy .env.aws.example to .env.aws (or set the matching GitHub variables) when you have AWS keys/accounts. Deploy bypassed."
  if [[ "$soft" -eq 1 ]]; then
    echo "::warning title=AWS deploy skipped::$msg"
    echo "READY=false"
    exit 0
  fi
  echo "error: $msg" >&2
  exit 2
fi

echo "READY=true"
echo "DEPLOY_ENVIRONMENT=${DEPLOY_ENVIRONMENT:-staging}"
echo "AWS_REGION=${AWS_REGION}"
