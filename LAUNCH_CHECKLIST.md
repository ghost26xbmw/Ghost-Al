# @GHOST AI — Remaining Manual Launch Steps

Complete these steps in order. Everything automatable is handled by **`scripts/launch-setup.sh`** and verified live on **`/admin/launch`**.

## Project Reference
- **Project ID:** `robotic-enterprise-1kpm1`
- **Firestore Database ID:** `ai-studio-01f90410-9618-46e4-bfd5-5a4bb161cafc`
- **OAuth Web Client ID:** `923822685214-htcqfl7lta2kc9c80b7v1ucmh1e6co3h.apps.googleusercontent.com`
- **Dev Host:** `ais-dev-y4lese5n27oagxcn6njh5v-689874671910.europe-west2.run.app`
- **Preview Host:** `ais-pre-y4lese5n27oagxcn6njh5v-689874671910.europe-west2.run.app`

---

## 1. Set Environment Variables (AI Studio Secrets)
In **AI Studio Secrets** (or **Cloud Run → Edit & deploy new revision → Variables & Secrets**), enter exact English variable names and **do not include quotes inside the value field**:
- `GEMINI_API_KEY` *(required)*
- `OWNER_EMAILS` = `you@gmail.com` *(exact Google account you will sign in with, no quotes)*
- `DISABLE_VIDEO_STUDIO` = `true` *(keeps Video Studio disabled by default, no quotes)*

Leave `APP_URL` for Step 2, after you have your final published hostname.

---

## 2. Press Publish & Set `APP_URL`
1. Click **Publish** in AI Studio and copy your live `https://<your-app>.ai.studio` URL.
2. Set `APP_URL` = `https://<your-app>.ai.studio` *(no quotes)* in AI Studio Secrets / Cloud Run and redeploy or restart so it takes effect.

---

## 3. Run the Setup Script in Cloud Shell (Dry-Run First)
1. Open [Google Cloud Shell](https://shell.cloud.google.com/?project=robotic-enterprise-1kpm1).
2. Run `ls scripts/launch-setup.sh`. Because Cloud Shell is separate from the AI Studio container, if the file is not there yet, download/upload the project files (or clone the repo) into Cloud Shell first.
3. Run a dry-run preview first (without `--apply`):

```bash
bash scripts/launch-setup.sh \
  --hosts="<your-app>.ai.studio,ais-pre-y4lese5n27oagxcn6njh5v-689874671910.europe-west2.run.app" \
  --service-account="<runtime-sa-email-from-/admin/launch>"
```

Inspect the preview — especially the **Before** and **After** `authorizedDomains` lists. When it looks right, apply:

```bash
bash scripts/launch-setup.sh \
  --hosts="<your-app>.ai.studio,ais-pre-y4lese5n27oagxcn6njh5v-689874671910.europe-west2.run.app" \
  --service-account="<runtime-sa-email-from-/admin/launch>" \
  --apply
```

Add `--billing-account=... --budget-amount=25USD` only if you have billing permissions (if that optional step fails, skip it — it is not a launch blocker).

---

## 4. OAuth Consent Screen (Google Cloud Console)
1. Open [OAuth Consent Screen](https://console.cloud.google.com/apis/credentials/consent?project=robotic-enterprise-1kpm1).
2. Confirm the **Privacy** (`https://<your-app>.ai.studio/privacy`) and **Terms** (`https://<your-app>.ai.studio/terms`) links work.
3. Set Publishing status to **In production**.
4. Open [OAuth Web Client](https://console.cloud.google.com/apis/credentials/oauthclient/923822685214-htcqfl7lta2kc9c80b7v1ucmh1e6co3h.apps.googleusercontent.com?project=robotic-enterprise-1kpm1) and confirm **Authorized JavaScript origins** include `https://<your-app>.ai.studio`.

---

## 5. Verify on `/admin/launch`
1. Open `/admin/launch` signed in as your `OWNER_EMAILS` Google account.
2. Fix anything marked **Failed**.
3. Note: a TTL policy showing **"creating"** is normal and can take a while. Anything marked **"Cannot verify automatically"** should be confirmed by hand.

---

## 6. Deploy `firestore.rules.strict` (Only If Admin Write Shows OK)
- Deploy `firestore.rules.strict` **only** if **Runtime Identity & Admin Firestore Write Access** shows **OK** on `/admin/launch`.
- If it shows anything else, keep the current `firestore.rules` active (the app continues working safely under the current rules).

---

## Final Pre-Announcement Sanity Check
In a **private/incognito browser window**:
1. Sign in with a **non-owner** Google account.
2. Confirm `/admin/launch` returns **403** (`Owner Access Required`).
3. Confirm a normal chat or studio feature works end to end.
