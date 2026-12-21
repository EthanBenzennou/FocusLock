// ============================================================
// FocusLock — Safe Search duration prompt (start or extend)
// ============================================================

const MODE_TEXT = {
  fresh: {
    pill: "Fresh session",
    title: "Start a fresh Safe Search session",
    subtitle: "Choose how long Safe Search should stay active before it turns off again.",
    button: "Start Safe Search",
    failure: "Unable to enable Safe Search mode. Please try again.",
  },
  extend: {
    pill: "Extend session",
    title: "Extend the current Safe Search session",
    subtitle: "Choose how much time to add to the current Safe Search session.",
    button: "Add time",
    failure: "Unable to extend Safe Search mode. Please try again.",
  },
};

/** Navigates the tab that started the session back to its original URL. */
async function returnToTarget(targetUrl) {
  const tabs = await chrome.tabs.query({});
  const match = tabs.find((t) => t.url?.startsWith(targetUrl));
  try {
    if (match?.id) {
      await chrome.tabs.update(match.id, { url: targetUrl });
    } else {
      await chrome.tabs.update({ url: targetUrl });
    }
  } catch {
    window.location.href = targetUrl;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const params = new URLSearchParams(window.location.search);
  const source = params.get("source") || "options";
  const returnUrl = params.get("returnUrl") || "";

  const $ = (id) => document.getElementById(id);
  const durationInput = $("duration-input");
  const applyBtn = $("apply-btn");
  const errorEl = $("duration-error");

  const stored = await chrome.storage.local.get([
    "safeSearch",
    "safeSearchExpiresAt",
    "safeSearchDurationText",
  ]);

  const mode = source === "page" || stored.safeSearch ? "extend" : "fresh";
  const text = MODE_TEXT[mode];
  if ($("mode-pill")) $("mode-pill").textContent = text.pill;
  document.title = `${text.pill} · FocusLock`;
  if ($("mode-title")) $("mode-title").textContent = text.title;
  if ($("mode-subtitle")) $("mode-subtitle").textContent = text.subtitle;
  applyBtn.textContent = text.button;

  if (stored.safeSearchDurationText) {
    durationInput.value = stored.safeSearchDurationText;
  }

  applyBtn.addEventListener("click", async () => {
    const rawValue = durationInput.value.trim();
    const minutes = WhitelistUtils.parseDurationMinutes(rawValue) || 0;
    if (!rawValue || minutes <= 0) {
      errorEl.textContent = "Please enter a valid duration such as 20 mins or 1 hour.";
      return;
    }
    errorEl.textContent = "";

    const now = Date.now();
    const currentExpiry = Number(stored.safeSearchExpiresAt) || 0;
    const nextExpiry =
      mode === "extend" && currentExpiry > now
        ? currentExpiry + minutes * 60 * 1000
        : now + minutes * 60 * 1000;

    await chrome.storage.local.set({
      safeSearch: true,
      safeSearchExpiresAt: nextExpiry,
      safeSearchDurationMinutes: minutes,
      safeSearchDurationText: rawValue,
    });

    const response = await chrome.runtime.sendMessage({
      type: "UPDATE_WHITELIST",
      whitelist: await SecureStorage.getWhitelist(),
      safeSearch: true,
      safeSearchMinutes: minutes,
      safeSearchExpiresAt: nextExpiry,
    });

    if (!response?.success) {
      errorEl.textContent = text.failure;
      return;
    }

    if (returnUrl) {
      await returnToTarget(decodeURIComponent(returnUrl));
    } else {
      window.close();
    }
  });

  $("cancel-btn").addEventListener("click", () => window.close());
});
