const PLATFORM_SAVED_URLS = {
  youtube: "https://www.youtube.com/playlist?list=WL",
  x: "https://x.com/i/bookmarks",
  reddit: "https://www.reddit.com/user/me/saved/",
  instagram: "https://www.instagram.com/",
  tiktok: "https://www.tiktok.com/",
  facebook: "https://www.facebook.com/saved",
  pinterest: "https://www.pinterest.com/",
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "SYNC_PLATFORM") {
    syncPlatform(msg.platform)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Sync failed" }));
    return true;
  }
});

async function getConfig() {
  const { workerUrl, syncSecret } = await chrome.storage.local.get(["workerUrl", "syncSecret"]);
  const cleanUrl = (workerUrl || "").trim().replace(/\/+$/, "");
  const cleanSecret = (syncSecret || "").trim();
  if (!cleanUrl || !cleanSecret) {
    throw new Error("Configure Worker URL and Sync Secret in PinDock Settings first.");
  }
  return { workerUrl: cleanUrl, syncSecret: cleanSecret };
}

async function syncPlatform(platform) {
  const startUrl = PLATFORM_SAVED_URLS[platform];
  if (!startUrl) {
    throw new Error(`Unsupported platform: ${platform}`);
  }

  const { workerUrl, syncSecret } = await getConfig();

  // 1. Fetch already-synced URLs for incremental stopping
  const latestRes = await fetch(`${workerUrl}/api/latest?platform=${encodeURIComponent(platform)}`);
  if (!latestRes.ok) {
    throw new Error(`Failed to query /api/latest (HTTP ${latestRes.status})`);
  }
  const { urls: knownUrls = [] } = await latestRes.json();

  // 2. Open saved page in a background tab
  const tab = await chrome.tabs.create({ url: startUrl, active: false });

  try {
    await waitForTabLoad(tab.id);

    // 3. Handle platforms whose Saved/Favorites URL depends on the logged-in username
    if (platform === "instagram" || platform === "tiktok") {
      const targetUrl = await resolveProfileSavedUrl(tab.id, platform);
      if (targetUrl) {
        await chrome.tabs.update(tab.id, { url: targetUrl });
        await waitForTabLoad(tab.id);
      }
    }

    // 4. Inject content script and collect bookmarks
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });

    const collected = await chrome.tabs.sendMessage(tab.id, {
      action: "COLLECT",
      platform,
      knownUrls,
    });

    const items = Array.isArray(collected) ? collected : [];

    // 5. Push batch to Cloudflare Worker -> D1 (+ optional R2 thumbnail caching)
    if (items.length > 0) {
      const syncRes = await fetch(`${workerUrl}/api/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${syncSecret}`,
        },
        body: JSON.stringify({ platform, items }),
      });

      if (!syncRes.ok) {
        throw new Error(`Worker /api/sync failed (HTTP ${syncRes.status})`);
      }
    }

    return { platform, syncedCount: items.length };
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function resolveProfileSavedUrl(tabId, platform) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (plat) => {
      if (plat === "instagram" && !location.pathname.includes("/saved")) {
        const profileHref = document
          .querySelector('a[href^="/"][role="link"] img[alt*="profile picture"]')
          ?.closest("a")
          ?.getAttribute("href");
        if (profileHref) {
          return `${location.origin}${profileHref}saved/all-posts/`;
        }
      }
      if (plat === "tiktok" && !location.pathname.includes("/@")) {
        const profileLink = document.querySelector('a[data-e2e="nav-profile"]')?.getAttribute("href");
        if (profileLink) {
          return `${location.origin}${profileLink}`;
        }
      }
      return null;
    },
    args: [platform],
  });

  return result || null;
}

function waitForTabLoad(tabId, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out waiting for tab to load"));
    }, timeoutMs);

    function listener(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        setTimeout(resolve, 2000); // Allow SPA hydration
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
}
