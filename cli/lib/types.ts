export interface PodcastMeta {
  title: string;
  description: string;
  language: string;
  author: string;
  email: string;
  baseUrl: string;
  category: string;
  explicit: boolean;
  type: "episodic" | "serial";
}

export interface Episode {
  id: string;
  title: string;
  description: string;
  filename: string;
  fileSize: number;
  duration: string; // HH:MM:SS
  pubDate: string; // ISO 8601
  episodeNumber: number;
  explicit: boolean;
  episodeType: "full" | "trailer" | "bonus";
  link?: string; // original source URL
}

export interface FeedData {
  meta: PodcastMeta;
  episodes: Episode[];
}
