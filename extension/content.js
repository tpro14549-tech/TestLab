const ADAPTERS = {
  youtube: () =>
    Array.from(document.querySelectorAll("ytd-playlist-video-renderer")).map((el) => ({
      url: el.querySelector("a#video-title")?.href?.split("&list=")[0] || "",
      title: el.querySelector("a#video-title")?.textContent?.trim() || "",
      author: el.querySelector("ytd-channel-name a")?.textContent?.trim() || "",
      thumbnail_url: el.querySelector("img")?.src || "",
      collection: "Watch Later",
    })),

  x: () =>
    Array.from(document.querySelectorAll('article[data-testid="tweet"]')).map((el) => {
      const link = el.querySelector('a[href*="/status/"]')?.href || "";
      const text = el.querySelector('[data-testid="tweetText"]')?.textContent?.trim() || "";
      const tags = (text.match(/#\w+/g) || []).map((t) => t.slice(1));
      return {
        url: link,
        title: text.slice(0, 80) || "X Bookmark",
        author:
          el.querySelector('[data-testid="User-Name"]')?.textContent?.split("@")[1]?.split("·")[0]?.trim() || "",
        caption: text,
        tags,
        thumbnail_url: el.querySelector('img[src*="pbs.twimg.com/media"]')?.src || "",
      };
    }),

  reddit: () =>
    Array.from(document.querySelectorAll("shreddit-post, .thing")).map((el) => {
      const a = el.querySelector('a[slot="title"], a.title');
      const sub =
        el.getAttribute("subreddit-prefixed-name") ||
        el.querySelector('a[href^="/r/"]')?.textContent?.trim() ||
        "";
      return {
        url: a?.href || "",
        title: a?.textContent?.trim() || el.getAttribute("post-title") || "",
        author: el.getAttribute("author") || "",
        collection: sub,
        tags: sub ? [sub.replace(/^r\//, "")] : [],
        thumbnail_url: el.querySelector('img[src*="redd.it"], img[src*="redditmedia"]')?.src || "",
      };
    }),

  instagram: () =>
    Array.from(document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')).map((a) => {
      const img = a.querySelector("img");
      const alt = img?.getAttribute("alt") || "";
      const tags = (alt.match(/#\w+/g) || []).map((t) => t.slice(1));
      return {
        url: a.href.split("?")[0],
        title: alt.slice(0, 80) || "Instagram Saved Post",
        caption: alt,
        tags,
        thumbnail_url: img?.src || "",
        collection: "All Posts",
      };
    }),

  tiktok: () =>
    Array.from(document.querySelectorAll('[data-e2e="favorites-item"], a[href*="/video/"]')).map((node) => {
      const a = node.tagName === "A" ? node : node.querySelector('a[href*="/video/"]');
      const img = node.querySelector("img");
      const alt = img?.getAttribute("alt") || "";
      const tags = (alt.match(/#\w+/g) || []).map((t) => t.slice(1));
      const authorMatch = a?.href?.match(/@([^/]+)/);
      return {
        url: a?.href?.split("?")[0] || "",
        title: alt.slice(0, 80) || "TikTok Favorite",
        author: authorMatch ? `@${authorMatch[1]}` : "",
        caption: alt,
        tags,
        thumbnail_url: img?.src || "",
        collection: "Favorites",
      };
    }),

  facebook: () =>
    Array.from(
      document.querySelectorAll(
        'div[role="main"] a[href*="/posts/"], div[role="main"] a[href*="/reel/"], div[role="main"] a[href*="/videos/"]'
      )
    ).map((a) => {
      const card = a.closest('div[role="article"]') || a.parentElement?.parentElement;
      const img = card?.querySelector("img");
      return {
        url: a.href.split("?")[0],
        title: a.textContent?.trim().slice(0, 80) || img?.alt?.slice(0, 80) || "Facebook Saved Item",
        thumbnail_url: img?.src || "",
        collection: "Saved",
      };
    }),

  pinterest: () =>
    Array.from(document.querySelectorAll('[data-test-id="pin"], [data-grid-item="true"]')).map((el) => {
      const a = el.querySelector('a[href*="/pin/"]');
      const img = el.querySelector("img");
      const title = img?.getAttribute("alt")?.trim() || el.textContent?.trim().slice(0, 80) || "Pinterest Pin";
      return {
        url: a?.href?.split("?")[0] || "",
        title,
        thumbnail_url: img?.src || "",
        collection: document.querySelector("h1")?.textContent?.trim() || "Saved Pins",
      };
    }),
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "COLLECT") {
    scrollAndCollect(msg.platform, new Set(msg.knownUrls || []))
      .then(sendResponse)
      .catch(() => sendResponse([]));
    return true;
  }
});

async function preparePlatformView(platform) {
  if (platform === "tiktok") {
    const favTab = Array.from(document.querySelectorAll('[role="tab"], p, span')).find(
      (el) => el.textContent?.trim() === "Favorites"
    );
    if (favTab) {
      favTab.click();
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

async function scrollAndCollect(platform, knownSet, maxScrolls = 25) {
  const extract = ADAPTERS[platform];
  if (!extract) return [];

  await preparePlatformView(platform);

  const seen = new Map();
  for (let i = 0; i < maxScrolls; i++) {
    let hitKnown = false;
    for (const item of extract()) {
      if (!item.url) continue;
      if (knownSet.has(item.url)) {
        hitKnown = true;
        break;
      }
      if (!seen.has(item.url)) {
        seen.set(item.url, item);
      }
    }
    if (hitKnown) break;

    window.scrollBy(0, window.innerHeight * 2);
    await new Promise((r) => setTimeout(r, 900 + Math.random() * 600));
  }

  return Array.from(seen.values());
}
