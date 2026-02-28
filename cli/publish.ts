#!/usr/bin/env -S deno run -A
import { parseArgs } from "jsr:@std/cli/parse-args";
import type { Episode, FeedData, PodcastMeta } from "./lib/types.ts";
import { r2Delete, r2Get, r2Put, r2PutBody } from "./lib/r2.ts";
import { buildFeedXml } from "./lib/feed.ts";
import { dirname, fromFileUrl, join } from "jsr:@std/path";

const PROJECT_ROOT = join(dirname(fromFileUrl(import.meta.url)), "..");

const args = parseArgs(Deno.args, {
  string: [
    "title",
    "author",
    "email",
    "base-url",
    "audio",
    "description",
    "date",
    "episode-type",
    "duration",
    "id",
    "link",
  ],
  boolean: ["json"],
  default: {
    "episode-type": "full",
    description: "",
  },
});

const command = args._[0] as string;

async function getEpisodesJson(): Promise<FeedData> {
  const raw = await r2Get("episodes.json");
  return JSON.parse(raw) as FeedData;
}

function printResult(payload: Record<string, unknown>) {
  if (args.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else if (typeof payload.audioUrl === "string") {
    console.log(payload.audioUrl);
  } else if (typeof payload.feedUrl === "string") {
    console.log(payload.feedUrl);
  }
}

async function saveAndRebuild(data: FeedData): Promise<void> {
  await r2PutBody("episodes.json", JSON.stringify(data, null, 2), "application/json");
  const xml = buildFeedXml(data.meta, data.episodes);
  await r2PutBody("feed.xml", xml, "application/rss+xml");
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function getDuration(audioPath: string): Promise<string> {
  try {
    const cmd = new Deno.Command("ffprobe", {
      args: [
        "-v",
        "quiet",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        audioPath,
      ],
      stdout: "piped",
      stderr: "piped",
    });
    const { stdout } = await cmd.output();
    const seconds = parseFloat(new TextDecoder().decode(stdout).trim());
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${
      String(s).padStart(2, "0")
    }`;
  } catch {
    return "00:00:00";
  }
}

switch (command) {
  case "init": {
    const title = args.title || "Podcaster";
    const author = args.author || "Damir";
    const email = args.email || "";
    const baseUrl = (args["base-url"] || "").replace(/\/$/, "");

    if (!baseUrl) {
      console.error("--base-url is required");
      Deno.exit(1);
    }

    const meta: PodcastMeta = {
      title,
      description: `${title} — a personal podcast`,
      language: "en",
      author,
      email,
      baseUrl,
      category: "Personal Journals",
      explicit: false,
      type: "episodic",
    };

    const data: FeedData = { meta, episodes: [] };

    // Upload icon if it exists
    const iconPath = join(PROJECT_ROOT, "assets", "icon.png");
    try {
      await Deno.stat(iconPath);
      console.log("Uploading icon.png...");
      await r2Put("icon.png", iconPath);
    } catch {
      console.log("No assets/icon.png found, skipping icon upload.");
    }

    await saveAndRebuild(data);
    printResult({
      title,
      feedUrl: `${baseUrl}/feed.xml`,
      author,
      email,
    });
    break;
  }

  case "publish": {
    const title = args.title;
    const audioPath = args.audio;

    if (!title || !audioPath) {
      console.error("--title and --audio are required");
      Deno.exit(1);
    }

    const data = await getEpisodesJson();
    const date = args.date || new Date().toISOString().split("T")[0];
    const slug = slugify(title);
    const filename = `ep-${date}-${slug}.mp3`;
    const stat = await Deno.stat(audioPath);

    const duration = args.duration || await getDuration(audioPath);

    const episode: Episode = {
      id: `${date}-${slug}`,
      title,
      description: args.description || title,
      filename,
      fileSize: stat.size,
      duration,
      pubDate: new Date(date).toISOString(),
      episodeNumber: data.episodes.length + 1,
      explicit: false,
      episodeType: (args["episode-type"] as Episode["episodeType"]) || "full",
      ...(args.link ? { link: args.link } : {}),
    };

    console.log(`Uploading ${filename} (${(stat.size / 1024 / 1024).toFixed(1)} MB)...`);
    await r2Put(`episodes/${filename}`, audioPath);

    data.episodes.push(episode);
    await saveAndRebuild(data);

    printResult({
      id: episode.id,
      title,
      episodeNumber: episode.episodeNumber,
      audioUrl: `${data.meta.baseUrl}/episodes/${filename}`,
      feedUrl: `${data.meta.baseUrl}/feed.xml`,
      duration,
      date,
      link: args.link || null,
    });
    break;
  }

  case "list": {
    const data = await getEpisodesJson();
    if (data.episodes.length === 0) {
      console.log("No episodes.");
      break;
    }
    for (const ep of data.episodes) {
      console.log(`#${ep.episodeNumber}  ${ep.pubDate.split("T")[0]}  ${ep.title}  [${ep.id}]`);
    }
    break;
  }

  case "delete": {
    const id = args.id;
    if (!id) {
      console.error("--id is required");
      Deno.exit(1);
    }

    const data = await getEpisodesJson();
    const idx = data.episodes.findIndex((e) => e.id === id);
    if (idx === -1) {
      console.error(`Episode not found: ${id}`);
      Deno.exit(1);
    }

    const ep = data.episodes[idx];
    console.log(`Deleting: "${ep.title}"...`);
    await r2Delete(`episodes/${ep.filename}`);
    data.episodes.splice(idx, 1);

    // Renumber
    data.episodes.forEach((e, i) => e.episodeNumber = i + 1);

    await saveAndRebuild(data);
    console.log("Deleted and feed rebuilt.");
    break;
  }

  default:
    console.log(`Usage: publish.ts <init|publish|list|delete>

Commands:
  init     Initialize podcast feed
           --title, --author, --email, --base-url (required)

  publish  Upload episode and update feed
           --title (required), --audio <path> (required)
           --description, --date, --episode-type, --duration, --link

  list     List all episodes

  delete   Remove an episode
           --id (required)`);
}
