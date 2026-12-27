import * as React from 'react'

/**
 * Creates a reference-counted resource object that is "stable" across React lifecycles.
 *
 * The hook is primarily intended for creating stateful objects or entities where:
 * 1) reference identity is crucial (e.g. stateful objects, references, ...)
 *    and needed to persist across multiple component instances
 * 2) the `create`/`dispose` functions might be effectful and can be called exactly once per key
 *
 * **Goals:**
 * - Guarantee stable reference identity for stateful entities that are created via the `create` function.
 * - Strong guarantees about the `create`/`dispose` calls (i.e. exactly one `create`/`dispose` call per key)
 * - Ensure that such state is retained across component re-mounts, even in development environments like
 *   React Strict Mode or during Fast Refresh.
 * - Automatically handle resource disposal by decrementing a reference count and disposing of the resource
 *   when no components are using it.
 *
 * **Behavior:**
 * - On the first render with a specific key, the `create` function is invoked to create the stateful entity,
 *   and the resource is stored in a cache with a reference count set to 1.
 * - If another component renders with the same key, the cached entity is reused and its reference count is incremented.
 * - When a component renders with a new key, the previous key's reference count is decremented and, if it reaches zero,
 *   the `dispose` function is called for that resource.
 * - Upon component unmount, the reference count is decremented, leading to disposal (via the `dispose` function)
 *   if the reference count drops to zero. An unmount is either detected via React's `useEffect` callback or
 *   in the useMemo hook when the key changes.
 *
 * Why this is needed in LiveStore:
 * Let's first take a look at the "trivial implementation":
 *
 * ```ts
 * const useSimpleResource = <T>(create: () => T, dispose: (resource: T) => void) => {
 *     const val = React.useMemo(() => create(), [create])
 *
 *     React.useEffect(() => {
 *       return () => {
 *         dispose(val)
 *       }
 *     }, [dispose, val])

 *     return val
 * }
 * ```
 *
 * LiveStore uses this hook to create LiveQuery instances which are stateful and must not be leaked.
 * The simple implementation above would leak the LiveQuery instance if the component is unmounted or props change.
 *
 * **Usage:**
 * ```tsx
 * // Create a stateful object instance for a unique key and share it between components.
 * const statefulObject = useRcResource(
 *   'stable-object-key',
 *   () => createObjectInstance(),
 *   (object) => object.dispose()
 * );
 * ```
 *
 * **Caveats:**
 * - The `create` function is intentionally omitted from the dependency array in `useMemo` to prevent
 *   unintended re-creations of the stateful entity. Avoid closing over changing values within `create`
 *   or include them in the `key`.
 * - Ensure that the `dispose` function is stable or properly memoized as its reference is used in a `useEffect`.
 * - Although the caching mechanism prevents duplicate instance creation for the same key, the strategy
 *   can interact in unexpected ways with React’s development patterns. Please report any issues if encountered.
 *
 * @template T The type of the stateful entity managed by the hook.
 * @param key A unique identifier for the stateful entity. A change in this key triggers a disposal of the previous resource.
 * @param create Function to create the stateful entity when it does not exist in the cache.
 * @param dispose Function to dispose of the stateful entity when it’s no longer needed. Needs to be stable.
 * @param _options Optional. Additional options such as a debug print callback for logging purposes.
 * @returns The stateful entity corresponding to the provided key.
 */
export const useRcResource = <T>(
  scope: object,
  key: string,
  create: () => T,
  dispose: (resource: NoInfer<T>) => void,
  _options?: { debugPrint?: (resource: NoInfer<T>) => ReadonlyArray<any> },
): T => {
  const keyRef = React.useRef<string | undefined>(undefined)
  const scopeRef = React.useRef<object | undefined>(undefined)
  const didReleaseInMemo = React.useRef(false)
  // How many references this component holds on its current (scope, key). Strict Mode's double `useMemo` call takes two
  // on mount, and the effect re-run that gives one back only happens where React replays effects.
  const heldCount = React.useRef(0)
  const createRef = React.useRef(create)
  const disposeRef = React.useRef(dispose)

  createRef.current = create
  disposeRef.current = dispose

  // oxlint-disable-next-line react/exhaustive-deps -- dependencies are deliberately limited to `scope` and `key` to avoid unintended re-creations
  const resource = React.useMemo(() => {
    const bucket = getBucket(scope)

    // Strict Mode's repeat call after a key change: the first call already released the previous key and counted this
    // one. A render that moves on to yet another key has to release and count like any other.
    if (didReleaseInMemo.current === true && keyRef.current === key && scopeRef.current === scope) {
      const cachedItem = bucket.get(key)
      if (cachedItem !== undefined && cachedItem._tag === 'active') {
        return cachedItem.resource
      }
    }

    // Check if the (scope, key) pair has changed (or is undefined)
    if (keyRef.current !== undefined && (keyRef.current !== key || scopeRef.current !== scope)) {
      const previousKey = keyRef.current
      // scopeRef.current is set together with keyRef.current below, so it's defined here.
      const previousBucket = getBucket(scopeRef.current!)
      const cachedItemForPreviousKey = previousBucket.get(previousKey)
      if (cachedItemForPreviousKey !== undefined && cachedItemForPreviousKey._tag === 'active') {
        cachedItemForPreviousKey.rc -= heldCount.current
        // The effect cleanup for the previous (scope, key) must not release it again: another component may still hold
        // the resource, and one decrement too many would dispose it.
        didReleaseInMemo.current = true

        if (cachedItemForPreviousKey.rc === 0) {
          // Clean up the stateful resource if no longer referenced
          disposeRef.current(cachedItemForPreviousKey.resource)
          previousBucket.set(previousKey, { _tag: 'destroyed' })
        }
      }
    }

    // Recorded here so that the repeat call above recognises them
    if (keyRef.current !== key || scopeRef.current !== scope) heldCount.current = 0
    keyRef.current = key
    scopeRef.current = scope
    heldCount.current++

    const cachedItem = bucket.get(key)
    if (cachedItem !== undefined && cachedItem._tag === 'active') {
      // In React Strict Mode, the `useMemo` hook is called multiple times,
      // so we only increment the reference from the first call for this component.
      cachedItem.rc++
      return cachedItem.resource
    }

    // Create a new stateful resource if not cached
    const resource = createRef.current()
    bucket.set(key, { _tag: 'active', rc: 1, resource })
    return resource
  }, [scope, key])

  // oxlint-disable-next-line react/exhaustive-deps -- `disposeRef` keeps the latest dispose function without re-running cleanup
  React.useEffect(() => {
    return () => {
      if (didReleaseInMemo.current === true) {
        didReleaseInMemo.current = false
        return
      }

      const bucket = getBucket(scope)
      const cachedItem = bucket.get(key)
      if (cachedItem === undefined || cachedItem._tag === 'destroyed') return

      cachedItem.rc--
      heldCount.current--

      if (cachedItem.rc === 0) {
        disposeRef.current(cachedItem.resource)
        bucket.delete(key)
      }
    }
  }, [scope, key])

  keyRef.current = key
  scopeRef.current = scope

  return resource
}

// NOTE Given `useMemo` will be called multiple times (e.g. when using React Strict mode or Fast Refresh),
// we are using this cache to avoid starting multiple queries/spans for the same component.
// This is somewhat against some recommended React best practices, but it should be fine in our case below.
// Please definitely open an issue if you see or run into any problems with this approach!
type Entry =
  | {
      _tag: 'active'
      rc: number
      resource: any
    }
  | {
      _tag: 'destroyed'
    }

type Bucket = Map<string, Entry>

// Per-scope buckets. Keying by the scope object (e.g. a Store instance) ensures that
// when the scope is replaced (store dispose/recreate), the new scope gets a fresh bucket
// and stale entries from the disposed scope become GC-eligible. See issue #1186.
let scopedBuckets = new WeakMap<object, Bucket>()

const getBucket = (scope: object): Bucket => {
  let bucket = scopedBuckets.get(scope)
  if (bucket === undefined) {
    bucket = new Map()
    scopedBuckets.set(scope, bucket)
  }
  return bucket
}

export const __resetUseRcResourceCache = () => {
  scopedBuckets = new WeakMap()
}
