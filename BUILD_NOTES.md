# Build notes

## SDK and models

Firebase JS SDK **13.0.0** is pinned in the import map. The project owner verified HTTP 200 for all three CDN modules. To repeat the GET checks, run the following commands.

```sh
for module in app app-check ai; do
  curl --fail --silent --show-error --location \
    --output "/tmp/token-saver-firebase-$module-13.0.0.js" \
    --write-out '%{http_code} %{url_effective}\n' \
    "https://www.gstatic.com/firebasejs/13.0.0/firebase-$module.js"
done
```

- On-device rewrite uses Chrome’s Gemini Nano 4 via Firebase AI Logic. Chrome selects the installed model through the Prompt API.
- Cloud rewrite fallback and scoring both use `gemini-3.8-flash` via `GoogleAIBackend`. Firebase lists this model as available without billing.
- SDK 13.0.0 reads cloud settings from `inCloudParams` whenever `mode` is set, including `ONLY_IN_CLOUD`. Top-level config is ignored in hybrid mode (the SDK warns), so the score model’s `generationConfig` lives inside `inCloudParams`.
- **v2 upgrade (2026-11-28): 12.5.0 → 13.0.0, verified against the SDK sources.** SDK 12.5.0 has no `initializeDeviceModel` method (0 occurrences in its source), so v1 primed the Nano download with a direct `LanguageModel.create()` call. SDK 13.0.0 adds `model.initializeDeviceModel(progressCallback)`; v2 uses it and the direct Prompt API call is gone — the only direct Prompt API use left is `LanguageModel.availability()` for the status chip (a capability check, not inference). All inference goes through Firebase AI Logic.
- **Stream source in v2.** SDK 12.5.0 omitted the inference source in `processStream`, which made local streams default to `IN_CLOUD`. SDK 13.0.0 passes the actual source to `processStream(response, apiSettings, inferenceSource)`. The badge shows “on-device” or “cloud fallback” for the corresponding SDK value, and “unknown source” for an absent or unrecognized value.

## Verification

- Passed JavaScript syntax and Latin, CJK, and mixed-text estimator checks. Headless Chromium passed the placeholder page, mobile layout, presets, and live estimates with external requests blocked.
- V1 Chromium checks with SDK 12.5.0 and simulated Nano and cloud responses covered download progress, incremental streaming, saving estimates, copy, JSON scoring, raw response display, cloud fallback, and rate-limit recovery.
- v2 re-checks (2026-11-28): syntax, estimator, SDK pin and placeholder-config checks passed; Chromium placeholder-page checks passed (banner, four presets, live estimates, disabled AI buttons).
- V2 checks with simulated SDK responses passed for initialization before streaming, cloud fallback on initialization failure, determinate and indeterminate download progress, and all three source badges.
- Independent coordinator verification (2026-11-28): served locally and screenshot-tested in headless Chromium — see `../token-saver-verify/` (initial state, preset + live estimate, mobile layout). Gemini Nano availability tested in the same Chromium, with and without the Prompt API flag — see the report in the goal ledger.
- Live Nano download and inference, Firebase cloud inference, and App Check token exchanges still need a supported Chrome desktop and a configured Firebase project.

## Test in Chrome

1. Run `python3 -m http.server` and open <http://localhost:8000> in Chrome. With the placeholder config, load an example and verify that the estimate updates and the AI buttons are disabled.
2. Follow the Firebase and Chrome setup in [README.md](./README.md). Reload, run **Rewrite on-device**, and then **Score in cloud**. On a browser without Nano, rerun the rewrite to check cloud fallback.
