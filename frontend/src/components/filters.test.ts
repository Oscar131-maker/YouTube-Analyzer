import { describe, expect, it } from 'vitest'
import type { Post } from '../types'
import { applyFilters, countActive, EMPTY_FILTERS, engagementRatio, sortPosts } from './FilterBar'

const mk = (over: Partial<Post>): Post =>
  ({
    id: 'x', type: 'Video',
    likes_count: 0, comments_count: 0, video_play_count: 0,
    video_duration: null, timestamp: '2026-01-10',
    ...over,
  }) as Post

describe('engagementRatio', () => {
  it('is comments/likes as a percentage', () => {
    expect(engagementRatio(mk({ likes_count: 200, comments_count: 10 }))).toBe(5)
  })
  it('returns 0 when likes are 0 or missing', () => {
    expect(engagementRatio(mk({ likes_count: 0, comments_count: 10 }))).toBe(0)
    expect(engagementRatio(mk({ likes_count: null }))).toBe(0)
  })
})

describe('applyFilters', () => {
  const posts = [
    mk({ id: 'v', type: 'Video', likes_count: 100 }),
    mk({ id: 'i', type: 'Short', likes_count: 50 }),
    mk({ id: 'c1', type: 'Video', categories: [{ id: 1, name: 'A', color: null }] }),
    mk({ id: 'c2', type: 'Video', categories: [{ id: 2, name: 'B', color: null }] }),
    mk({ id: 'none' }),
  ]

  it('empty filters pass everything', () => {
    expect(applyFilters(posts, EMPTY_FILTERS)).toHaveLength(5)
  })

  it('type filter narrows by video type', () => {
    const out = applyFilters(posts, { ...EMPTY_FILTERS, type: 'Video' })
    expect(out.map((p) => p.id)).toEqual(['v', 'c1', 'c2', 'none'])
  })

  it('category filter uses OR semantics — ANY selected category matches', () => {
    const out = applyFilters(posts, { ...EMPTY_FILTERS, catIds: [1, 2] })
    expect(out.map((p) => p.id)).toEqual(['c1', 'c2'])
  })

  it('uncategorized posts fail when a category filter is set', () => {
    const out = applyFilters(posts, { ...EMPTY_FILTERS, catIds: [1] })
    expect(out.map((p) => p.id)).toEqual(['c1'])
    expect(out.find((p) => p.id === 'none')).toBeUndefined()
  })

  it('likes range filters inclusively', () => {
    const out = applyFilters(posts, { ...EMPTY_FILTERS, minLikes: '50', maxLikes: '100' })
    expect(out.map((p) => p.id)).toEqual(['v', 'i'])
  })

  it('date range slices on ISO date prefix', () => {
    const out = applyFilters(posts, { ...EMPTY_FILTERS, dateFrom: '2026-02-01' })
    expect(out).toHaveLength(0)
  })
})

describe('countActive', () => {
  it('counts each category as one active filter', () => {
    expect(countActive(EMPTY_FILTERS)).toBe(0)
    expect(countActive({ ...EMPTY_FILTERS, catIds: [1, 2] })).toBe(2)
    expect(countActive({ ...EMPTY_FILTERS, catIds: [1], minLikes: '10', type: 'Video' })).toBe(3)
  })
})

describe('sortPosts', () => {
  const posts = [
    mk({ id: 'low', likes_count: 10 }),
    mk({ id: 'high', likes_count: 100 }),
    mk({ id: 'eng', likes_count: 50, comments_count: 50 }),
  ]

  it('likes sorts descending and does not mutate the input', () => {
    const out = sortPosts(posts, 'likes')
    expect(out[0].id).toBe('high')
    expect(posts[0].id).toBe('low') // original untouched
  })

  it('engagement sorts by comments/likes ratio', () => {
    expect(sortPosts(posts, 'engagement')[0].id).toBe('eng')
  })

  it('recent keeps API order', () => {
    expect(sortPosts(posts, 'recent').map((p) => p.id)).toEqual(['low', 'high', 'eng'])
  })
})
