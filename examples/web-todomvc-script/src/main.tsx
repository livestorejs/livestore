import { makeInMemoryAdapter } from '@livestore/adapter-web'
import LiveStoreSharedWorker from '@livestore/adapter-web/shared-worker?sharedworker'
import { createStorePromise, liveStoreVersion, nanoid } from '@livestore/livestore'
import { makeWsSync } from '@livestore/sync-cf/client'

import { events, SyncPayload, schema, tables } from './livestore/schema.ts'

// Or use makePersistedAdapter for OPFS storage
const adapter = makeInMemoryAdapter({
  devtools: { sharedWorker: LiveStoreSharedWorker },
  sync: {
    backend: makeWsSync({ url: `${globalThis.location.origin}/sync` }),
    initialSyncOptions: { _tag: 'Blocking', timeout: 5000 },
  },
})

const syncPayload = { authToken: 'insecure-token-change-me' }

const getStoreId = () => {
  if (typeof window === 'undefined') {
    return 'unused'
  }

  const searchParams = new URLSearchParams(window.location.search)
  const existing = searchParams.get('storeId')
  if (existing !== null) {
    return existing
  }

  const newStoreId = crypto.randomUUID()
  searchParams.set('storeId', newStoreId)
  window.location.search = searchParams.toString()
  return newStoreId
}

const storeId = getStoreId()

const store = await createStorePromise({
  adapter,
  schema,
  storeId,
  syncPayloadSchema: SyncPayload,
  syncPayload,
})

// Add version badge
console.log(`LiveStore v${liveStoreVersion}`)
const versionBadge = document.createElement('div')
versionBadge.textContent = `v${liveStoreVersion}`
versionBadge.style.cssText = `
  position: fixed;
  bottom: 16px;
  right: 16px;
  background: rgba(0, 0, 0, 0.8);
  border-radius: 4px;
  padding: 4px 8px;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  color: white;
  z-index: 1000;
  user-select: none;
`
document.body.appendChild(versionBadge)

/**
 * Seed only a fresh store: a reload or a second client pulls the earlier todos via sync.
 * Ids are generated (not fixed) because `todos.id` is the primary key, so two clients
 * that seed concurrently must not commit conflicting rows.
 */
if (store.query(tables.todos.count()) === 0) {
  const firstTodoId = nanoid()
  store.commit(events.todoCreated({ id: firstTodoId, text: 'Buy milk' }))
  store.commit(events.todoCreated({ id: nanoid(), text: 'Buy bread' }))
  store.commit(events.todoCompleted({ id: firstTodoId }))
}

const todos = store.query(tables.todos)
console.table(todos)

store.subscribe(tables.todos, (todos) => {
  document.body.innerHTML = `
  <h1>Todos</h1>
  <ul>
    ${todos.map((todo) => `<li>${todo.text} ${todo.completed ? '✅' : '❌'}</li>`).join('')}
  </ul>
`
})

let i = 0
setInterval(() => {
  store.commit(events.todoCreated({ id: nanoid(), text: `Do something ${++i}` }))
}, 1000)
