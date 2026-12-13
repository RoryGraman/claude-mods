export type Brief = {
  why?: string
  steps?: string[]
  limits?: string
  kind?: string
  folder?: string
  base?: string
  model?: string
  startOk?: string
  doneWhen?: string
}
export type Card = { title: string; taskId: string; brief?: Brief }
export type Manager = { id: string; title: string; state: string; link: string; cards: Card[] }

declare module 'claude-code' {
  interface PluginState {
    'manager-approve': {
      managers: Shaped<Manager[]>
      error: Shaped<string>
      open: Shaped<string[]>
    }
  }
}
