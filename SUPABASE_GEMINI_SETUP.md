# Supabase + Gemini setup for ColorPopMart

This repository uses Google Gemini for draft-only agent work. The Supabase Edge Function is `nexus-run-simulated-task`.

## Provider

- Provider: Google Gemini API
- Default model: `gemini-3.5-flash-lite`
- Endpoint: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- Credential header: `x-goog-api-key`
- Secret name: `GEMINI_API_KEY`
- Optional model override: `GEMINI_MODEL`

The configured default is gemini-3.5-flash-lite. The provider key and model access must be tested from the deployed Edge Function; a configured model string alone does not mean the provider is ready. Do not switch to retired Gemini 2.5 models.

## Add the key to Supabase securely

1. Create a Gemini API key at https://aistudio.google.com/apikey.
2. Do not paste the key into ChatGPT, a GitHub issue, a source file, or a committed `.env` file.
3. In the GitHub Codespaces terminal, run the following commands. They prompt without echoing the key and use a temporary file with restricted permissions.

```bash
read -s -p "Paste Gemini API key: " GEMINI_API_KEY
printf '\n'
umask 077
printf 'GEMINI_API_KEY=%s\nGEMINI_MODEL=gemini-3.5-flash-lite\n' "$GEMINI_API_KEY" > /tmp/colorpop-gemini-secrets.env
npx supabase secrets set --env-file /tmp/colorpop-gemini-secrets.env --project-ref lydpyjdvvxdortbbfgky
rm -f /tmp/colorpop-gemini-secrets.env
unset GEMINI_API_KEY
```

4. Confirm the CLI reports that the secret was set. Do not print or list secret values.
5. Deploy the nexus-run-simulated-task Edge Function from the reviewed branch after it is merged.
6. Retry a task from the AI Fleet page. A successful run should show provider google_gemini, model gemini-3.5-flash-lite, and a saved AI draft in the task record. Confirm the task, execution ledger and audit record were all updated.

If the CLI is not authenticated, run `npx supabase login` and repeat the secret command. If it is not linked, the command above still targets the exact project by `--project-ref`.

## Data handling

The function redacts common email, phone, numeric-ID and Shopify GID patterns from task descriptions, but redaction is not guaranteed to detect every sensitive detail. Do not send customer personal information, payment details, credentials, or confidential customer/order data to Gemini unless you have reviewed the current Google terms, account tier, data-processing controls and your business obligations. Keep the prompt limited to the minimum data needed for the draft.

## Safety boundary

The Gemini function only generates a draft. It does not call Shopify Admin APIs, publish products, change prices or inventory, send customer messages, issue refunds, or spend money. Those operations remain behind the existing owner approval controls. Gemini output is not verified business fact; review it before use.

## Existing Supabase schema

This repair uses the existing Nexus tables and indexes. It intentionally includes no database migration. Do not run the legacy 20261208_approval_deduplication.sql; it targets the retired approval_requests table rather than the existing nexus_approvals table. The Express API uses the service-role connection server-side, while owner-scoped task reads remain authenticated.

## GitHub verification

The current repair pull request adds CI checks for the TypeScript backend, browser JavaScript, Gemini Edge Function, Shopify webhook receiver and safe-queue Edge Function. Merge only after the latest run passes. The source for each Edge Function is committed under supabase/functions/ for review and deployment.
