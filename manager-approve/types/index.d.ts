export type Card = { title: string; taskId: string }
export type Manager = { id: string; title: string; state: string; link: string; cards: Card[] }

declare module 'claude-code' {
  interface PluginState {
    'manager-approve': {
      managers: Shaped<Manager[]>
      error: Shaped<string>
    }
  }
}
