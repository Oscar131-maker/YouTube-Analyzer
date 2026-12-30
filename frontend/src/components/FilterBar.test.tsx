import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import FilterBar, { EMPTY_FILTERS } from './FilterBar'

vi.mock('../api', () => ({
  api: {
    categories: vi.fn().mockResolvedValue([
      { id: 1, name: 'Ganadores', color: '#ff0033', post_count: 4 },
      { id: 2, name: 'Testeo', color: '#22c55e', post_count: 1 },
    ]),
  },
}))

const renderBar = (onChange = vi.fn()) =>
  render(
    <FilterBar
      filters={EMPTY_FILTERS}
      onChange={onChange}
      matchCount={3}
      posts={[]}
      compare={false}
      onCompare={vi.fn()}
    />,
  )

describe('FilterBar', () => {
  it('fetches and lists categories inside the filter panel', async () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: /filtros/i }))
    expect(await screen.findByText('Ganadores')).toBeTruthy()
    expect(screen.getByText('Testeo')).toBeTruthy()
  })

  it('toggling a category chip calls onChange with its id in catIds', async () => {
    const onChange = vi.fn()
    renderBar(onChange)
    fireEvent.click(screen.getByRole('button', { name: /filtros/i }))
    const chip = await screen.findByText('Ganadores')
    fireEvent.click(chip)
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ catIds: [1] }),
    )
  })

  it('shows an active chip when a category is selected', async () => {
    render(
      <FilterBar
        filters={{ ...EMPTY_FILTERS, catIds: [1] }}
        onChange={vi.fn()}
        matchCount={1}
        posts={[]}
        compare={false}
        onCompare={vi.fn()}
      />,
    )
    // chip renders the category name resolved via the fetched list
    expect(await screen.findByText('Ganadores')).toBeTruthy()
    expect(screen.getByRole('button', { name: /filtros \(1\)/i })).toBeTruthy()
  })

  it('toggling compare calls onCompare', () => {
    const onCompare = vi.fn()
    render(
      <FilterBar
        filters={EMPTY_FILTERS}
        onChange={vi.fn()}
        matchCount={3}
        posts={[]}
        compare={false}
        onCompare={onCompare}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /vs promedio/i }))
    expect(onCompare).toHaveBeenCalledWith(true)
  })
})
