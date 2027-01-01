#!/usr/bin/env bash
# The livestore-docs Netlify env-var IaC (.infra/iac/netlify, OpenTofu). Needs `tofu` on PATH.
#   plan         read-only plan
#   apply        apply (only after plan shows "No changes" or the intended diff)
#   drift-check  plan with -detailed-exitcode, then assert the secret's shape against the API:
#                its resource ignores `secret_values`, which hides context changes from `plan`.
# Inputs come from TF_VAR_* when set (CI), else the Netlify CLI login and 1Password via op-proxy.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

case "${1:-}" in
  plan | apply | drift-check) ;;
  *) echo "Usage: netlify-iac.sh plan|apply|drift-check" >&2; exit 1 ;;
esac

cd .infra/iac/netlify || exit 1

if [ -z "${TF_VAR_netlify_api_token:-}" ]; then
  if [ -n "${NETLIFY_AUTH_TOKEN:-}" ]; then
    export TF_VAR_netlify_api_token="$NETLIFY_AUTH_TOKEN"
  else
    TF_VAR_netlify_api_token="$(jq -r '.users | to_entries[0].value.auth.token' "$HOME/.config/netlify/config.json")"
    export TF_VAR_netlify_api_token
  fi
fi

if [ -z "${TF_VAR_state_encryption_passphrase:-}" ]; then
  # Item: LiveStore vault / "livestore-tofu-state-encryption" / password.
  # Addressed by vault+item id (the name-based op:// path resolves unreliably
  # through op-proxy for this item).
  TF_VAR_state_encryption_passphrase="$(op-proxy read 'op://lyqreoqpojah7krktywucyjh5y/7daew6uco4ao4lpdrjpvutvjoi/password' --reason 'livestore netlify IaC state encryption' --cache 1d)"
  export TF_VAR_state_encryption_passphrase
fi

if [ -z "${TF_VAR_mxbai_api_key:-}" ]; then
  TF_VAR_mxbai_api_key="$(op-proxy read 'op://ialr3ed3depgv523r3bqojsyjq/6lpbvcuq6mdasuheabe3ms7rdm/djua6eaktvatttoxnu6e6qsqai' --reason 'livestore netlify IaC mxbai key' --cache 1d)"
  export TF_VAR_mxbai_api_key
fi

tofu init -input=false >/dev/null

case "${1:-}" in
  plan) tofu plan -input=false ;;
  apply) tofu apply -input=false ;;
  drift-check)
    tofu plan -input=false -detailed-exitcode

    expected_scopes="builds functions runtime"
    expected_contexts="branch-deploy deploy-preview dev production"
    drift=0

    for site in \
      abeae053-d336-480a-a0fe-f0aaaacaa74e \
      e02ba783-ea85-4be1-8b7f-c1b2b4d0d307; do
      body="$(curl -sS -H "Authorization: Bearer $TF_VAR_netlify_api_token" \
        "https://api.netlify.com/api/v1/accounts/livestore/env/MXBAI_API_KEY?site_id=$site")"

      actual_secret="$(printf '%s' "$body" | jq -r '.is_secret // false')"
      actual_scopes="$(printf '%s' "$body" | jq -r '[.scopes[]?] | sort | join(" ")')"
      actual_contexts="$(printf '%s' "$body" | jq -r '[.values[]?.context] | sort | join(" ")')"

      if [ "$actual_secret" != "true" ]; then
        echo "::error::MXBAI_API_KEY on $site is not stored as a secret (LS.DEL.INFRA-R06)"
        drift=1
      fi
      if [ "$actual_scopes" != "$expected_scopes" ]; then
        echo "::error::MXBAI_API_KEY scopes on $site are '$actual_scopes', expected '$expected_scopes'"
        drift=1
      fi
      if [ "$actual_contexts" != "$expected_contexts" ]; then
        echo "::error::MXBAI_API_KEY contexts on $site are '$actual_contexts', expected '$expected_contexts'"
        drift=1
      fi
    done

    if [ "$drift" -ne 0 ]; then
      echo "Secret env-var shape has drifted; see errors above."
      exit 1
    fi
    echo "Secret env-var shape matches on both docs surfaces."
    ;;
esac
