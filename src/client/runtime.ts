/** Resolve the supported store package from the host's injected module table. */
interface StoreModule {
  defineStore?: unknown
}

function resolveStore(): StoreModule | null {
  try {
    return require('@deepseek-ai/dsh-client-store') as StoreModule
  } catch {
    console.warn('dsh-any-background: no client store module resolved on this host; the settings panel will be disabled')
    return null
  }
}

/** Missing capabilities disable settings without interrupting wallpaper paint. */
// The host store is dynamically resolved; the local UI types describe its use.
export const defineStore: any = resolveStore()?.defineStore ?? null
