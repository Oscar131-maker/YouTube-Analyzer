export interface DescLink {
  text: string | null
  url: string
}

export interface Profile {
  username: string
  full_name: string | null          // channel name
  biography: string | null          // channel description
  followers_count: number | null    // subscribers
  posts_count: number | null        // total videos on the channel
  profile_pic_url: string | null    // channelAvatarUrl
  banner_url?: string | null        // channelBannerUrl
  channel_id?: string | null        // UC… channel id
  joined_date?: string | null       // channelJoinedDate
  location?: string | null          // channelLocation (country)
  total_views?: number | null       // channelTotalViews (all-time views)
  verified?: number                 // isChannelVerified
  links_json?: string | null        // channelDescriptionLinks (raw json)
  url: string | null
  language: string
  scraped_at: string | null
  stored_posts?: number
  newest_post_ts?: string | null
}

export interface PostMedia {
  image?: string | null
  video?: string | null
  audio?: string | null
  thumb_board?: string | null   // user whiteboard drawing over the thumbnail
}

export interface Category {
  id: number
  name: string
  color: string | null
  created_at?: string
  post_count?: number
}

export interface Clip {
  id: number
  post_id: string
  n: number
  start_s: number
  end_s: number
  thumb_url: string | null
}

export interface Post {
  id: string                        // YouTube video id
  short_code: string | null         // same video id
  type: 'Video' | 'Short' | 'Stream' | string
  product_type: string | null
  profile_username: string
  caption: string | null            // video title
  description: string | null        // full video description
  hashtags: string[] | null
  mentions: string[] | null
  comments_turned_off?: number      // commentsTurnedOff
  is_age_restricted?: number        // isAgeRestricted
  is_members_only?: number          // isMembersOnly
  is_paid_content?: number          // isPaidContent (paid promotion)
  description_links?: DescLink[] | null
  translated_title?: string | null
  translated_text?: string | null
  location?: string | null
  collaborators?: unknown[] | null
  subtitles?: unknown | null        // raw subtitles payload (actor)
  ai_summary?: string | null        // aiVideoSummary
  ai_description?: string | null    // aiVideoDescription
  url: string | null
  timestamp: string | null          // upload date
  likes_count: number | null
  comments_count: number | null
  video_play_count: number | null   // viewCount
  video_duration: number | null     // seconds
  is_pinned: number
  display_url: string | null        // thumbnailUrl
  video_url: string | null
  alt_text: string | null
  first_comment: string | null
  latest_comments: Comment[] | null
  source?: 'profile' | 'manual'
  media: PostMedia
  categories?: Category[]
  thumb_text?: string | null      // user's thumbnail annotation (Miniatura tab)
}

export interface TranscriptSegment {
  start: number
  end: number
  text: string
}

export interface Transcript {
  post_id: string
  text: string
  segments: TranscriptSegment[]
  engine: string
  language: string
  status: string
}

export interface Comment {
  id: string
  post_id?: string
  text: string
  ownerUsername?: string
  owner_username?: string
  likesCount?: number
  likes_count?: number
  timestamp: string
}

export interface Note {
  id: number
  post_id: string
  kind: 'general' | 'works' | 'doesnt_work' | string
  text: string
  created_at: string
}

export interface PostDetail extends Post {
  transcript: Transcript | null
  audio_url: string | null
  comments: Comment[]
  clips: Clip[]
  notes: Note[]
}

export interface ProfileNote {
  id: number
  post_id: string
  kind: string
  text: string
  created_at: string
  post_type: string
  post_timestamp: string | null
  short_code: string | null
  post_url: string | null
}

export interface Job {
  id: string
  kind: string
  status: 'running' | 'done' | 'error'
  detail: string | null
  username: string | null
  progress?: number
  run_id?: string | null
  dataset_id?: string | null
}

export interface CostRow {
  id: number
  created_at: string
  provider: string
  service: string
  operation: string
  profile_username: string | null
  post_id: string | null
  post_source?: string | null
  post_profile?: string | null
  post_url?: string | null
  short_code?: string | null
  units: number | null
  unit_kind: string | null
  items: number | null
  cost_usd: number | null
  estimated: number
}

export interface CostsResponse {
  rows: CostRow[]
  summary: {
    total_usd: number
    count: number
    by_provider: Record<string, number>
  }
  by_profile: { username: string; cost_usd: number; runs: number }[]
  by_post: { post_id: string; short_code: string | null; url: string | null; cost_usd: number; runs: number }[]
}
