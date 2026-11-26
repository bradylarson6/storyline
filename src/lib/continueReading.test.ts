import { describe, expect, it, vi } from 'vitest'
import { selectResumeIssue } from './continueReading'

vi.mock('./supabase', () => ({}))

const issues = ['1', '2', 'Annual 1', '3'].map((number) => ({
  issue_id: number, number, issue_title: null, cover_url: null,
}))

describe('selectResumeIssue', () => {
  it('resumes the most recently opened unfinished issue', () => {
    const result = selectResumeIssue(issues, [
      { issue_id: '2', status: 'reading', updated_at: '2026-11-24T00:00:00Z' },
      { issue_id: '3', status: 'reading', updated_at: '2026-11-26T00:00:00Z' },
    ])
    expect(result.issue?.issue_id).toBe('3')
    expect(result.inProgress).toBe(true)
  })

  it('chooses the first unread issue in catalog order, including annuals', () => {
    const result = selectResumeIssue(issues, ['1', '2'].map((issue_id) => ({
      issue_id, status: 'completed', updated_at: '2026-11-26T00:00:00Z',
    })))
    expect(result.issue?.issue_id).toBe('Annual 1')
    expect(result.done).toBe(2)
    expect(result.inProgress).toBe(false)
  })

  it('does not recommend a completed run or count another series', () => {
    const result = selectResumeIssue(issues, [...issues.map((issue) => issue.issue_id), 'other-run'].map((issue_id) => ({
      issue_id, status: 'completed', updated_at: '2026-11-26T00:00:00Z',
    })))
    expect(result.issue).toBeUndefined()
    expect(result.done).toBe(4)
  })
})
