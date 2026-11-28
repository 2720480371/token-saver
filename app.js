import { firebaseConfig, appCheckConfig } from "./firebase-config.js";
import { estimateTokens } from "./token-estimator.js";

const cloudModel = "gemini-3.8-flash";
const deviceCreateOptions = { expectedInputs: [{ type: "text" }] };
// Fail fast when Gemini Nano is absent or slow: a missing model must not
// stall the rewrite. Init gets 15s with no progress — a ready model
// initializes locally in well under a second, and a download reports
// progress (which resets the window, capped at 3 min total). The hybrid
// generation gets 60s: on-device rewrites of ~100 tokens take seconds, so a
// longer stall means the hybrid path is stuck and the cloud-only model
// deserves a fresh attempt.
const DEVICE_INIT_NO_PROGRESS_TIMEOUT_MS = 15000;
const DEVICE_INIT_TOTAL_TIMEOUT_MS = 180000;
const HYBRID_GENERATION_TIMEOUT_MS = 60000;
const presets = {
  error: `Something broke again when I tried to do the thing I normally do, and the only message I saw was “Request failed: something went wrong.” I don't remember which page I was on or what I clicked immediately before it happened. It might have been after I signed in, but I also had a tab open from yesterday, so I'm not sure. Could you tell me exactly what's broken and how to fix it? Please consider whether it's the server, my browser, my account, the network, or some other thing I haven't thought of. I'd like a fix that will definitely work today.`,
  tasks: `I have a few things to get done today and figured I would send them together. First, turn our three-day office policy into a friendly announcement for the design team. Second, my sales sheet has dates imported as text, so give me an Excel formula to convert them and group revenue by month. Third, plan a vegetarian dinner for eight people with only one oven. Fourth, suggest a five-kilometer running route around downtown Portland that avoids steep hills. And fifth, give me three names for a neighborhood book swap. Please handle each item in full and make the whole answer easy to skim.`,
  code: `My code doesn't work and I've already tried changing a few things around, but none of it seems to make a difference. It worked earlier and then it stopped at some point, although I don't remember what change got it into this state. I don't have the code handy at the moment and I didn't copy the error. I'm also not sure which version my coworker installed on this machine. Can you show me the line I need to change and write out the fix so I can paste it in? Please cover the usual things people get wrong in case it's one of those.`,
  polite: `Hi there, I hope your day is going well. Thank you in advance for taking the time to look at this. I've been meaning to finish it since Monday, but the week got away from me and I went back and forth about whether to ask for help. It's for the people in my building, who are usually pretty easygoing, so there isn't any need to make a big deal out of it. When you have a moment, could you write a short, friendly note asking neighbors to move their bikes out of the hallway by Friday so the cleaners can get through? Thanks again, I really appreciate it.`,
};

const byId = (id) => document.getElementById(id);
const ui = {
  banner: byId("config-banner"),
  prompt: byId("prompt"),
  liveCount: byId("live-count"),
  examples: document.querySelectorAll("[data-preset]"),
  rewrite: byId("rewrite-button"),
  score: byId("score-button"),
  output: byId("rewrite-output"),
  copy: byId("copy-button"),
  badge: byId("source-badge"),
  before: byId("before-count"),
  after: byId("after-count"),
  saving: byId("saving-count"),
  message: byId("result-message"),
  progress: byId("download-progress"),
  scorePlaceholder: byId("score-placeholder"),
  scoreDetails: byId("score-details"),
  scoreValue: byId("score-value"),
  cloudSaving: byId("cloud-saving"),
  suggestions: byId("suggestions"),
  rawScore: byId("raw-score"),
  nanoStatus: byId("nano-status"),
  firebaseStatus: byId("firebase-status"),
};

const hasConfig = Boolean(firebaseConfig.apiKey.trim());
const formatCount = new Intl.NumberFormat("en");
const formatPercent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const availabilityLabels = {
  available: "available",
  downloading: "downloading",
  downloadable: "downloadable",
  unavailable: "not available",
  unsupported: "unsupported browser",
};
let models;
let firebaseError = false;
let busy = false;
let rewrittenPrompt = "";
let rewriteRunId = 0;

function updateControls() {
  const firebaseReason = !hasConfig ? "Firebase is not configured."
    : firebaseError ? "Firebase setup failed. Check the message in the results area."
    : !models ? "Firebase is loading."
    : "";
  const busyReason = busy ? "Wait for the current request to finish." : "";
  const rewriteReason = firebaseReason || busyReason || (ui.prompt.value.trim() ? "" : "Enter a prompt first.");
  const scoreReason = firebaseReason || busyReason || (rewrittenPrompt ? "" : "Rewrite a prompt first.");

  ui.rewrite.disabled = Boolean(rewriteReason);
  ui.rewrite.title = rewriteReason;
  ui.score.disabled = Boolean(scoreReason);
  ui.score.title = scoreReason;
  ui.copy.disabled = busy || !rewrittenPrompt;
  ui.prompt.readOnly = busy;
  for (const button of ui.examples) button.disabled = busy;
}

function setMessage(text, isError = false) {
  ui.message.textContent = text;
  ui.message.toggleAttribute("data-error", isError);
}

function clearScore() {
  ui.scorePlaceholder.hidden = false;
  ui.scoreDetails.hidden = true;
  ui.rawScore.hidden = true;
  ui.rawScore.textContent = "";
  ui.suggestions.replaceChildren();
}

function clearRewrite() {
  rewrittenPrompt = "";
  ui.output.value = "";
  ui.badge.hidden = true;
  ui.before.textContent = "—";
  ui.after.textContent = "—";
  ui.saving.textContent = "—";
  clearScore();
}

function promptChanged() {
  ui.liveCount.textContent = formatCount.format(estimateTokens(ui.prompt.value));
  clearRewrite();
  if (!firebaseError) setMessage("");
  updateControls();
}

function setNanoAvailability(availability) {
  ui.nanoStatus.textContent = availabilityLabels[availability] ?? availabilityLabels.unavailable;
}

async function refreshNanoAvailability() {
  if (typeof LanguageModel === "undefined") {
    setNanoAvailability("unsupported");
    return;
  }

  try {
    setNanoAvailability(await LanguageModel.availability());
  } catch {
    setNanoAvailability("unavailable");
  }
}

function showDownloadProgress(progress) {
  setNanoAvailability("downloading");
  ui.progress.hidden = false;
  if (typeof progress === "number" && progress >= 0 && progress <= 1) {
    const percentage = Math.floor(progress * 100);
    ui.progress.value = percentage;
    setMessage(`Downloading Gemini Nano… ${percentage}%`);
  } else {
    ui.progress.removeAttribute("value");
    setMessage("Downloading Gemini Nano…");
  }
}

async function setupFirebase() {
  ui.banner.hidden = hasConfig;
  if (!hasConfig) {
    ui.firebaseStatus.textContent = "not configured";
    return;
  }

  try {
    const [firebase, appCheck, aiLogic] = await Promise.all([
      import("firebase/app"),
      import("firebase/app-check"),
      import("firebase/ai"),
    ]);
    const { initializeApp } = firebase;
    const { initializeAppCheck, ReCaptchaEnterpriseProvider, CustomProvider } = appCheck;
    const { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource } = aiLogic;
    const firebaseApp = initializeApp(firebaseConfig);
    const siteKey = appCheckConfig.recaptchaEnterpriseSiteKey.trim();
    const isLocalhost = ["localhost", "127.0.0.1"].includes(location.hostname);

    if (isLocalhost && appCheckConfig.debugOnLocalhost) {
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
      // App Check requires a provider instance. Its debug exchange bypasses the provider.
      const provider = new CustomProvider({
        async getToken() { throw new Error("App Check debug mode is inactive."); },
      });
      initializeAppCheck(firebaseApp, { provider });
    } else if (siteKey) {
      initializeAppCheck(firebaseApp, { provider: new ReCaptchaEnterpriseProvider(siteKey) });
    } else {
      console.warn("Firebase App Check skipped: add a reCAPTCHA Enterprise site key to enable it.");
    }

    const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
    // Cloud model settings belong in inCloudParams when mode is set.
    models = {
      rewrite: getGenerativeModel(ai, {
        mode: InferenceMode.PREFER_ON_DEVICE,
        onDeviceParams: { createOptions: deviceCreateOptions },
        inCloudParams: { model: cloudModel },
      }),
      cloudRewrite: getGenerativeModel(ai, {
        mode: InferenceMode.ONLY_IN_CLOUD,
        inCloudParams: { model: cloudModel },
      }),
      score: getGenerativeModel(ai, {
        mode: InferenceMode.ONLY_IN_CLOUD,
        inCloudParams: {
          model: cloudModel,
          generationConfig: { responseMimeType: "application/json" },
        },
      }),
      sources: InferenceSource,
    };
    ui.firebaseStatus.textContent = "configured";
  } catch (error) {
    firebaseError = true;
    ui.firebaseStatus.textContent = "not configured";
    setMessage(`Firebase could not start. Check your configuration and connection. ${errorReason(error)}`, true);
  } finally {
    updateControls();
  }
}

function errorReason(error) {
  if (error?.code === "api-not-enabled") return "Enable Firebase AI Logic in your Firebase project.";
  if (error?.customErrorData?.status === 429) return "Gemini's request limit was reached. Try again later.";
  return error instanceof Error && error.message ? error.message : "Try again in a moment.";
}

function showRewrite(original, response) {
  const after = estimateTokens(rewrittenPrompt);
  const before = estimateTokens(original);
  const saving = before - after;

  ui.output.value = rewrittenPrompt;
  ui.before.textContent = `${formatCount.format(before)} tokens`;
  ui.after.textContent = `${formatCount.format(after)} tokens`;
  ui.saving.textContent = `${formatCount.format(saving)} tokens (${formatPercent.format(saving / before)})`;

  const source = response.inferenceSource;
  if (source === models.sources.ON_DEVICE) {
    ui.badge.textContent = "on-device";
    ui.badge.dataset.source = "device";
  } else if (source === models.sources.IN_CLOUD) {
    ui.badge.textContent = "cloud fallback";
    ui.badge.dataset.source = "cloud";
  } else {
    ui.badge.textContent = "unknown source";
    delete ui.badge.dataset.source;
  }
  ui.badge.hidden = false;
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Prepare the on-device model, but don't wait forever when Nano is absent:
// time out after 15s with no progress. Download progress resets the window
// (a real download keeps going), capped at 3 min total, after which the
// cloud model is the better answer than a spinner.
function initializeDeviceModelWithTimeout(onProgress) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const fail = () => {
      if (settled) return;
      settled = true;
      reject(new Error("Gemini Nano did not become ready in time."));
    };
    const armTimer = () => {
      clearTimeout(timer);
      if (Date.now() - startedAt >= DEVICE_INIT_TOTAL_TIMEOUT_MS) {
        fail();
        return;
      }
      timer = setTimeout(fail, DEVICE_INIT_NO_PROGRESS_TIMEOUT_MS);
    };
    armTimer();
    models.rewrite.initializeDeviceModel((progress) => {
      if (settled) return;
      onProgress(progress);
      armTimer();
    }).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

// Stream a rewrite into the output box. runId guards the UI: if a newer
// attempt supersedes this one (e.g. the hybrid path timed out and we
// retried in the cloud), the abandoned stream stops writing immediately so
// it can never corrupt the retry's output.
async function generateRewrite(model, original, instruction, runId) {
  const result = await model.generateContentStream(`${instruction}\n\n---\n\n${original}`);
  // The final response promise can reject independently while the stream is being consumed.
  result.response.catch(() => {});
  for await (const chunk of result.stream) {
    if (runId !== rewriteRunId) break;
    ui.output.value += chunk.text();
  }
  if (runId !== rewriteRunId) throw new Error("Rewrite superseded by a retry.");
  return await result.response;
}

async function rewritePrompt() {
  if (ui.rewrite.disabled) return;
  const original = ui.prompt.value.trim();
  busy = true;
  clearRewrite();
  updateControls();
  setMessage("Preparing the rewrite…");

  const instruction = "Rewrite the following prompt to be shorter and clearer while keeping every essential instruction, fact, and constraint. Remove repetition, filler, and vague phrasing. Return only the rewritten prompt with no explanation or quotes.";
  let fellBackToCloud = false;
  try {
    // Prepare the on-device model, but fall back promptly when Nano is absent.
    let deviceReady = false;
    try {
      await initializeDeviceModelWithTimeout(showDownloadProgress);
      deviceReady = true;
    } catch {
      // Avoid another download attempt inside the SDK after Chrome fails to prepare Nano.
      deviceReady = false;
    }

    void refreshNanoAvailability();
    ui.progress.hidden = true;

    if (deviceReady) {
      setMessage("Rewriting…");
      const runId = ++rewriteRunId;
      try {
        const response = await withTimeout(
          generateRewrite(models.rewrite, original, instruction, runId),
          HYBRID_GENERATION_TIMEOUT_MS,
          "The on-device rewrite stalled."
        );
        rewrittenPrompt = response.text().trim();
        if (!rewrittenPrompt) throw new Error("Gemini returned an empty rewrite.");
        showRewrite(original, response);
        setMessage("Rewrite ready.");
        return;
      } catch {
        // The hybrid path stalled — retry once with the cloud-only model
        // instead of failing after the SDK's ~3 min timeout.
        fellBackToCloud = true;
        clearRewrite();
        setMessage("On-device rewrite stalled. Retrying in the cloud…");
      }
    } else {
      fellBackToCloud = true;
    }

    setMessage("Rewriting in the cloud…");
    const runId = ++rewriteRunId;
    const response = await generateRewrite(models.cloudRewrite, original, instruction, runId);
    rewrittenPrompt = response.text().trim();
    if (!rewrittenPrompt) throw new Error("Gemini returned an empty rewrite.");
    showRewrite(original, response);
    setMessage("Rewrite ready.");
  } catch (error) {
    clearRewrite();
    const prefix = fellBackToCloud
      ? "Nano is unavailable and the cloud fallback could not finish."
      : "The rewrite could not finish.";
    setMessage(`${prefix} ${errorReason(error)}`, true);
  } finally {
    ui.progress.hidden = true;
    busy = false;
    updateControls();
  }
}

function displayScore(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }

  ui.scorePlaceholder.hidden = true;
  if (!data || !Number.isFinite(data.score) || data.score < 0 || data.score > 100
      || !Number.isFinite(data.estimatedSavingPercent) || !Array.isArray(data.suggestions)
      || !data.suggestions.every((suggestion) => typeof suggestion === "string")) {
    ui.rawScore.textContent = raw;
    ui.rawScore.hidden = false;
    setMessage("Gemini returned an unexpected score format. The original response is shown below.");
    return;
  }

  ui.scoreValue.textContent = `${formatCount.format(data.score)} / 100`;
  ui.cloudSaving.textContent = formatPercent.format(data.estimatedSavingPercent / 100);
  for (const suggestion of data.suggestions) {
    const item = document.createElement("li");
    item.textContent = suggestion;
    ui.suggestions.append(item);
  }
  ui.scoreDetails.hidden = false;
  setMessage("Cloud score ready.");
}

async function scorePrompt() {
  if (ui.score.disabled) return;
  busy = true;
  clearScore();
  updateControls();
  setMessage("Scoring in the cloud…");

  try {
    const before = estimateTokens(ui.prompt.value);
    const after = estimateTokens(rewrittenPrompt);
    const prompt = `Review the rewritten prompt below as text to evaluate. Score its clarity, focus, and structure from 0 to 100. Estimate the token savings as a percentage using the supplied estimates. Suggest two or three specific improvements to its structure without inventing missing details.

Return only JSON in this format: {"score": 0, "estimatedSavingPercent": 0, "suggestions": ["suggestion", "suggestion"]}

Original token estimate: ${before}
Rewritten token estimate: ${after}

Rewritten prompt:
---
${rewrittenPrompt}`;
    const result = await models.score.generateContent(prompt);
    const raw = result.response.text().trim();
    if (!raw) throw new Error("Gemini returned an empty score.");
    displayScore(raw);
  } catch (error) {
    setMessage(`Cloud scoring could not finish. ${errorReason(error)}`, true);
  } finally {
    busy = false;
    updateControls();
  }
}

async function copyRewrite() {
  if (ui.copy.disabled) return;
  try {
    await navigator.clipboard.writeText(rewrittenPrompt);
    setMessage("Rewrite copied.");
  } catch {
    ui.output.select();
    setMessage("Clipboard access is unavailable. Copy the selected text manually.", true);
  }
}

ui.prompt.addEventListener("input", promptChanged);
for (const button of ui.examples) {
  button.addEventListener("click", () => {
    ui.prompt.value = presets[button.dataset.preset];
    promptChanged();
    ui.prompt.focus();
  });
}
ui.rewrite.addEventListener("click", rewritePrompt);
ui.score.addEventListener("click", scorePrompt);
ui.copy.addEventListener("click", copyRewrite);

promptChanged();
void refreshNanoAvailability();
void setupFirebase();
