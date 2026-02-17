import type { Episode, PodcastMeta } from "./types.ts";

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatRfc2822(iso: string): string {
  return new Date(iso).toUTCString();
}

function buildItem(ep: Episode, baseUrl: string): string {
  const url = `${baseUrl}/episodes/${ep.filename}`;
  const linkTag = ep.link ? `\n      <link>${escapeXml(ep.link)}</link>` : "";
  return `    <item>
      <title>${escapeXml(ep.title)}</title>${linkTag}
      <description>${escapeXml(ep.description)}</description>
      <enclosure url="${escapeXml(url)}" length="${ep.fileSize}" type="audio/mpeg"/>
      <guid isPermaLink="false">${escapeXml(ep.id)}</guid>
      <pubDate>${formatRfc2822(ep.pubDate)}</pubDate>
      <itunes:duration>${ep.duration}</itunes:duration>
      <itunes:explicit>${ep.explicit ? "true" : "false"}</itunes:explicit>
      <itunes:episodeType>${ep.episodeType}</itunes:episodeType>
      <itunes:episode>${ep.episodeNumber}</itunes:episode>
    </item>`;
}

export function buildFeedXml(meta: PodcastMeta, episodes: Episode[]): string {
  const sorted = [...episodes].sort(
    (a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime(),
  );

  const items = sorted.map((ep) => buildItem(ep, meta.baseUrl)).join("\n");
  const lastBuild = new Date().toUTCString();

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:itunes="http://www.itunes.apple.com/dtds/podcast-1.0.dtd"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(meta.title)}</title>
    <description>${escapeXml(meta.description)}</description>
    <language>${meta.language}</language>
    <lastBuildDate>${lastBuild}</lastBuildDate>
    <atom:link href="${escapeXml(meta.baseUrl)}/feed.xml" rel="self" type="application/rss+xml"/>
    <link>${escapeXml(meta.baseUrl)}</link>
    <itunes:type>${meta.type}</itunes:type>
    <itunes:author>${escapeXml(meta.author)}</itunes:author>
    <itunes:owner>
      <itunes:name>${escapeXml(meta.author)}</itunes:name>
      <itunes:email>${escapeXml(meta.email)}</itunes:email>
    </itunes:owner>
    <image>
      <url>${escapeXml(meta.baseUrl)}/icon.png</url>
      <title>${escapeXml(meta.title)}</title>
      <link>${escapeXml(meta.baseUrl)}</link>
    </image>
    <itunes:image href="${escapeXml(meta.baseUrl)}/icon.png"/>
    <itunes:category text="${escapeXml(meta.category)}"/>
    <itunes:explicit>${meta.explicit ? "true" : "false"}</itunes:explicit>
${items}
  </channel>
</rss>`;
}
