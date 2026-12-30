import { describe, expect, it } from 'vitest'
import type { Post } from '../types'
import {
  aggregate, byCategory, durBucket, emojiCount, groupAvg, histogram,
  pearson, questionCount,
} from './stats'

const mk = (over: Partial<Post>): Post =>
  ({
    id: 'x', type: 'Video', product_type: null,
    likes_count: 0, comments_count: 0, video_play_count: 0,
    caption: '', hashtags: [], ...over,
  }) as Post

describe('pearson', () => {
  it('returns +1 for perfect positive correlation', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1)
  })
  it('returns -1 for perfect negative correlation', () => {
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1)
  })
  it('returns 0 with fewer than 3 samples', () => {
    expect(pearson([1, 2], [1, 2])).toBe(0)
  })
  it('returns 0 on degenerate variance', () => {
    expect(pearson([5, 5, 5, 5], [1, 2, 3, 4])).toBe(0)
  })
})

describe('aggregate', () => {
  it('computes n, mean, median and hit lists', () => {
    const posts = [
      mk({ likes_count: 100 }),
      mk({ likes_count: 200 }),
      mk({ likes_count: 300 }),
      mk({ likes_count: 50_000 }), // viral outlier
    ]
    const r = aggregate(posts)
    expect(r.n).toBe(4)
    expect(r.medLikes).toBe(250)
    // mean=12650, sd≈24.5k → 50k is a >1σ hit but not >2σ viral
    expect(r.hits.length).toBeGreaterThanOrEqual(1)
    expect(r.viral).toHaveLength(0)
  })

  it('handles an empty set without NaN', () => {
    const r = aggregate([])
    expect(r.n).toBe(0)
    expect(r.meanLikes).toBe(0)
    expect(r.top).toBeNull()
  })
})

describe('byCategory', () => {
  const posts = [
    mk({ id: 'a', likes_count: 200, categories: [{ id: 1, name: 'A', color: '#fff' }] }),
    mk({ id: 'b', likes_count: 100, categories: [{ id: 2, name: 'B', color: null }] }),
    mk({ id: 'c', likes_count: 0 }),
    mk({
      id: 'd', likes_count: 100, type: 'Short',
      categories: [{ id: 1, name: 'A', color: '#fff' }],
    }),
  ]
  const rep = byCategory(posts)

  it('counts multi-category posts in each category and the rest as uncategorized', () => {
    expect(rep.rows).toHaveLength(2)
    expect(rep.uncategorized).toBe(1)
  })

  it('computes lift vs the global mean and sorts by avg likes', () => {
    // global mean = (200+100+0+100)/4 = 100; A avg 150 → +50%
    expect(rep.globalAvgLikes).toBe(100)
    expect(rep.rows[0].name).toBe('A')
    expect(rep.rows[0].lift).toBeCloseTo(50)
    expect(rep.rows[1].lift).toBe(0) // B exactly at the mean
  })

  it('picks the best-performing format inside the category', () => {
    // A has a Video (200) and a Short (100) → Video wins
    expect(rep.rows[0].bestFormat).toBe('Video')
  })

  it('handles posts with no categories at all', () => {
    const rep2 = byCategory([mk({ id: 'u' }), mk({ id: 'v' })])
    expect(rep2.rows).toHaveLength(0)
    expect(rep2.uncategorized).toBe(2)
  })
})

describe('groupAvg', () => {
  it('groups and sorts by avg likes desc', () => {
    const rows = groupAvg(
      [mk({ type: 'Short', likes_count: 10 }), mk({ type: 'Video', likes_count: 50 })],
      (p) => p.type,
    )
    expect(rows[0].name).toBe('Video')
    expect(rows[0].avgLikes).toBe(50)
    expect(rows[1].posts).toBe(1)
  })
})

describe('bucketing helpers', () => {
  it('durBucket thresholds are inclusive at 60s and 600s', () => {
    expect(durBucket(null)).toBe('sin video')
    expect(durBucket(60)).toBe('≤1 min (Short)')
    expect(durBucket(61)).toBe('1-10 min')
    expect(durBucket(600)).toBe('1-10 min')
    expect(durBucket(601)).toBe('>10 min')
  })

  it('histogram of empty input is empty', () => {
    expect(histogram([])).toEqual([])
  })
})

describe('text scanners', () => {
  it('emojiCount counts emoji chars only', () => {
    expect(emojiCount('hello 🔥🚀')).toBe(2)
    expect(emojiCount('plain text')).toBe(0)
    expect(emojiCount(null)).toBe(0)
  })

  it('questionCount counts both ? and ¿ marks', () => {
    expect(questionCount('qué? si?')).toBe(2)
    expect(questionCount('¿qué? ¿si?')).toBe(4) // includes inverted marks
    expect(questionCount('none')).toBe(0)
  })
})
