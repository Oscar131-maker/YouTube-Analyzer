import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PostDetail } from '../types'
import PostModal from './PostModal'
import { ConfirmProvider } from './ConfirmDialog'
import type { ReactElement } from 'react'

const renderModal = (ui: ReactElement) =>
  render(<ConfirmProvider>{ui}</ConfirmProvider>)

vi.mock('../api', () => ({
  api: {
    postDetail: vi.fn(),
    categories: vi.fn().mockResolvedValue([]),
    setPostCategories: vi.fn(),
    createCategory: vi.fn(),
    detectClips: vi.fn(),
  },
  pollJob: vi.fn(),
}))

import { api } from '../api'

const DETAIL = {
  id: 'p1',
  short_code: 'p1',
  type: 'Video',
  product_type: null,
  profile_username: 'natgeo',
  caption: 'Hola mundo',
  description: 'Descripción del video',
  hashtags: ['nature'],
  mentions: [],
  url: 'https://www.youtube.com/watch?v=p1',
  timestamp: '2026-01-10T10:00:00Z',
  likes_count: 500,
  comments_count: 12,
  video_play_count: 8000,
  video_duration: 30,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  alt_text: null,
  first_comment: null,
  latest_comments: [],
  source: 'profile',
  media: { image: null, video: '/media/p1/video.mp4' },
  categories: [],
  transcript: null,
  comments: [],
  notes: [],
  clips: [
    { id: 1, post_id: 'p1', n: 1, start_s: 0, end_s: 5.2, thumb_url: null },
    { id: 2, post_id: 'p1', n: 2, start_s: 5.2, end_s: 12.0, thumb_url: null },
  ],
} as unknown as PostDetail

describe('PostModal', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows a loading state before the post resolves', () => {
    vi.mocked(api.postDetail).mockReturnValue(new Promise(() => {}))
    renderModal(<PostModal postId="p1" onClose={vi.fn()} />)
    expect(screen.getByText(/cargando video/i)).toBeTruthy()
  })

  it('renders the Clips tab with detected clips for video posts', async () => {
    vi.mocked(api.postDetail).mockResolvedValue(DETAIL)
    renderModal(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    const clipsTab = screen.getByRole('button', { name: /clips/i })
    expect(clipsTab.textContent).toContain('2')
  })

  it('hides the Clips tab for non-video posts', async () => {
    vi.mocked(api.postDetail).mockResolvedValue({
      ...DETAIL, type: 'Image', clips: [],
    })
    renderModal(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    expect(screen.queryByRole('button', { name: /clips/i })).toBeNull()
  })
})
