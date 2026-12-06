export interface Env {
  DB: D1Database;
  THUMBS?: R2Bucket;
  SYNC_SECRET: string;
}

interface IncomingBookmark {
  url: string;
  title: string;
  author?: string;
  collection?: string;
  tags?: string[];
  caption?: string;
  thumbnail_url?: string;
  saved_at?: string;
}

interface BookmarkRow {
  id: number;
  platform: string;
  url: string;
  title: string;
  author: string;
  collection: string;
  tags: string;
  caption: string;
  thumbnail_url: string;
  r2_thumb_key: string;
  saved_at: string;
  synced_at: string;
}

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/api/health") {
      return Response.json({ ok: true, service: "pindock-worker" }, { headers: corsHeaders });
    }

    if (req.method === "GET" && url.pathname === "/api/latest") {
      return handleLatest(url, env);
    }

    if (req.method === "POST" && url.pathname === "/api/sync") {
      return handleSync(req, env);
    }

    if (req.method === "GET" && url.pathname === "/api/bookmarks") {
      return handleBookmarks(url, env);
    }

    if (req.method === "GET" && url.pathname === "/api/export") {
      return handleExport(url, env);
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/thumb/")) {
      return handleThumb(url, env);
    }

    return new Response("Not Found", { status: 404, headers: corsHeaders });
  },
};

/** Return the 50 most recently synced URLs for a platform so the extension can stop scrolling early. */
async function handleLatest(url: URL, env: Env): Promise<Response> {
  const platform = url.searchParams.get("platform") || "";
  const { results } = await env.DB.prepare(
    "SELECT url FROM bookmarks WHERE platform = ? ORDER BY id DESC LIMIT 50"
  )
    .bind(platform)
    .all<{ url: string }>();

  return Response.json({ urls: results.map((r) => r.url) }, { headers: corsHeaders });
}

/** Authenticate and upsert a batch of synced bookmarks into D1, caching thumbnails in R2 when available. */
async function handleSync(req: Request, env: Env): Promise<Response> {
  const auth = req.headers.get("Authorization");
  if (!env.SYNC_SECRET || auth !== `Bearer ${env.SYNC_SECRET}`) {
    return new Response("Unauthorized", { status: 401, headers: corsHeaders });
  }

  let body: { platform?: string; items?: IncomingBookmark[] };
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400, headers: corsHeaders });
  }

  const platform = body.platform?.trim();
  const items = Array.isArray(body.items) ? body.items.filter((i) => i && i.url) : [];
  if (!platform) {
    return new Response("Missing platform", { status: 400, headers: corsHeaders });
  }

  if (items.length === 0) {
    return Response.json({ synced: 0 }, { headers: corsHeaders });
  }

  const stmt = env.DB.prepare(`
    INSERT INTO bookmarks (platform, url, title, author, collection, tags, caption, thumbnail_url, r2_thumb_key, saved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, url) DO UPDATE SET
      title = excluded.title,
      author = CASE WHEN excluded.author != '' THEN excluded.author ELSE bookmarks.author END,
      tags = excluded.tags,
      collection = excluded.collection,
      caption = CASE WHEN excluded.caption != '' THEN excluded.caption ELSE bookmarks.caption END,
      thumbnail_url = CASE WHEN excluded.thumbnail_url != '' THEN excluded.thumbnail_url ELSE bookmarks.thumbnail_url END,
      r2_thumb_key = CASE WHEN excluded.r2_thumb_key != '' THEN excluded.r2_thumb_key ELSE bookmarks.r2_thumb_key END,
      synced_at = datetime('now')
  `);

  const prepared = await Promise.all(
    items.map(async (item) => {
      let r2Key = "";
      if (env.THUMBS && item.thumbnail_url) {
        r2Key = await cacheThumbnail(env.THUMBS, platform, item.url, item.thumbnail_url);
      }
      return stmt.bind(
        platform,
        item.url,
        item.title || "Untitled",
        item.author || "",
        item.collection || "Uncategorized",
        JSON.stringify(Array.isArray(item.tags) ? item.tags : []),
        item.caption || "",
        item.thumbnail_url || "",
        r2Key,
        item.saved_at || ""
      );
    })
  );

  await env.DB.batch(prepared);
  return Response.json({ synced: items.length }, { headers: corsHeaders });
}

/** Return per-platform counts and the latest bookmarks list for the dashboard UI. */
async function handleBookmarks(url: URL, env: Env): Promise<Response> {
  const platform = url.searchParams.get("platform");
  const counts = await env.DB.prepare(
    "SELECT platform, COUNT(*) as count FROM bookmarks GROUP BY platform"
  ).all<{ platform: string; count: number }>();

  const query = platform
    ? env.DB.prepare("SELECT * FROM bookmarks WHERE platform = ? ORDER BY id DESC LIMIT 200").bind(platform)
    : env.DB.prepare("SELECT * FROM bookmarks ORDER BY id DESC LIMIT 200");

  const { results } = await query.all<BookmarkRow>();
  return Response.json({ counts: counts.results, items: results }, { headers: corsHeaders });
}

/** Export filtered or all bookmarks as a downloadable Markdown file for chatbots and NotebookLM. */
async function handleExport(url: URL, env: Env): Promise<Response> {
  const platform = url.searchParams.get("platform");
  const query = platform
    ? env.DB.prepare("SELECT * FROM bookmarks WHERE platform = ? ORDER BY id DESC").bind(platform)
    : env.DB.prepare("SELECT * FROM bookmarks ORDER BY platform, id DESC");

  const { results } = await query.all<BookmarkRow>();
  const md = buildMarkdown(results);
  return new Response(md, {
    headers: {
      ...corsHeaders,
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": 'attachment; filename="saved-bookmarks.md"',
    },
  });
}

/** Serve a cached thumbnail object from R2 with long-lived cache headers. */
async function handleThumb(url: URL, env: Env): Promise<Response> {
  if (!env.THUMBS) {
    return new Response("R2 bucket not configured", { status: 404, headers: corsHeaders });
  }

  const key = decodeURIComponent(url.pathname.slice("/api/thumb/".length));
  if (!key) {
    return new Response("Not Found", { status: 404, headers: corsHeaders });
  }

  const obj = await env.THUMBS.get(key);
  if (!obj) {
    return new Response("Not Found", { status: 404, headers: corsHeaders });
  }

  const headers = new Headers(corsHeaders);
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  return new Response(obj.body, { headers });
}

/** Download and store a thumbnail in R2 keyed by platform + SHA-1(itemUrl). */
async function cacheThumbnail(
  bucket: R2Bucket,
  platform: string,
  itemUrl: string,
  thumbUrl: string
): Promise<string> {
  try {
    const hash = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(itemUrl));
    const hex = Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const key = `${platform}/${hex}.jpg`;

    if (await bucket.head(key)) {
      return key;
    }

    const res = await fetch(thumbUrl);
    if (!res.ok || !res.body) {
      return "";
    }

    const contentType = res.headers.get("content-type") || "image/jpeg";
    await bucket.put(key, res.body, { httpMetadata: { contentType } });
    return key;
  } catch {
    return "";
  }
}

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function buildMarkdown(rows: BookmarkRow[]): string {
  const byPlatform = new Map<string, BookmarkRow[]>();
  for (const row of rows) {
    const list = byPlatform.get(row.platform) || [];
    list.push(row);
    byPlatform.set(row.platform, list);
  }

  const today = new Date().toISOString().slice(0, 10);
  let out = `# PinDock Saved Bookmarks Export\n- Generated: ${today}\n- Total: ${rows.length} items\n\n`;

  for (const [platform, items] of byPlatform) {
    out += `## ${platform.toUpperCase()} (${items.length})\n`;
    items.forEach((item, i) => {
      const tags = parseTags(item.tags).map((t) => `#${t}`).join(" ");
      out += `${i + 1}. **${item.title}**\n`;
      out += `   - URL: ${item.url}\n`;
      if (item.author) out += `   - Author: ${item.author}\n`;
      if (item.collection) out += `   - Collection: ${item.collection}\n`;
      if (tags) out += `   - Tags: ${tags}\n`;
      if (item.caption) out += `   - Note: ${item.caption.slice(0, 200)}\n`;
    });
    out += "\n";
  }

  return out;
}
