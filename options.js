// ============================================================
// FocusLock — options page
// ============================================================

/** Returns the minutes value if it is a whole number greater than zero, else null. */
function parsePositiveInteger(value) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes > 0 ? minutes : null;
}

document.addEventListener("DOMContentLoaded", async () => {
  const $ = (id) => document.getElementById(id);
  const loginSection = $("login-section");
  const settingsSection = $("settings-section");
  const passwordInput = $("password-input");
  const loginBtn = $("login-btn");
  const loginError = $("login-error");
  const savedMessage = $("saved-message");
  const whitelistInput = $("whitelist-input");
  const safeSearchToggle = $("safesearch-toggle");
  const durationInput = $("safesearch-default-duration");
  const durationError = $("safesearch-duration-error");
  const durationHint = $("safesearch-duration-hint");
  const remainingEl = $("safesearch-remaining");
  const extendBtn = $("safesearch-extend-btn");
  const newPasswordInput = $("new-password");
  const saveBtn = $("save-btn");

  await SecureStorage.initializeDefaults();

  let remainingTimer = null;

  function updateDurationHint() {
    const minutes = parsePositiveInteger(durationInput.value);
    durationHint.textContent = minutes
      ? `A new session will last ${minutes} minute${minutes === 1 ? "" : "s"}.`
      : "Enter a whole number of minutes greater than zero.";
  }

  async function refreshRemaining() {
    try {
      const { safeSearch, safeSearchExpiresAt } = await chrome.storage.local.get([
        "safeSearch",
        "safeSearchExpiresAt",
      ]);
      const remaining = Number(safeSearchExpiresAt) - Date.now();
      remainingEl.textContent =
        safeSearch && safeSearchExpiresAt
          ? WhitelistUtils.formatRemaining(remaining)
          : "—";
    } catch {
      remainingEl.textContent = "—";
    }
  }

  function startRemainingUpdater() {
    stopRemainingUpdater();
    refreshRemaining();
    remainingTimer = setInterval(refreshRemaining, 1000);
  }

  function stopRemainingUpdater() {
    if (remainingTimer) clearInterval(remainingTimer);
    remainingTimer = null;
  }

  function showSection(section) {
    loginSection.classList.toggle("hidden", section !== "login");
    settingsSection.classList.toggle("hidden", section !== "settings");
  }

  /** Works out the time limit and expiry to use when saving with Safe Search on. */
  async function resolveSafeSearchSession(defaultDuration) {
    const { safeSearch, safeSearchExpiresAt, safeSearchDurationMinutes } =
      await chrome.storage.local.get([
        "safeSearch",
        "safeSearchExpiresAt",
        "safeSearchDurationMinutes",
      ]);
    const currentExpiry = Number(safeSearchExpiresAt) || 0;
    if (safeSearch && currentExpiry > Date.now()) {
      return {
        timeLimit: safeSearchDurationMinutes || defaultDuration,
        currentExpiry,
      };
    }
    return { timeLimit: defaultDuration, currentExpiry: undefined };
  }

  passwordInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loginBtn.click();
  });
  newPasswordInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveBtn.click();
  });
  safeSearchToggle.addEventListener("change", () => {
    updateDurationHint();
    startRemainingUpdater();
  });
  durationInput.addEventListener("input", updateDurationHint);
  extendBtn.addEventListener("click", async () => {
    const url = chrome.runtime.getURL("safe-search-duration.html");
    await chrome.tabs.create({ url: `${url}?source=options` });
  });

  loginBtn.addEventListener("click", async () => {
    savedMessage.classList.add("hidden");
    const { passwordHash, passwordSalt } = await chrome.storage.local.get([
      "passwordHash",
      "passwordSalt",
    ]);
    const ok = await SecureStorage.verifyPassword(
      passwordInput.value,
      passwordHash,
      passwordSalt,
    );
    loginError.classList.toggle("hidden", ok);
    if (!ok) return;

    const whitelist = await SecureStorage.getWhitelist();
    const { safeSearch, safeSearchDefaultDurationMinutes } =
      await chrome.storage.local.get([
        "safeSearch",
        "safeSearchDefaultDurationMinutes",
      ]);

    showSection("settings");
    whitelistInput.value = whitelist.join("\n");
    safeSearchToggle.checked = !!safeSearch;
    durationInput.value = String(
      safeSearchDefaultDurationMinutes ||
        WhitelistUtils.DEFAULT_SAFE_SEARCH_DURATION_MINUTES,
    );
    extendBtn.style.display = safeSearch ? "block" : "none";
    updateDurationHint();
    startRemainingUpdater();
  });

  saveBtn.addEventListener("click", async () => {
    const defaultDuration = parsePositiveInteger(durationInput.value);
    if (!defaultDuration) {
      durationError.classList.remove("hidden");
      return;
    }
    durationError.classList.add("hidden");

    const whitelist = whitelistInput.value
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const safeSearchEnabled = safeSearchToggle.checked;

    const session = safeSearchEnabled
      ? await resolveSafeSearchSession(defaultDuration)
      : { timeLimit: 0, currentExpiry: undefined };

    await SecureStorage.saveWhitelist(whitelist);
    await chrome.storage.local.set({
      safeSearch: safeSearchEnabled,
      safeSearchDefaultDurationMinutes: defaultDuration,
    });
    if (newPasswordInput.value.trim() !== "") {
      await SecureStorage.setPasswordHash(newPasswordInput.value.trim());
    }

    chrome.runtime.sendMessage({
      type: "UPDATE_WHITELIST",
      whitelist,
      safeSearch: safeSearchEnabled,
      safeSearchMinutes: session.timeLimit,
      ...(session.currentExpiry ? { safeSearchExpiresAt: session.currentExpiry } : {}),
    });

    showSection("login");
    savedMessage.classList.remove("hidden");
    passwordInput.value = "";
    newPasswordInput.value = "";
    stopRemainingUpdater();
  });
});
