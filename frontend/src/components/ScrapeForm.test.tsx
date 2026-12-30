import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job } from '../types'
import ScrapeForm from './ScrapeForm'

vi.mock('../api', () => ({
  api: { scrape: vi.fn(), jobs: vi.fn().mockResolvedValue([]) },
  pollJob: vi.fn(),
}))

import { api, pollJob } from '../api'

const doneJob: Job = {
  id: 'j1', kind: 'scrape', status: 'done',
  detail: '8 videos saved, media for 8 videos', username: 'natgeo',
}

describe('ScrapeForm', () => {
  beforeEach(() => vi.clearAllMocks())

  it('submits a URL, polls the job and reports completion', async () => {
    vi.mocked(api.scrape).mockResolvedValue({ job_id: 'j1', username: 'natgeo' })
    vi.mocked(pollJob).mockResolvedValue(doneJob)
    const onDone = vi.fn()

    render(<ScrapeForm onDone={onDone} />)
    fireEvent.change(
      screen.getByPlaceholderText(/youtube\.com\/\@canal/i),
      { target: { value: 'natgeo' } },
    )
    fireEvent.click(screen.getByRole('button', { name: /analizar/i }))

    await waitFor(() => expect(api.scrape).toHaveBeenCalledOnce())
    expect(vi.mocked(api.scrape).mock.calls[0][0].url).toBe('natgeo')
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('natgeo'))
    expect((await screen.findByText(/Listo/)).textContent).toContain('8 videos saved')
  })

  it('surfaces job errors instead of reporting success', async () => {
    vi.mocked(api.scrape).mockResolvedValue({ job_id: 'j2', username: 'x' })
    vi.mocked(pollJob).mockResolvedValue({ ...doneJob, status: 'error', detail: 'Apify rate limit' })

    render(<ScrapeForm onDone={vi.fn()} />)
    fireEvent.change(
      screen.getByPlaceholderText(/youtube\.com\/\@canal/i),
      { target: { value: 'x' } },
    )
    fireEvent.click(screen.getByRole('button', { name: /analizar/i }))

    expect((await screen.findByText(/Error/)).textContent).toContain('Apify rate limit')
  })

  it('does nothing on empty input', () => {
    render(<ScrapeForm onDone={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /analizar/i }))
    expect(api.scrape).not.toHaveBeenCalled()
  })
})
