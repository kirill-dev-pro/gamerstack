/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** The game server; vite.config.ts always sets it. */
  readonly VITE_GAME_SERVER: string
}
