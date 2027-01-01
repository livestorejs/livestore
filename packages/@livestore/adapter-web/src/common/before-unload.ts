import type { Devtools } from '@livestore/common'

export const registerBeforeUnload: Devtools.RegisterBeforeUnload = (onBeforeUnload) => {
  // Not available in workers
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }

  return () => {}
}
