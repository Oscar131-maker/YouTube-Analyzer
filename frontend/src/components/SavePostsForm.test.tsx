import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job } from '../types'
import SavePostsForm from './SavePostsForm'

vi.mock('../api', () => ({
  api: { savePosts: vi.fn(), jobs: vi.fn().mockResolvedValue([]) },
  pollJob: vi.fn(),
}))

import { api, pollJob } from '../api'

const GOOD = 'https://www.youtube.com/watch?v=ABC123xyz00'
const BAD = 'https://example.com/not-youtube'

describe('SavePostsForm', () => {
  beforeEach(() => vi.clearAllMocks())

  it('warns about non-YouTube URLs and only sends valid ones', async () => {
    vi.mocked(api.savePosts).mockResolvedValue({ job_id: 'j1' })
    vi.mocked(pollJob).mockResolvedValue({
      id: 'j1', kind: 'scrape', status: 'done', detail: '1/1 videos saved', username: null,
    } as Job)
    const onDone = vi.fn()

    render(<SavePostsForm onDone={onDone} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: `${BAD}\n${GOOD}` } })

    expect(screen.getByText(/no son de video/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /guardar y analizar/i }))
    await waitFor(() => expect(api.savePosts).toHaveBeenCalledWith([GOOD]))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('accepts watch/shorts/youtu.be URL variants', () => {
    render(<SavePostsForm onDone={vi.fn()} />)
    const urls = [
      'https://www.youtube.com/watch?v=ABC123xyz00',
      'https://youtube.com/shorts/DEF456uvw11',
      'https://youtu.be/GHI789rst22',
    ]
    fireEvent.change(screen.getByRole('textbox'), { target: { value: urls.join('\n') } })
    expect(screen.queryByText(/no son de video/)).toBeNull()
    expect(screen.getByRole('button', { name: /guardar y analizar \(3\)/i })).toBeTruthy()
  })
})
