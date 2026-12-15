#!/usr/bin/env bash
set -uo pipefail

# @GHOST AI — One-Time Google Cloud & Firebase Launch Setup Script
# Dry-run by default. Pass --apply to execute changes.
# Safe & idempotent: merges authorized domains (never overwrites), skips already-configured TTLs/budgets/IAM,
# grants ONLY roles/datastore.user, and never creates or prints service account keys or tokens.

DEFAULT_PROJECT_ID="robotic-enterprise-1kpm1"
DEFAULT_DATABASE_ID="ai-studio-01f90410-9618-46e4-bfd5-5a4bb161cafc"
DEFAULT_BUDGET_AMOUNT="25USD"
BUDGET_DISPLAY_NAME="ghost-ai-launch-guard"

APPLY=false
NON_INTERACTIVE=false
PROJECT_ID="${DEFAULT_PROJECT_ID}"
DATABASE_ID="${DEFAULT_DATABASE_ID}"
HOSTS_CSV=""
SERVICE_ACCOUNT=""
BILLING_ACCOUNT=""
BUDGET_AMOUNT="${DEFAULT_BUDGET_AMOUNT}"

STEP_RESULTS=()

print_usage() {
  cat <<'EOF'
Usage: bash scripts/launch-setup.sh [OPTIONS]

Dry-run is the default mode. No Cloud changes are made unless --apply is passed.

Options:
  --apply                      Execute changes (omit for dry-run preview)
  --project=ID                 GCP / Firebase project ID (default: robotic-enterprise-1kpm1)
  --database=ID                Firestore database ID (default: ai-studio-01f90410-9618-46e4-bfd5-5a4bb161cafc)
  --hosts=H1,H2                Comma-separated hostnames to merge into Firebase Authorized Domains
  --service-account=EMAIL      Cloud Run runtime service account email to grant roles/datastore.user
  --billing-account=ID         Optional GCP billing account ID (e.g. 012345-6789AB-CDEF01)
  --budget-amount=AMOUNT       Optional monthly budget target when --billing-account is set (default: 25USD)
  --non-interactive            Do not prompt for missing inputs
  -h, --help                   Show this help message
EOF
}

for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=true ;;
    --non-interactive) NON_INTERACTIVE=true ;;
    --project=*) PROJECT_ID="${arg#*=}" ;;
    --database=*) DATABASE_ID="${arg#*=}" ;;
    --hosts=*) HOSTS_CSV="${arg#*=}" ;;
    --service-account=*) SERVICE_ACCOUNT="${arg#*=}" ;;
    --billing-account=*) BILLING_ACCOUNT="${arg#*=}" ;;
    --budget-amount=*) BUDGET_AMOUNT="${arg#*=}" ;;
    -h|--help)
      print_usage
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      print_usage >&2
      exit 1
      ;;
  esac
done

prompt_if_empty() {
  local var_name="$1"
  local prompt_text="$2"
  local default_val="$3"
  local current_val="${!var_name}"
  if [[ -n "$current_val" || "$NON_INTERACTIVE" == "true" || ! -t 0 ]]; then
    if [[ -z "$current_val" ]]; then
      printf -v "$var_name" '%s' "$default_val"
    fi
    return 0
  fi
  local reply=""
  if [[ -n "$default_val" ]]; then
    read -r -p "${prompt_text} [${default_val}]: " reply || true
    printf -v "$var_name" '%s' "${reply:-$default_val}"
  else
    read -r -p "${prompt_text}: " reply || true
    printf -v "$var_name" '%s' "$reply"
  fi
}

# Interactive prompts when invoked without full flags in Cloud Shell
if [[ "$NON_INTERACTIVE" == "false" && -t 0 ]]; then
  if [[ "$PROJECT_ID" == "$DEFAULT_PROJECT_ID" ]]; then
    read -r -p "GCP / Firebase Project ID [${PROJECT_ID}]: " reply || true
    PROJECT_ID="${reply:-$PROJECT_ID}"
  fi
  if [[ "$DATABASE_ID" == "$DEFAULT_DATABASE_ID" ]]; then
    read -r -p "Firestore Database ID [${DATABASE_ID}]: " reply || true
    DATABASE_ID="${reply:-$DATABASE_ID}"
  fi
  prompt_if_empty HOSTS_CSV "Published hostname(s) to authorize (comma-separated, e.g. your-app.ai.studio)" ""
  prompt_if_empty SERVICE_ACCOUNT "Runtime service account email for roles/datastore.user (optional, leave blank to skip)" ""
  prompt_if_empty BILLING_ACCOUNT "Billing Account ID for monthly budget alert (optional, leave blank to skip)" ""
  if [[ -n "$BILLING_ACCOUNT" && "$BUDGET_AMOUNT" == "$DEFAULT_BUDGET_AMOUNT" ]]; then
    read -r -p "Monthly budget amount [${BUDGET_AMOUNT}]: " reply || true
    BUDGET_AMOUNT="${reply:-$BUDGET_AMOUNT}"
  fi
fi

record_step() {
  local status="$1"
  local label="$2"
  local detail="$3"
  STEP_RESULTS+=("${status}|${label}|${detail}")
}

require_gcloud() {
  if ! command -v gcloud >/dev/null 2>&1; then
    echo "ERROR: gcloud CLI is not installed in PATH. Run this script inside Google Cloud Shell or install the Google Cloud CLI." >&2
    exit 1
  fi
}

diagnose_iam_hint() {
  local err_text="$1"
  local fallback_role="$2"
  if echo "$err_text" | grep -qiE 'PERMISSION_DENIED|403|does not have permission|not authorized'; then
    echo "Missing IAM permission. Required role: ${fallback_role}"
  else
    echo "Command failed: $(echo "$err_text" | tail -n 3 | tr '\n' ' ')"
  fi
}

normalize_host_entry() {
  local raw="$1"
  local cleaned
  cleaned="${raw#https://}"
  cleaned="${cleaned#http://}"
  cleaned="${cleaned%%/*}"
  cleaned="${cleaned%%:*}"
  cleaned="$(echo "$cleaned" | tr '[:upper:]' '[:lower:]' | xargs)"
  if [[ "$cleaned" =~ ^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$ ]]; then
    echo "$cleaned"
  fi
}

echo "================================================================="
echo "@GHOST AI Launch Setup ($([[ "$APPLY" == "true" ]] && echo "APPLY MODE" || echo "DRY-RUN MODE"))"
echo "  Project ID:        ${PROJECT_ID}"
echo "  Firestore DB:      ${DATABASE_ID}"
echo "  Hosts to merge:    ${HOSTS_CSV:-<none specified>}"
echo "  Service account:   ${SERVICE_ACCOUNT:-<none specified>}"
echo "  Billing account:   ${BILLING_ACCOUNT:-<none specified>}"
if [[ -n "$BILLING_ACCOUNT" ]]; then
  echo "  Budget target:     ${BUDGET_AMOUNT} (alerts at 50%, 90%, 100%)"
fi
echo "================================================================="
echo ""

if [[ "$APPLY" == "true" ]]; then
  require_gcloud
fi

# ------------------------------------------------------------------------------
# Step 1: Enable required Google Cloud APIs
# ------------------------------------------------------------------------------
APIS=("firestore.googleapis.com" "identitytoolkit.googleapis.com")
if [[ -n "$BILLING_ACCOUNT" ]]; then
  APIS+=("billingbudgets.googleapis.com")
fi

echo "[1/5] Enable required APIs: ${APIS[*]}"
if [[ "$APPLY" == "false" ]]; then
  echo "  DRY-RUN: gcloud services enable ${APIS[*]} --project=\"${PROJECT_ID}\""
  record_step "SKIPPED" "Enable APIs" "Dry-run preview only"
else
  if err_out="$(gcloud services enable "${APIS[@]}" --project="${PROJECT_ID}" 2>&1)"; then
    echo "  Done."
    record_step "DONE" "Enable APIs" "${APIS[*]}"
  else
    hint="$(diagnose_iam_hint "$err_out" "roles/serviceusage.serviceUsageAdmin")"
    echo "  FAILED: $hint" >&2
    record_step "FAILED" "Enable APIs" "$hint"
  fi
fi

# ------------------------------------------------------------------------------
# Step 2: Merge hostnames into existing Firebase Authorized Domains
# ------------------------------------------------------------------------------
echo ""
echo "[2/5] Merge hostnames into Firebase Authorized Domains (non-destructive PATCH)"
CLEAN_HOSTS=()
if [[ -n "$HOSTS_CSV" ]]; then
  IFS=',' read -r -a RAW_HOST_ARRAY <<< "$HOSTS_CSV"
  for h in "${RAW_HOST_ARRAY[@]}"; do
    norm="$(normalize_host_entry "$h")"
    if [[ -n "$norm" ]]; then
      CLEAN_HOSTS+=("$norm")
    elif [[ -n "$(echo "$h" | xargs)" ]]; then
      echo "  Warning: ignoring invalid hostname '$h'" >&2
    fi
  done
fi

if [[ ${#CLEAN_HOSTS[@]} -eq 0 ]]; then
  echo "  Skipped: no --hosts provided."
  record_step "SKIPPED" "Firebase Authorized Domains" "No hostnames provided"
else
  IDP_URL="https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT_ID}/config"
  ACCESS_TOKEN=""
  if command -v gcloud >/dev/null 2>&1; then
    ACCESS_TOKEN="$(gcloud auth print-access-token 2>/dev/null || true)"
  fi

  if [[ "$APPLY" == "false" ]]; then
    echo "  DRY-RUN: Read-only check against ${IDP_URL}"
    if [[ -n "$ACCESS_TOKEN" ]]; then
      CONFIG_RESP_FILE="$(mktemp)"
      HTTP_CODE="$(curl -sS -o "$CONFIG_RESP_FILE" -w '%{http_code}' -H "Authorization: Bearer ${ACCESS_TOKEN}" "${IDP_URL}" || echo "000")"
      if [[ "$HTTP_CODE" == "200" ]]; then
        NEW_HOSTS_JOINED="$(IFS=','; echo "${CLEAN_HOSTS[*]}")"
        PREVIEW_OUT="$(python3 - "$CONFIG_RESP_FILE" "$NEW_HOSTS_JOINED" <<'PYEOF'
import json, sys
with open(sys.argv[1], 'r', encoding='utf-8') as f:
    cfg = json.load(f)
existing = cfg.get('authorizedDomains') or []
incoming = [h.strip().lower() for h in sys.argv[2].split(',') if h.strip()]
merged = list(existing)
existing_lower = {d.strip().lower() for d in existing}
for h in incoming:
    if h not in existing_lower:
        merged.append(h)
        existing_lower.add(h)
print("Before authorizedDomains:", json.dumps(existing))
print("After  authorizedDomains:", json.dumps(merged))
PYEOF
)"
        rm -f "$CONFIG_RESP_FILE"
        echo "  $PREVIEW_OUT" | sed 's/^/  /'
      else
        rm -f "$CONFIG_RESP_FILE"
        echo "  DRY-RUN: Unable to preview live list (HTTP ${HTTP_CODE}); would GET authorizedDomains and merge [${CLEAN_HOSTS[*]}]."
      fi
    else
      echo "  DRY-RUN: GET  ${IDP_URL}"
      echo "  DRY-RUN: Merge [${CLEAN_HOSTS[*]}] into existing authorizedDomains (preserving existing entries)"
      echo "  DRY-RUN: PATCH ${IDP_URL}?updateMask=authorizedDomains"
    fi
    unset ACCESS_TOKEN
    record_step "SKIPPED" "Firebase Authorized Domains" "Dry-run preview (${CLEAN_HOSTS[*]})"
  elif [[ -z "$ACCESS_TOKEN" ]]; then
    echo "  FAILED: Could not obtain gcloud access token. Run 'gcloud auth login'." >&2
    record_step "FAILED" "Firebase Authorized Domains" "Missing gcloud auth session"
  else
    CONFIG_RESP_FILE="$(mktemp)"
    HTTP_CODE="$(curl -sS -o "$CONFIG_RESP_FILE" -w '%{http_code}' -H "Authorization: Bearer ${ACCESS_TOKEN}" "${IDP_URL}" || echo "000")"

    if [[ "$HTTP_CODE" != "200" ]]; then
      ERR_BODY="$(cat "$CONFIG_RESP_FILE" 2>/dev/null || true)"
      rm -f "$CONFIG_RESP_FILE"
      hint="$(diagnose_iam_hint "$ERR_BODY" "roles/firebaseauth.admin")"
      echo "  FAILED (HTTP ${HTTP_CODE}): ${hint}" >&2
      record_step "FAILED" "Firebase Authorized Domains" "HTTP ${HTTP_CODE}: ${hint}"
    else
      NEW_HOSTS_JOINED="$(IFS=','; echo "${CLEAN_HOSTS[*]}")"
      MERGE_OUTPUT="$(python3 - "$CONFIG_RESP_FILE" "$NEW_HOSTS_JOINED" <<'PYEOF'
import json, sys
with open(sys.argv[1], 'r', encoding='utf-8') as f:
    cfg = json.load(f)
existing = cfg.get('authorizedDomains') or []
incoming = [h.strip().lower() for h in sys.argv[2].split(',') if h.strip()]
merged = list(existing)
added = []
existing_lower = {d.strip().lower() for d in existing}
for h in incoming:
    if h not in existing_lower:
        merged.append(h)
        added.append(h)
        existing_lower.add(h)
if len(existing) == 0:
    print("EMPTY_BEFORE")
elif not added:
    print("NO_CHANGES:" + json.dumps(existing))
else:
    print("BEFORE:" + json.dumps(existing))
    print("AFTER:" + json.dumps(merged))
    print("PATCH_JSON:" + json.dumps({"authorizedDomains": merged}))
PYEOF
)"
      rm -f "$CONFIG_RESP_FILE"

      if [[ "$MERGE_OUTPUT" == "EMPTY_BEFORE" ]]; then
        echo "  FAILED: Refusing to PATCH because existing authorizedDomains list is empty; verify project/API permissions before updating." >&2
        record_step "FAILED" "Firebase Authorized Domains" "Empty Before list (aborted to avoid overwriting defaults)"
      elif [[ "$MERGE_OUTPUT" == NO_CHANGES:* ]]; then
        echo "  Skipped: all requested domains already exist in authorizedDomains."
        echo "  Current authorizedDomains: ${MERGE_OUTPUT#NO_CHANGES:}"
        record_step "SKIPPED" "Firebase Authorized Domains" "All domains already present"
      elif echo "$MERGE_OUTPUT" | grep -q '^PATCH_JSON:'; then
        BEFORE_LIST="$(echo "$MERGE_OUTPUT" | sed -n 's/^BEFORE://p')"
        AFTER_LIST="$(echo "$MERGE_OUTPUT" | sed -n 's/^AFTER://p')"
        PATCH_BODY="$(echo "$MERGE_OUTPUT" | sed -n 's/^PATCH_JSON://p')"
        echo "  Before authorizedDomains: ${BEFORE_LIST}"
        echo "  After  authorizedDomains: ${AFTER_LIST}"
        PATCH_RESP_FILE="$(mktemp)"
        PATCH_CODE="$(curl -sS -X PATCH -o "$PATCH_RESP_FILE" -w '%{http_code}' \
          -H "Authorization: Bearer ${ACCESS_TOKEN}" \
          -H "Content-Type: application/json" \
          -d "$PATCH_BODY" \
          "${IDP_URL}?updateMask=authorizedDomains" || echo "000")"
        if [[ "$PATCH_CODE" == "200" ]]; then
          rm -f "$PATCH_RESP_FILE"
          echo "  Done: merged [${CLEAN_HOSTS[*]}] into authorizedDomains."
          record_step "DONE" "Firebase Authorized Domains" "Merged ${CLEAN_HOSTS[*]}"
        else
          PATCH_ERR="$(cat "$PATCH_RESP_FILE" 2>/dev/null || true)"
          rm -f "$PATCH_RESP_FILE"
          hint="$(diagnose_iam_hint "$PATCH_ERR" "roles/firebaseauth.admin")"
          echo "  FAILED (HTTP ${PATCH_CODE}): ${hint}" >&2
          record_step "FAILED" "Firebase Authorized Domains" "HTTP ${PATCH_CODE}: ${hint}"
        fi
      else
        echo "  FAILED: unable to parse Identity Toolkit response." >&2
        record_step "FAILED" "Firebase Authorized Domains" "JSON parse error"
      fi
    fi
    unset ACCESS_TOKEN
  fi
fi

# ------------------------------------------------------------------------------
# Step 3: Create Firestore TTL policies on expiresAt
# ------------------------------------------------------------------------------
echo ""
echo "[3/5] Configure Firestore TTL policies on expiresAt (rateWindows, quotas, globalQuotas)"
TTL_GROUPS=("rateWindows" "quotas" "globalQuotas")
for grp in "${TTL_GROUPS[@]}"; do
  if [[ "$APPLY" == "false" ]]; then
    echo "  DRY-RUN: gcloud firestore fields ttls update expiresAt --project=\"${PROJECT_ID}\" --database=\"${DATABASE_ID}\" --collection-group=\"${grp}\" --enable-ttl"
    record_step "SKIPPED" "Firestore TTL (${grp}.expiresAt)" "Dry-run preview"
    continue
  fi

  EXISTING_TTL="$(gcloud firestore fields ttls list \
    --project="${PROJECT_ID}" \
    --database="${DATABASE_ID}" \
    --collection-group="${grp}" \
    --format="value(name,ttlConfig.state)" 2>/dev/null || true)"

  if echo "$EXISTING_TTL" | grep -qE 'fields/expiresAt.*(ACTIVE|CREATING)'; then
    echo "  Skipped (${grp}): expiresAt TTL already enabled."
    record_step "SKIPPED" "Firestore TTL (${grp}.expiresAt)" "Already ACTIVE/CREATING"
    continue
  fi

  if err_out="$(gcloud firestore fields ttls update expiresAt \
    --project="${PROJECT_ID}" \
    --database="${DATABASE_ID}" \
    --collection-group="${grp}" \
    --enable-ttl 2>&1)"; then
    echo "  Done (${grp}): TTL enabled on expiresAt (CREATING is normal while provisioning)."
    record_step "DONE" "Firestore TTL (${grp}.expiresAt)" "Enabled"
  else
    hint="$(diagnose_iam_hint "$err_out" "roles/datastore.owner")"
    echo "  FAILED (${grp}): ${hint}" >&2
    record_step "FAILED" "Firestore TTL (${grp}.expiresAt)" "$hint"
  fi
done

# ------------------------------------------------------------------------------
# Step 4: Optional Monthly Billing Budget Alert (50%, 90%, 100%)
# ------------------------------------------------------------------------------
echo ""
echo "[4/5] Monthly Billing Budget Alert (50%, 90%, 100%, optional)"
if [[ -z "$BILLING_ACCOUNT" ]]; then
  echo "  Skipped: no --billing-account provided."
  record_step "SKIPPED" "Billing Budget Alert" "No billing account specified"
elif [[ "$APPLY" == "false" ]]; then
  echo "  DRY-RUN: gcloud billing budgets create --billing-account=\"${BILLING_ACCOUNT}\" --display-name=\"${BUDGET_DISPLAY_NAME}\" --budget-amount=\"${BUDGET_AMOUNT}\" --filter-projects=\"projects/${PROJECT_ID}\" --threshold-rule=percent=0.50 --threshold-rule=percent=0.90 --threshold-rule=percent=1.00"
  record_step "SKIPPED" "Billing Budget Alert" "Dry-run preview (${BUDGET_AMOUNT})"
else
  EXISTING_BUDGETS="$(gcloud billing budgets list --billing-account="${BILLING_ACCOUNT}" --format="value(displayName)" 2>/dev/null || true)"
  if echo "$EXISTING_BUDGETS" | grep -Fxq "$BUDGET_DISPLAY_NAME"; then
    echo "  Skipped: budget '${BUDGET_DISPLAY_NAME}' already exists."
    record_step "SKIPPED" "Billing Budget Alert" "Budget '${BUDGET_DISPLAY_NAME}' already exists"
  else
    if err_out="$(gcloud billing budgets create \
      --billing-account="${BILLING_ACCOUNT}" \
      --display-name="${BUDGET_DISPLAY_NAME}" \
      --budget-amount="${BUDGET_AMOUNT}" \
      --filter-projects="projects/${PROJECT_ID}" \
      --threshold-rule=percent=0.50 \
      --threshold-rule=percent=0.90 \
      --threshold-rule=percent=1.00 2>&1)"; then
      echo "  Done: budget '${BUDGET_DISPLAY_NAME}' created (${BUDGET_AMOUNT})."
      record_step "DONE" "Billing Budget Alert" "Created ${BUDGET_AMOUNT} (50/90/100%)"
    else
      hint="$(diagnose_iam_hint "$err_out" "roles/billing.costsManager")"
      echo "  WARNING (non-blocking): ${hint}. Skipping optional billing budget." >&2
      record_step "WARN" "Billing Budget Alert" "Optional step skipped (${hint})"
    fi
  fi
fi

# ------------------------------------------------------------------------------
# Step 5: Grant ONLY roles/datastore.user to runtime service account
# ------------------------------------------------------------------------------
echo ""
echo "[5/5] Grant least-privilege roles/datastore.user to runtime service account"
if [[ -z "$SERVICE_ACCOUNT" ]]; then
  echo "  Skipped: no --service-account provided."
  record_step "SKIPPED" "IAM roles/datastore.user" "No service account specified"
elif [[ "$APPLY" == "false" ]]; then
  echo "  DRY-RUN: gcloud projects add-iam-policy-binding \"${PROJECT_ID}\" --member=\"serviceAccount:${SERVICE_ACCOUNT}\" --role=\"roles/datastore.user\" --condition=None"
  record_step "SKIPPED" "IAM roles/datastore.user" "Dry-run preview (${SERVICE_ACCOUNT})"
else
  EXISTING_MEMBERS="$(gcloud projects get-iam-policy "${PROJECT_ID}" \
    --flatten="bindings[].members" \
    --filter="bindings.role=roles/datastore.user" \
    --format="value(bindings.members)" 2>/dev/null || true)"

  if echo "$EXISTING_MEMBERS" | grep -Fxq "serviceAccount:${SERVICE_ACCOUNT}"; then
    echo "  Skipped: serviceAccount:${SERVICE_ACCOUNT} already holds roles/datastore.user."
    record_step "SKIPPED" "IAM roles/datastore.user" "Already bound"
  else
    if err_out="$(gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
      --member="serviceAccount:${SERVICE_ACCOUNT}" \
      --role="roles/datastore.user" \
      --condition=None 2>&1)"; then
      echo "  Done: granted roles/datastore.user to ${SERVICE_ACCOUNT}."
      record_step "DONE" "IAM roles/datastore.user" "Bound to ${SERVICE_ACCOUNT}"
    else
      hint="$(diagnose_iam_hint "$err_out" "roles/resourcemanager.projectIamAdmin")"
      echo "  FAILED: ${hint}" >&2
      record_step "FAILED" "IAM roles/datastore.user" "$hint"
    fi
  fi
fi

# ------------------------------------------------------------------------------
# Summary Report & Remaining Manual Steps
# ------------------------------------------------------------------------------
echo ""
echo "=========================== SUMMARY ==========================="
HAS_FAILURES=false
for entry in "${STEP_RESULTS[@]}"; do
  IFS='|' read -r status label detail <<< "$entry"
  printf "  %-8s | %-34s | %s\n" "$status" "$label" "$detail"
  if [[ "$status" == "FAILED" ]]; then
    HAS_FAILURES=true
  fi
done
echo "================================================================="
echo ""
echo "Remaining Manual Steps:"
echo "  1. Set OAuth Consent Screen to 'In production':"
echo "     https://console.cloud.google.com/apis/credentials/consent?project=${PROJECT_ID}"
echo "  2. Verify env vars in AI Studio Secrets / Cloud Run (enter values without quotes):"
echo "     OWNER_EMAILS=<your-verified-google-email>"
echo "     APP_URL=https://<your-published-app>.ai.studio"
echo "     DISABLE_VIDEO_STUDIO=true"
echo "  3. Press Publish in AI Studio, then open /admin/launch as an owner."
echo "  4. Once /admin/launch shows Runtime Identity Admin Firestore Write = OK,"
echo "     deploy firestore.rules.strict so clients cannot write quotas or rateWindows."
echo ""

if [[ "$APPLY" == "false" ]]; then
  echo "Dry-run complete. Re-run with --apply when ready to apply changes."
fi

if [[ "$HAS_FAILURES" == "true" ]]; then
  exit 1
fi
