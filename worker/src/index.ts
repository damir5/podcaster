interface Env {
  PODCAST_BUCKET: R2Bucket;
}

const CONTENT_TYPES: Record<string, string> = {
  "feed.xml": "application/rss+xml; charset=utf-8",
  "icon.png": "image/png",
};

function getContentType(key: string): string {
  if (key in CONTENT_TYPES) return CONTENT_TYPES[key];
  if (key.endsWith(".mp3")) return "audio/mpeg";
  return "application/octet-stream";
}

function getCacheSeconds(key: string): number {
  if (key === "feed.xml") return 300; // 5 min
  return 86400; // 1 day
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    let path = url.pathname.replace(/^\/+/, "");

    // Route aliases
    if (path === "" || path === "feed" || path === "feed.xml") {
      path = "feed.xml";
    }

    const object = await env.PODCAST_BUCKET.get(path);
    if (!object) {
      return new Response("Not Found", { status: 404 });
    }

    const contentType = getContentType(path);
    const cacheSeconds = getCacheSeconds(path);

    return new Response(object.body, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": `public, max-age=${cacheSeconds}`,
        "Content-Length": String(object.size),
      },
    });
  },
};
