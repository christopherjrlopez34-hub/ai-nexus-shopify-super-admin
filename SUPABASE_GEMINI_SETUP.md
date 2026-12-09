# Supabase + Gemini setup for ColorPopMart

This repository uses Google Gemini for draft-only agent work. The Supabase Edge Function is `nexus-run-simulated-task`.

## Provider

- Provider: Google Gemini API
- Default model: `gemini-3.5-flash-lite`
- Endpoint: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- Credential header: `x-goog-api-key`
- Secret name: `GEMINI_API_KEY`
- Optional model override: `GEMINI_MODEL`

The default model is selected because Google's model documentation describes it as a stable, low-latency, cost-effective model for high-throughput subagent tasks. Do not change the model string to a retired Gemini 2.5 model.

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

4. Confirm the CLI reports that the secrets were set. Do not print or list secret values.
5. Retry a task from the AI Fleet page. A successful run should show provider `google_gemini`, model `gemini-3.5-flash-lite`, and a saved AI draft in the task record.

If the CLI is not authenticated, run `npx supabase login` and repeat the secret command. If it is not linked, the command above still targets the exact project by `--project-ref`.

## Data handling

The Gemini free tier is listed as free of charge, but Google's published model terms say free-tier content may be used to improve Google products. Paid-tier content is not used to improve products under the published model pricing page. Do not send customer personal information or confidential customer/order details to the free tier. The function redacts common email, phone, numeric-ID and Shopify GID patterns from task descriptions, but this is not a guarantee that every sensitive detail will be detected. Use a paid tier before sending confidential business information, and obtain owner approval for any spend.

## Safety boundary

The Gemini function only generates a draft. It does not call Shopify Admin APIs, publish products, change prices or inventory, send customer messages, issue refunds, or spend money. Those operations remain behind the existing owner approval controls. Gemini output is not verified business fact; review it before use.

## Supabase Auth hardening

The project security advisor currently reports leaked-password protection is disabled. Enable it in Supabase Dashboard:

1. Open Authentication.
2. Open the password/security settings.
3. Enable leaked-password protection (Have I Been Pwned check).
4. Save, then rerun the Supabase security advisor.

The database's RLS is enabled on all inspected public tables. Owner-scoped policies exist for task, catalog proposal, inventory, audit, ledger, and unit-economics records. Six tables have RLS enabled with no policies, which means client roles are denied by default; service-role backend functions remain the intended access path. A migration now revokes authenticated SELECT on the internal-only audit log, execution ledger, and inventory-job tables; the current queue UI continues to use owner-scoped task access and authenticated agent-registry reads. Remaining GraphQL exposure warnings identify authenticated-role schema visibility, not proof of cross-owner row access. Do not revoke the remaining owner-scoped SELECT grants without first moving any dependent reads behind owner-checked backend endpoints.

## GitHub verification

The `autopilot/controlled-v1` branch has a passing GitHub Actions workflow. The CI workflow checks the TypeScript backend and browser JavaScript syntax. The Gemini Edge Function source is committed under `supabase/functions/nexus-run-simulated-task/index.ts` so it can be reviewed and redeployed from GitHub.
