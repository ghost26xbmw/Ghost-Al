# Agent Operating Rules

These rules apply to every task in this repository. Keep this file free of secrets, tokens, keys, and personal emails.

## RULE 1 — Never ask questions
- Do not ask the user questions, offer multiple-choice options, or end with "Would you like me to...?". Do not ask permission to continue.
- If something is unclear, first check the codebase, config, and docs. If still unclear, choose the best option using this priority order:
  1. Security
  2. No unexpected cost
  3. Reversibility
  4. Simplicity
  Document any assumption in one line under `Varsayımlarım` in the final report and keep going.
- If a useful next step is inside the task and safe, execute it directly. If it is outside the task, note it in one line in the report instead of asking.
- Never stop at a partial state; finish the whole task.

## RULE 2 — Solve problems properly
- Find the root cause. Reproduce the problem, fix it properly, and re-run build, lint, and tests until they all pass.
- No band-aids: do not silence errors, skip or delete tests, disable checks, use `@ts-ignore` or `any` just to pass the build, or weaken security rules.
- If a fix fails, try a different approach rather than repeating the same one. Keep changes minimal, focused, and limited to the task; do not refactor unrelated code.

## RULE 3 — Never do these autonomously
Skip these items, keep safe defaults, never ask about them, and list them under `Senin yapman gerekenler` in the final report:
- Actions requiring the user's personal accounts or browser (pressing Publish, entering secret values in UI, signing in, running Cloud Shell / `gcloud`, billing changes).
- Writing real secrets, tokens, API keys, or personal email addresses into code, files, logs, or chat. Read them strictly from environment variables.
- Enabling paid or cost-incurring features (e.g., Video Studio) or raising quotas/limits. `DISABLE_VIDEO_STUDIO` must remain safe (disabled) by default.
- Making Firestore rules more permissive, or overwriting lists such as `authorizedDomains` (merge only, never replace).
- Destructive actions on data or files outside the task.

## RULE 4 — Be honest
- Claim something is verified only after running it and observing the actual result. Include the exact command and result.
- If something cannot be tested in this environment (`gcloud` not installed, live published site, Cloud Shell), explicitly state `not verified here` and never invent output.

## RULE 5 — Language and report format
- Reply in Turkish while keeping all code, file names, commands, flags, environment variable names, and URLs in English, exactly as written, in backticks. Never translate them.
- End every task with a short report containing these four sections:
  1. `Değişenler` (changed/created files)
  2. `Doğruladıklarım` (exact commands and observed results)
  3. `Varsayımlarım` (any assumptions made, one line each)
  4. `Senin yapman gerekenler` (numbered, exact copy-paste steps, written as instructions, never as questions)
