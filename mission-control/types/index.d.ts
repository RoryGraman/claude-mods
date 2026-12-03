export type SessionState = 'working' | 'needs_input' | 'failed' | 'unread' | 'idle' | 'unknown'

export type Row = {
  id: string
  title: string
  state: SessionState
  group: string | null
  nestedUnder: string | null
  startedBy: string | null
  prNumber: number | null
  prState: string | null
  lastActivityAt: number
  live: boolean
  link: string | null
}

export type Manager = { row: Row; children: Row[] }
export type Section = { name: string; managers: Manager[] }
export type Board = { orchestrator: Row | null; sections: Section[]; rows: number }

export type Layout = {
  main: string | null
  splits: string[]
  windows: string[]
  onScreen: boolean
}

export type Me = { id: string; title: string; isOrchestrator: boolean }

declare module 'claude-code' {
  interface PluginState {
    'mission-control': {
      board: Shaped<Board | null>
      layout: Layout | null
      me: Me | null
      now: number
      fetchedAt: number
      note: string
    }
  }
}
