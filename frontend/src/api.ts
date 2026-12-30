import type { Category, Clip, CostsResponse, Job, Note, Post, PostDetail, Profile, ProfileNote } from './types'

const BASE = '/api'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init)
  if (res.status === 401 && !path.startsWith('/auth/')) {
    // session expired while the app was open — LoginGate listens for this
    window.dispatchEvent(new Event('ia:unauthorized'))
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.detail || `HTTP ${res.status}`)
  }
  return res.json()
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const api = {
  authCheck: () =>
    req<{ required: boolean; authenticated: boolean }>('/auth/check'),
  login: (username: string, password: string) =>
    req<{ ok: boolean }>('/auth/login', json({ username, password })),
  logout: () => req<{ ok: boolean }>('/auth/logout', { method: 'POST' }),

  profiles: () => req<Profile[]>('/profiles'),
  profile: (u: string) => req<Profile>(`/profiles/${u}`),
  posts: (u: string) => req<Post[]>(`/profiles/${u}/posts`),
  postDetail: (id: string) => req<PostDetail>(`/posts/${id}`),

  scrape: (body: {
    url: string
    language: string
    results_limit: number
    only_newer_than?: string | null
    download_media: boolean
  }) => req<{ job_id: string; username: string }>('/scrape', json(body)),

  job: (id: string) => req<Job>(`/jobs/${id}`),
  jobs: () => req<Job[]>('/jobs'),
  recoverJob: (id: string) =>
    req<{ job_id: string; recovered_from: string }>(`/jobs/${id}/recover`, { method: 'POST' }),

  refreshProfile: (username: string, mode: 'new' | 'window' | 'full', resultsLimit = 500) =>
    req<{ job_id: string; username: string; cutoff: string | null }>(
      `/profiles/${username}/refresh?mode=${mode}&results_limit=${resultsLimit}`,
      { method: 'POST' }),
  refreshTopPosts: (username: string, limit = 20) =>
    req<{ job_id: string; username: string; urls: number }>(
      `/profiles/${username}/refresh-top?limit=${limit}`, { method: 'POST' }),
  refreshPost: (id: string) =>
    req<{ job_id: string }>(`/posts/${id}/refresh`, { method: 'POST' }),
  savePosts: (urls: string[], downloadMedia = true) =>
    req<{ job_id: string }>('/posts/save', json({ urls, download_media: downloadMedia })),
  savedPosts: () => req<Post[]>('/saved-posts'),
  refreshSavedPosts: () =>
    req<{ job_id: string; urls: number }>('/saved-posts/refresh', { method: 'POST' }),
  deletePost: (id: string) =>
    req<{ ok: boolean }>(`/posts/${id}`, { method: 'DELETE' }),
  deleteProfile: (username: string) =>
    req<{ ok: boolean; deleted_posts: number }>(`/profiles/${username}`, { method: 'DELETE' }),

  categories: () => req<Category[]>('/categories'),
  createCategory: (name: string) =>
    req<Category>('/categories', json({ name })),
  deleteCategory: (id: number) =>
    req<{ ok: boolean }>(`/categories/${id}`, { method: 'DELETE' }),
  setPostCategories: (postId: string, categoryIds: number[]) =>
    req<Post>(`/posts/${postId}/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category_ids: categoryIds }),
    }),
  postClips: (postId: string) => req<Clip[]>(`/posts/${postId}/clips`),
  detectClips: (postId: string) =>
    req<{ job_id: string }>(`/posts/${postId}/clips`, { method: 'POST' }),

  costs: (params: { from?: string; to?: string; provider?: string; scope?: string }) => {
    const qs = new URLSearchParams()
    if (params.from) qs.set('from', params.from)
    if (params.to) qs.set('to', params.to)
    if (params.provider) qs.set('provider', params.provider)
    if (params.scope) qs.set('scope', params.scope)
    return req<CostsResponse>(`/costs?${qs}`)
  },

  downloadMedia: (id: string) =>
    req<{ job_id: string }>(`/posts/${id}/download`, { method: 'POST' }),
  transcribe: (id: string, language?: string) =>
    req<{ job_id: string }>(`/posts/${id}/transcribe`, json({ language: language || null })),
  comments: (id: string) =>
    req<{ job_id: string }>(`/posts/${id}/comments`, { method: 'POST' }),
  extractAudio: (id: string) =>
    req<{ job_id: string }>(`/posts/${id}/extract-audio`, { method: 'POST' }),
  profileNotes: (u: string) => req<ProfileNote[]>(`/profiles/${u}/notes`),

  addNote: (id: string, kind: string, text: string) =>
    req<Note>(`/posts/${id}/notes`, json({ kind, text })),
  deleteNote: (id: number) =>
    req<{ ok: boolean }>(`/notes/${id}`, { method: 'DELETE' }),

  saveThumbText: (id: string, text: string) =>
    req<{ ok: boolean; text: string | null }>(`/posts/${id}/thumb-text`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }),
  saveThumbBoard: async (id: string, png: Blob) => {
    const res = await fetch(`${BASE}/posts/${id}/thumb-board`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: png,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.detail || `HTTP ${res.status}`)
    }
    return res.json() as Promise<{ ok: boolean; url: string }>
  },
  deleteThumbBoard: (id: string) =>
    req<{ ok: boolean }>(`/posts/${id}/thumb-board`, { method: 'DELETE' }),
}

export async function pollJob(jobId: string, onUpdate?: (j: Job) => void): Promise<Job> {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const job = await api.job(jobId)
    onUpdate?.(job)
    if (job.status !== 'running') return job
    await new Promise((r) => setTimeout(r, 2000))
  }
}
