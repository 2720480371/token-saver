# Token Saver

Token Saver tightens bloated prompts for the #BuildHybridAI 2026 hackathon. It streams a rewrite through Firebase AI Logic, preferring Chrome’s on-device Gemini Nano 4 when available. Gemini 3.8 Flash handles cloud fallback and scores completed rewrites for clarity and structure. All token counts are estimates. Exact counts differ per model.

## Run locally

Serve this directory with any static server. For example, run `python3 -m http.server` and open <http://localhost:8000>. The token estimator, examples, and guide work with the placeholder Firebase config.

For an on-device rewrite, use desktop Chrome 139+ on a device that meets the Chrome Prompt API hardware and storage requirements. Enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, relaunch Chrome, and click **Rewrite on-device** after configuring Firebase. Chrome may need to download Gemini Nano on the first click. The status bar reports Chrome’s model availability.

## Configure Firebase

1. Register a web app in the Firebase console and enable Firebase AI Logic with the Gemini Developer API backend. `gemini-3.8-flash` is available without enabling billing.
2. Copy your web app’s `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, and `appId` into `firebaseConfig` in `firebase-config.js` in your configured copy. Firebase’s client web config is visible to anyone who loads the site. Keep the shared template values empty and keep private keys and debug token values out of the repository.
3. On `localhost` and `127.0.0.1`, `debugOnLocalhost` makes Firebase App Check print a debug token to the browser console. Register it under your app’s App Check settings in the Firebase console. Never write the token into a file, the page, or a commit.
4. For production App Check, register the hosted domain with reCAPTCHA v3 and set `appCheckConfig.recaptchaSiteKey` to the public site key in the deployed copy. Without that site key, App Check is skipped outside local debug mode.

## Deploy

Publish this directory to GitHub Pages from the repository root. There is no build step. The app works as-is in estimator mode. To enable rewrite and scoring, publish a copy containing your project’s client web config. The rewrite sends the original prompt to Gemini when Firebase falls back to the cloud. Scoring sends the rewritten prompt and before/after token estimates.

## License

Apache License 2.0. See [LICENSE](./LICENSE).
