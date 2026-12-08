#!/usr/bin/env bash
# Render .env.example into KEY=VALUE lines, overriding defaults from the GitHub
# Environment being built or deployed.
#
#   scripts/render-env.sh <example-file> build [Dockerfile]
#   scripts/render-env.sh <example-file> runtime
#
#   build    only VITE_* keys, one KEY=VALUE per line for `docker build --build-arg`.
#            With a Dockerfile, fails when a key has no matching ARG (docker would
#            drop it silently).
#   runtime  all other keys, for `docker run --env-file`
#
# Environment: for every KEY the workflow passes its secret as S_<KEY>
# (`S_KEY: ${{ secrets.KEY }}`, an empty string when the secret does not exist),
# and ALL_INPUTS holds static per-workflow defaults as a JSON object. The value is,
# in order: the secret, the input, the default from the example file. Comments and
# blank lines are dropped. The result goes to stdout.
#
# Secrets are passed one by one on purpose: workflows that dump the whole secrets
# context (toJSON(secrets)) are held for approval in this public repository. A key
# listed in the example file but not passed as S_<KEY> fails the step, so a new key
# cannot be silently ignored.
set -euo pipefail

example=${1:?usage: render-env.sh <example-file> <build|runtime> [Dockerfile]}
mode=${2:?usage: render-env.sh <example-file> <build|runtime> [Dockerfile]}
dockerfile=${3:-}
case "$mode" in build | runtime) ;; *) echo "mode must be build or runtime" >&2; exit 2 ;; esac

# jq reads this from its environment instead of its arguments.
export ALL_INPUTS=${ALL_INPUTS:-{\}}

while IFS= read -r line || [[ -n "$line" ]]; do
  [[ "$line" =~ ^[[:space:]]*# ]] && continue
  [[ -z "${line//[[:space:]]/}" ]] && continue
  if [[ ! "$line" =~ ^([A-Z][A-Z0-9_]*)=(.*)$ ]]; then
    echo "::error::Malformed line in $example: $line" >&2
    exit 1
  fi
  key=${BASH_REMATCH[1]}
  value=${BASH_REMATCH[2]}

  # Deploy and registry credentials must never be rendered into an env file,
  # whatever ends up listed in the example file.
  if [[ "$key" =~ ^(DEPLOY_|DOCKERHUB_|NPM_|GITHUB_|ACTIONS_|RUNNER_) ]]; then
    echo "::error::$key is a credential name and cannot be listed in $example" >&2
    exit 1
  fi
  if [[ "$mode" == build && "$key" != VITE_* ]]; then continue; fi
  if [[ "$mode" == runtime && "$key" == VITE_* ]]; then continue; fi

  if [[ "$mode" == build && -n "$dockerfile" ]] && ! grep -qE "^ARG ${key}(=|\$)" "$dockerfile"; then
    echo "::error::$key is listed in $example but $dockerfile has no 'ARG $key'" >&2
    exit 1
  fi

  secret_var="S_$key"
  if [[ ! -v "$secret_var" ]]; then
    echo "::error::$key is listed in $example but the workflow does not pass secrets.$key as $secret_var" >&2
    exit 1
  fi
  if [[ -n "${!secret_var}" ]]; then
    value=${!secret_var}
  # jq -e exits 1 on null, i.e. the key has no input.
  elif found=$(jq -rne --arg k "$key" '($ENV.ALL_INPUTS | fromjson) | if has($k) then .[$k] else null end'); then
    value=$found
  fi

  # Env files and build-args must be single-line.
  value=$(printf '%s' "$value" | tr '\n' ' ' | sed 's/[[:space:]]*$//')

  printf '%s=%s\n' "$key" "$value"
done < "$example"
