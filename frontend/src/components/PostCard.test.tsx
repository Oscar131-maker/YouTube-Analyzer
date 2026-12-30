import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Post } from '../types'
import PostCard from './PostCard'

const post = (over: Partial<Post> = {}): Post => ({
  id: 'p1',
  short_code: 'p1',
  type: 'Video',
  product_type: null,
  profile_username: 'natgeo',
  caption: null,
  description: null,
  hashtags: null,
  mentions: null,
  url: 'https://www.youtube.com/watch?v=p1',
  timestamp: '2026-01-10T10:00:00Z',
  likes_count: 12_500,
  comments_count: 340,
  video_play_count: null,
  video_duration: 45,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  alt_text: null,
  first_comment: null,
  latest_comments: null,
  media: { image: null },
  ...over,
})

describe('PostCard', () => {
  it('renders the type badge and formatted like count', () => {
    render(<PostCard post={post()} onOpen={() => {}} />)
    expect(screen.getByText('Video')).toBeTruthy()
    expect(screen.getByText('12.5K')).toBeTruthy()
  })

  it('shows "sin media" when no thumbnail is available', () => {
    render(<PostCard post={post()} onOpen={() => {}} />)
    expect(screen.getByText('sin media')).toBeTruthy()
  })

  it('shows the Short badge and duration for shorts', () => {
    render(<PostCard post={post({ type: 'Short', video_duration: 32 })} onOpen={() => {}} />)
    expect(screen.getByText('Short')).toBeTruthy()
    expect(screen.getByText('0:32')).toBeTruthy()
  })

  it('fires onOpen when clicked', () => {
    const onOpen = vi.fn()
    render(<PostCard post={post()} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button'))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('renders positive delta with + sign (compare mode)', () => {
    render(<PostCard post={post()} onOpen={() => {}} delta={42} />)
    expect(screen.getByText('+42%')).toBeTruthy()
  })
})
