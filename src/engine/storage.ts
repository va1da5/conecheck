import type { Report } from './verdict.ts'

// Keeps the app's first name, so reports saved before the rename still open.
const KEY = 'speaker-tester.reports'
const LIMIT = 50

export function loadReports(): Report[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((r): r is Report => r?.version === 1) : []
  } catch {
    return []
  }
}

/** Returns false when the browser refuses to store, for example in private mode. */
export function storeReports(list: Report[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, LIMIT)))
    return true
  } catch {
    return false
  }
}
