// ============================================================
// FocusLock — blocked-page interstitial
// ============================================================

const RETRY_KEY = "focuslockBlockedPageRefreshRetry";
const RETRY_WINDOW_MS = 10_000;

/**
 * Returns true when this load is a manual refresh of a blocked page that should
 * retry the original URL once (instead of looping on the interstitial).
 */
function shouldRetryOriginalUrl(targetUrl) {
  let retryPending = false;
  try {
    const retry = JSON.parse(sessionStorage.getItem(RETRY_KEY) || "null");
    const age = Date.now() - (retry?.timestamp ?? 0);
    retryPending =
      retry?.url === targetUrl?.href && age >= 0 && age < RETRY_WINDOW_MS;
    sessionStorage.removeItem(RETRY_KEY);
  } catch {
    // Session storage unavailable: keep the blocked page visible.
  }

  const navigationType = performance.getEntriesByType("navigation")[0]?.type;
  const isHttp =
    targetUrl?.protocol === "http:" || targetUrl?.protocol === "https:";
  return navigationType === "reload" && !retryPending && isHttp;
}

/** Asks for the settings password; resolves true only if it verifies. */
async function requirePassword(message) {
  const { passwordHash, passwordSalt } = await chrome.storage.local.get([
    "passwordHash",
    "passwordSalt",
  ]);
  const pwd = prompt(message);
  if (pwd === null) return false;

  const ok = await SecureStorage.verifyPassword(pwd, passwordHash, passwordSalt);
  if (!ok) alert("Incorrect password.");
  return ok;
}

/** Sends an update to the background worker and resolves with its response. */
function sendWhitelistUpdate(payload) {
  return chrome.runtime.sendMessage({ type: "UPDATE_WHITELIST", ...payload });
}

/** Navigates the current tab, falling back to plain location change. */
async function navigateTo(url) {
  try {
    await chrome.tabs.update({ url });
  } catch {
    window.location.href = url;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const { domain, url: originalUrl } = WhitelistUtils.parseBlockedPageQuery(
    window.location.search,
  );
  const resolvedUrl = originalUrl || `https://${domain}`;

  let targetUrl;
  try {
    targetUrl = new URL(resolvedUrl);
  } catch {
    // Keep the blocked page visible when its target URL is invalid.
  }

  if (shouldRetryOriginalUrl(targetUrl)) {
    try {
      sessionStorage.setItem(
        RETRY_KEY,
        JSON.stringify({ url: targetUrl.href, timestamp: Date.now() }),
      );
      window.location.replace(targetUrl.href);
      return;
    } catch {
      sessionStorage.removeItem(RETRY_KEY);
    }
  }

  let displayDomain = domain || "";
  let pagePath = "";
  try {
    const u = new URL(resolvedUrl);
    displayDomain = u.hostname.replace(/^www\./, "");
    pagePath = u.pathname + u.search + u.hash;
  } catch {
    // Fall back to the raw domain.
  }

  const isDomainOnly = !pagePath || pagePath === "/";
  document.getElementById("domain-name").textContent = isDomainOnly
    ? displayDomain
    : `${displayDomain}${pagePath}`;

  const messageEl = document.getElementById("message");
  const allowDomainBtn = document.getElementById("allow-domain-btn");
  const allowPageBtn = document.getElementById("allow-page-btn");
  const safeSearchBtn = document.getElementById("safesearch-btn");

  messageEl.textContent = isDomainOnly
    ? "This site isn’t allowed."
    : "This page isn’t allowed.";
  allowDomainBtn.textContent = "Allow site";
  if (isDomainOnly) {
    allowPageBtn.style.display = "none";
  } else {
    allowPageBtn.textContent = "Allow page";
    allowPageBtn.style.display = "block";
  }

  async function addToWhitelist(entry) {
    if (!(await requirePassword(`Enter password to add ${entry} to your whitelist:`))) {
      return;
    }

    const whitelist = await SecureStorage.getWhitelist();
    if (whitelist.includes(entry)) {
      window.location.href = originalUrl;
      return;
    }

    whitelist.push(entry);
    await SecureStorage.saveWhitelist(whitelist);

    try {
      const response = await sendWhitelistUpdate({
        whitelist,
        safeSearch: false,
      });
      if (!response?.success) {
        alert(`Failed to update whitelist: ${response?.error ?? "unknown error"}`);
        return;
      }
      await navigateTo(originalUrl);
    } catch (error) {
      alert(`Could not update whitelist: ${error.message}`);
    }
  }

  allowDomainBtn.addEventListener("click", () => addToWhitelist(displayDomain));
  allowPageBtn.addEventListener("click", () =>
    addToWhitelist(`${displayDomain}${pagePath}`),
  );

  safeSearchBtn.addEventListener("click", async () => {
    if (
      !(await requirePassword(
        "Enter password to temporarily open the web in safe mode:",
      ))
    ) {
      return;
    }

    const { safeSearchDefaultDurationMinutes } =
      await chrome.storage.local.get(["safeSearchDefaultDurationMinutes"]);
    const minutes =
      Number.isInteger(safeSearchDefaultDurationMinutes) &&
      safeSearchDefaultDurationMinutes > 0
        ? safeSearchDefaultDurationMinutes
        : WhitelistUtils.DEFAULT_SAFE_SEARCH_DURATION_MINUTES;
    const expiresAt = Date.now() + minutes * 60 * 1000;
    const durationText = `${minutes} min${minutes === 1 ? "" : "s"}`;

    await chrome.storage.local.set({
      safeSearch: true,
      safeSearchExpiresAt: expiresAt,
      safeSearchDurationMinutes: minutes,
      safeSearchDurationText: durationText,
    });

    try {
      const response = await sendWhitelistUpdate({
        whitelist: await SecureStorage.getWhitelist(),
        safeSearch: true,
        safeSearchMinutes: minutes,
        safeSearchExpiresAt: expiresAt,
      });
      if (!response?.success) throw new Error(response?.error ?? "unknown");
      await navigateTo(originalUrl || resolvedUrl);
    } catch {
      alert("Unable to enable Safe Search mode. Please try again.");
    }
  });
});
