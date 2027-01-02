# Changelog

> NOTE: LiveStore is still in beta and releases can include breaking changes.
> See
> [state of the project](https://docs.livestore.dev/misc/state-of-the-project/)
> for more info. LiveStore is following a semver-like release strategy where
> breaking changes are released in minor versions before the 1.0 release.

## Unreleased

See the [development documentation](https://docs.livestore.dev) for current features.
Install the development build with `npm install @livestore/livestore@dev`.

### Bug Fixes

- **Sync:** A pending client-only event, such as a client document update, no longer
  makes the leader roll back and re-apply an event the backend already accepted when
  another client pushed in between. Before, this duplicated the event or stopped syncing
  ([#1734](https://github.com/livestorejs/livestore/issues/1734)).
- **DevTools:** Chrome extension release ZIPs now use the release version in
  their directory name and extension manifest instead of retaining the pinned
  artifact's version. Stable releases use the `LiveStore Devtools` name.
  Prereleases use `LiveStore Devtools (Dev Build)` and retain their full version in `version_name`
  ([#1744](https://github.com/livestorejs/livestore/pull/1744)).

### Changed

- **Examples and documentation:** Use published DevTools 0.5.1, including license-free
  startup and version-skew fixes ([#1739](https://github.com/livestorejs/livestore/issues/1739)).
- **Tutorial:** Starter project commands now use the latest published CLI instead of
  the crashing development release
  ([livestore-contrib#112](https://github.com/livestorejs/livestore-contrib/issues/112)).

### Internal Changes

For maintainers and contributors:

- **Minimal Setup:** Format, lint and generated-file checks run without devenv and
  are gated by the Docker oracle; the Compose image ships Git so the docs check
  works there. README links to contributing, CONTRIBUTING links resolve on GitHub,
  and the last stale effect-utils references are gone
  ([#1778](https://github.com/livestorejs/livestore/pull/1778)).
- **Full Setup:** The devenv shell provides `openssl`, so `test:unit` no longer
  depends on a system install; the setup guide clones over HTTPS and its stale
  references are fixed ([#1779](https://github.com/livestorejs/livestore/pull/1779)).
- **Cleanup:** Removed the `WORKFLOW_REPORT_V1` deploy records that nothing
  collected (job summaries already list the same links), pointed two tutorial
  links at the current docs instead of `dev.docs`, and renamed the compose
  service to `dev` to match livestore-contrib ([#1784](https://github.com/livestorejs/livestore/pull/1784)).
- **CI without Nix:** Every CI job installs Node, Bun and pnpm directly and runs
  root `package.json` scripts (`pnpm run lint`, `pnpm run test:unit`, …), the
  same commands contributors run; task logic moved from devenv into
  `scripts/tasks/`. `pnpm run lint` is the complete lint gate in both setups,
  and `mono` runs from any shell. Only the wa-sqlite build still uses Nix
  ([#1785](https://github.com/livestorejs/livestore/pull/1785)).
- **One development setup:** devenv is gone. Node 24, Bun (`.bun-version`) and
  the exact pnpm plus `./scripts/bootstrap.sh` (formerly `bootstrap-minimal.sh`)
  set up a checkout and enable a pre-commit hook running `pnpm run check`;
  `pnpm run setup:browsers` installs Chromium for browser tests, and Nix is only
  needed to rebuild wa-sqlite. Decision 0004 supersedes the two-lane setup.

## 0.5.1

See the [documentation](https://docs.livestore.dev) for current features.
Install this release with `npm install @livestore/livestore@0.5.1`.

### Changed

- **Web adapter:** Concurrent writes that invalidate an OPFS snapshot during tab reload
  fall back to a leader-provided snapshot instead of failing store boot.
- **React:** `useStore` calls `React.use` on every render, passing a loaded
  store as an already-fulfilled thenable. This keeps suspended renders
  replayable: sequential stores stay distinct, a later `use` in the same
  component keeps its own value, and replay no longer causes hook-order
  errors. Retries revalidate expired registry entries instead of returning
  disposed stores, and mounted renders never suspend, so action transitions commit.
- **DevTools:** Direct-channel startup now waits for slow peers without failing a session after short ping retries. A non-answering peer waits until caller interruption or scope closure. Internal handshake messages no longer reach application listeners ([#262](https://github.com/livestorejs/livestore/issues/262)).
- **DevTools:** Direct-channel handshakes keep processing mesh control requests while waiting for port readiness, so reloading a peer can replace an abandoned handshake instead of leaving the panel stuck connecting. Reconnecting instances align directly with the peer's channel version instead of rebuilding every skipped generation.
- **DevTools:** Gracefully closed session channels release their responder registration before stopping consumers, allowing a reloaded panel to connect again without restarting the app, including when its request arrives during teardown.
- **DevTools:** Established direct channels rediscover same-name peer replacements when routes change.
- **Documentation:** Published corpus source links use the configured documentation
  origin even when Netlify supplies a different build URL
  ([#1723](https://github.com/livestorejs/livestore/issues/1723)).
- **Effect dependencies:** Updated the aligned Effect 4 dependency cohort from
  `4.0.3` to `4.1.4`, including its AI, OpenTelemetry, platform, SQLite, and
  Vitest packages. Applications using Effect should align their dependencies
  to `4.1.4` or a compatible later 4.x release. With Effect 4.1, successful
  spans exported through `@effect/opentelemetry` keep the `UNSET` status
  instead of `OK`. JSON column detection and storage fingerprints were adapted
  to the new Effect schema representation, so existing state databases are not
  rebuilt.
- **DevTools:** DevTools no longer requires a sponsor license ([#1511](https://github.com/livestorejs/livestore/issues/1511)).
- **DevTools:** Fixed web sessions getting stuck at "Connecting to session" by keeping worker connections alive until the session disconnects ([#1709](https://github.com/livestorejs/livestore/pull/1709)).
- **DevTools:** Updated the artifact to boot its UI-state store independently of the app's LiveStore package version while retaining protocol compatibility. This also includes the persisted reload snapshot repair ([#1739](https://github.com/livestorejs/livestore/issues/1739), [#1740](https://github.com/livestorejs/livestore/pull/1740), [producer fix](https://github.com/overengineeringstudio/overeng/pull/243)).
- **Web in-memory adapter:** Kept the optional DevTools shared-worker connection alive for the store's lifetime instead of disconnecting immediately after RPC client creation ([#1710](https://github.com/livestorejs/livestore/issues/1710)).
- **State storage:** Rebases roll back state through a materialization journal table instead of SQLite changesets carried in event metadata. Because the state system tables changed, existing state databases are rebuilt from the eventlog once after upgrading ([#1658](https://github.com/livestorejs/livestore/pull/1658)).
- **Query cache:** Cached query results are discarded when a journal or savepoint rollback changes the session database, so reads after a rebase no longer return rolled-back rows ([#1658](https://github.com/livestorejs/livestore/pull/1658)).
- **Store lifecycle:** Closing the scope a store was created in (for example when a store registry disposes an unused store) now sends events committed in the session to the leader before closing, like `store.shutdown()`. Previously such events could be dropped if the leader had not acknowledged them yet. Disposal can now wait up to one second ([#1437](https://github.com/livestorejs/livestore/issues/1437), [#1659](https://github.com/livestorejs/livestore/pull/1659)).
- **Development checks:** Side-effecting materializers are detected when the leader confirms a session's own event, including in web-worker adapters, where the previous leader-side check never ran ([#1660](https://github.com/livestorejs/livestore/pull/1660)).
- **Session sync:** Keep local edits and persisted state heads consistent during concurrent reconciliation by yielding between complete SQLite/model steps. Failed-processor admission no longer materializes events. Large pull batches can publish complete intermediate prefixes. A leader applies backend pages that are already waiting as one batch, so reconnecting with pending events rebases them once instead of once per page ([#1465](https://github.com/livestorejs/livestore/issues/1465), [#1663](https://github.com/livestorejs/livestore/pull/1663)).
- **Session rebases:** A session rebase step spends less time on bookkeeping per replayed event: the state head is written once per batch, journal records run in the caller's savepoint, and rollback reads journal records in batches. With a React list subscribed, the longest frame while rebasing 1,000 pending events falls from about 167 ms to 67 ms. Traces show one span per commit batch or pull step instead of per event ([#1685](https://github.com/livestorejs/livestore/pull/1685)).

### Internal Changes

For maintainers and contributors:

- **DevTools tests:** Keep the normal-version browser suite and run two additional
  real-session web scenarios with deliberate app/worker package-version skew
  ([#1740](https://github.com/livestorejs/livestore/pull/1740)).
- **Browser integration tests:** Automated fixture servers disable inherited browser
  OTLP exports so a local collector's CORS policy cannot fail DevTools tests.
  Interactive dev-server tracing remains available ([#1709](https://github.com/livestorejs/livestore/pull/1709)).
- **DevTools tests:** Persisted multi-tab fixtures use the adapter's shared client identity,
  while in-memory fixtures assert independent databases and reload behavior. The TodoMVC
  fixture keeps one store registry per document so aborted route renders cannot
  boot duplicate stores with the same DevTools mesh node IDs.
- **npm publishing:** Wait for npm to finish processing the full release group
  before checking publication success. Publishing retries keep the original
  build files, and preparation refuses to replace an existing release artifact
  ([#1728](https://github.com/livestorejs/livestore/pull/1728)).

- **Review delegation:** Package source outside credentialed runtime trees,
  changelogs, and implementation context allow independent agent review without
  a required Johannes code-owner approval. Vision, requirements, decisions,
  releases, install inputs, and credentialed workflow execution retain his gate,
  including previously ownerless launchers and transitive tooling. The docs
  changelog renders raw Markdown rather than compiling delegated frontmatter
  as an executable Astro module
  ([#1711](https://github.com/livestorejs/livestore/pull/1711),
  [#1701](https://github.com/livestorejs/livestore/issues/1701)).
- **Test tooling:** Extension-backed Playwright launches preserve caller-supplied
  Chromium arguments alongside extension flags. The DevTools undock locator
  selects the native button by role instead of matching its presentation host.
  The suite remains quarantined while session-discovery failures are investigated
  ([#1520](https://github.com/livestorejs/livestore/pull/1520),
  [#1489](https://github.com/livestorejs/livestore/issues/1489)).
- **Repository rules:** Declare GitHub's extra approval requirement for unattributed
  changes explicitly so the post-sync ruleset check matches the live policy
  ([failed reconcile](https://github.com/livestorejs/livestore/actions/runs/41331402268)).
- **CI tooling:** Pin effect-utils to `d883d18e` and use its trusted Namespace
  runner policy so Nix installation can create sandbox namespaces without
  granting privileged containers to fork pull requests ([#1691](https://github.com/livestorejs/livestore/pull/1691)).
- **Release tooling:** Treat npm's previously-staged version conflicts as
  pending publication, verify public visibility for core and DevTools packages,
  and fail with bounded, logged recovery instructions when approval or registry
  intervention is needed
  ([npm/cli#9889](https://github.com/npm/cli/issues/9889)).
- **SQLite services:** Leader and client-session code reach SQLite through the `StateSqliteDb`, `EventlogSqliteDb`, `StateHead` and `MaterializationJournal` Effect services ([#1658](https://github.com/livestorejs/livestore/pull/1658)). Thanks [@IGassmann](https://github.com/IGassmann).
- **Events:** `LiveStoreEvent.Client.EncodedWithMeta` is removed and events are plain values. Sync metadata travels beside events, and leader materializer hashes travel in `PullItem.materializerHashes`. Custom adapters that wrapped pushed events must pass them through unchanged ([#1660](https://github.com/livestorejs/livestore/pull/1660)).
- **Leader persistence:** A `LeaderPersistence` service makes each leader transition durable as a whole (rollback, materialization, journal, state and backend heads, eventlog inserts) and returns a receipt that the processor publishes ([#1661](https://github.com/livestorejs/livestore/pull/1661)).
- **Sync processors:** The leader and client-session sync processors are serialized single-owner state machines, as described in [RFC 0004](./contributor-docs/rfcs/0004-serialized-sync-processors.md) ([#1663](https://github.com/livestorejs/livestore/pull/1663)).
- **Integration testing:** Scope temporary Chromium profiles to each Playwright
  test and remove them after the browser closes, including launch and test
  failures. Teardown asserts profile removal; trace evidence remains in
  `test-results` ([#1722](https://github.com/livestorejs/livestore/pull/1722)).

## 0.5.0

### Changed

- **SQLite schema tables:** Fixed Date fields in `State.SQLite.table({ schema })`
  so their codecs round-trip through SQLite in structs and `Schema.Class` rows
  while preserving Date checks and transformations, including nullable encoded
  Dates. Thanks @acusti for the original fix
  ([#1596](https://github.com/livestorejs/livestore/issues/1596),
  [#1597](https://github.com/livestorejs/livestore/pull/1597),
  [#1672](https://github.com/livestorejs/livestore/pull/1672)).
- **Effect dependencies:** Updated the aligned Effect 4 dependency cohort from
  `4.0.0` to `4.0.3`, including its AI, OpenTelemetry, platform, SQLite, and
  Vitest packages. Applications using Effect should align their dependencies
  to `4.0.3` or a compatible later 4.x release
  ([#1669](https://github.com/livestorejs/livestore/pull/1669)).
- **Contributor meetings:** Added the canonical docs schedule for the next two
  fortnightly meetings at 19:00 Berlin, automatic Google Calendar publishing,
  and a stable Riverside room link
  ([#1635](https://github.com/livestorejs/livestore/pull/1635)).
- **Store commits:** Fixed the callback form of `store.commit` and its TypeScript
  overloads, including calls with commit options. Synchronous callbacks return
  an event array that is collected before materialization, and throwing callbacks
  apply no events ([#1611](https://github.com/livestorejs/livestore/issues/1611),
  [#1616](https://github.com/livestorejs/livestore/pull/1616)).
  Thanks @bohdanbirdie for the original fix.
- **Cloudflare sync telemetry:** Added optional Effect tracer layers via `otel: layer`.
  Telemetry cleanup runs in the background, and finite WebSocket operations and
  DO-RPC pull streams now emit their sync spans
  ([#1618](https://github.com/livestorejs/livestore/issues/1618)).
- **Cloudflare adapter:** Track state database ownership and remove obsolete
  tracked state after successful boot, preserving the current state, eventlog
  and untracked files. Failed cleanup is retried on a later boot without
  blocking the completed store
  ([#1555](https://github.com/livestorejs/livestore/issues/1555)).
- **Schema rebuilds:** Batched eventlog replay to reduce repeated SQLite page
  writes, including billed row writes on Cloudflare Durable Objects. Replay order
  and recovery from incomplete rebuilds are preserved. Clients can tune the
  event-count batch per runtime with `params.stateRebuildBatchSize` (a positive
  integer, default 100); lower values trade more queries and writes for smaller batches
  ([#1555](https://github.com/livestorejs/livestore/issues/1555)).
- **State recovery:** Interrupted rematerialization is retried from clean derived
  state instead of reopening partial results. Completion is recorded after all
  migration hooks finish. Browser fast-path startup waits for recovery when its
  snapshot is incomplete. The eventlog and pending events are preserved
  ([#1605](https://github.com/livestorejs/livestore/issues/1605)).
- **Cloudflare sync:** Serialize push admission through pull publication so an
  accepted event cannot advance the backend head without notifying subscribers
  ([#1537](https://github.com/livestorejs/livestore/pull/1537)).
- **Cloudflare WebSocket sync:** Live pulls interrupted after the sync Durable
  Object hibernates now receive their terminal RPC `Exit`, matching interruption
  behavior before hibernation. Completed and protocol-defected pulls are also
  removed from persisted fan-out state
  ([#1418](https://github.com/livestorejs/livestore/issues/1418)).
- **Cloudflare sync:** Fixed live WebSocket pulls stopping permanently after a
  disconnect. Pulls now resume after reconnect without reloading the client,
  and HTTP transport failures also remain retryable. Offline pulls wait for
  reconnection rather than spinning, and resume as soon as the backend reports
  connected. Capped fallback probes cover stale connectivity signals and still
  wake immediately on later disconnect/reconnect transitions.
  Protocol failures stay terminal
  ([#1650](https://github.com/livestorejs/livestore/issues/1650),
  [#1673](https://github.com/livestorejs/livestore/pull/1673)).
  For the root-cause analysis, thanks @bohdanbirdie.
- **Cloudflare DO-RPC sync:** A temporary Durable Object RPC failure no longer
  stops replication for good. A call that Cloudflare marks `retryable` (and not
  `overloaded`) now surfaces as `IsOfflineError`, so the leader retries the pull
  after a jittered exponential backoff (1 s doubling to 30 s) on a fresh stub.
  Interrupted catch-up streams also recover when Cloudflare drops the error
  flags or the stream stalls for 60 seconds, resuming after the last applied
  event. Idle live subscriptions do not time out. Explicit overload and
  non-retryable remote failures keep their previous terminal handling
  ([#1462](https://github.com/livestorejs/livestore/issues/1462),
  [#1649](https://github.com/livestorejs/livestore/pull/1649)).
- Removed redundant devenv package entries now owned by the task guard modules.
- **Sync correctness:** Prevented later client-session events from crossing an
  older rejected pending prefix, and made leader admission retain explicit
  reservation ownership through queue drain until apply, rejection, or stale
  dropping. Parent contiguity now compares DAG position independently of local
  rebase generation while stale epochs remain checked separately, avoiding
  duplicate materialization and ghost fences during multi-writer rebases
  ([#1530](https://github.com/livestorejs/livestore/pull/1530)).
- **Expo getting-started docs:** The manual install command now installs
  `@livestore/sync-cf` instead of the import subpath `@livestore/sync-cf/client`,
  which package managers resolved as a git URL and failed to install
  ([#1657](https://github.com/livestorejs/livestore/issues/1657),
  [#1667](https://github.com/livestorejs/livestore/pull/1667)).
- **Session IDs:** Resolved symbol-backed session IDs at store, query and sync
  boundaries so queries receive stable session ID values. Thanks @IGassmann
  ([#1297](https://github.com/livestorejs/livestore/pull/1297)).
- **Cloudflare DO-RPC sync:** Restored sync after the Effect 4 migration and
  isolated binary parsers per request so concurrent stream and unary responses
  cannot corrupt each other's frames. Thanks @IGassmann and @bohdanbirdie
  ([#1389](https://github.com/livestorejs/livestore/pull/1389),
  [#1266](https://github.com/livestorejs/livestore/pull/1266)).
- **Cloudflare DO-RPC recovery:** Persisted backend subscriptions and restored
  client stores after Durable Object reconstruction so live updates resume after
  deployment, eviction or hibernation. Reverse-RPC callbacks now receive
  `syncUpdateRpc(payload, storeId)` so clients can reopen the correct store.
  Thanks @bohdanbirdie
  ([#1415](https://github.com/livestorejs/livestore/issues/1415),
  [#1462](https://github.com/livestorejs/livestore/issues/1462),
  [#1545](https://github.com/livestorejs/livestore/pull/1545)).
- **Cloudflare DO-RPC shutdown:** Graceful `store.shutdown()` now unsubscribes
  the client's live pull without removing a replacement store's subscription.
  Hibernating clients retain their subscriptions. Thanks @bohdanbirdie
  ([#1418](https://github.com/livestorejs/livestore/issues/1418)).
- **Cloudflare HTTP sync:** Forwarded client `payload` to `onPush`, matching
  WebSocket and DO-RPC transports. Payload validation may now reject HTTP pushes
  that previously arrived with `undefined`. Thanks @bohdanbirdie
  ([#1417](https://github.com/livestorejs/livestore/issues/1417)).
- **Browser rebases:** Preserved rollback metadata for accepted local events so
  conflicting backend events can be rolled back and rebased correctly.
  Thanks @victornyberg and @slashv
  ([#1472](https://github.com/livestorejs/livestore/pull/1472)).
- **Store shutdown:** Orderly shutdown now drains admitted client events to the
  leader before closing the store. Commits remain synchronous during rebases,
  and a timeout closes the store scope if the leader is unresponsive. Hard crashes
  can still lose unacknowledged client commits
  ([#1451](https://github.com/livestorejs/livestore/pull/1451)).
- **Persisted web sessions:** Persisted the state snapshot head separately from
  rollback data so restored browser sessions use the correct head. The added
  system table triggers a one-time state rebuild from the eventlog on upgrade
  ([#1522](https://github.com/livestorejs/livestore/pull/1522)).
- **OpenTelemetry compatibility:** Removed dependencies on SDK-private span
  timing fields so SQLite and live-query instrumentation works with custom
  tracers. No-op spans now use the standard invalid span context, fixing Metro
  bundling in Expo
  ([#1449](https://github.com/livestorejs/livestore/pull/1449),
  [#1452](https://github.com/livestorejs/livestore/pull/1452)).
- **Source types:** Improved compatibility with newer TypeScript DOM and
  Cloudflare Worker global types
  ([#1346](https://github.com/livestorejs/livestore/pull/1346)).
- **Node utilities:** Restored the public recursive-watch layer exports with
  Effect 4-compatible implementations
  ([#1591](https://github.com/livestorejs/livestore/pull/1591)).

### Breaking Changes

- **Effect 4 / LiveStore 0.5:** Upgrade application dependencies and schema APIs
  from Effect 3 to stable Effect 4. Follow the
  [0.4 to 0.5 upgrade guide](https://docs.livestore.dev/misc/upgrading-04-to-05/)
  for peer packages, schema substitutions, removed utilities, commit callbacks
  and Cloudflare DO-RPC changes
  ([#1310](https://github.com/livestorejs/livestore/issues/1310),
  [#1647](https://github.com/livestorejs/livestore/pull/1647),
  [#1670](https://github.com/livestorejs/livestore/pull/1670)).
- **Cloudflare adapter:** `createStoreDo`, `createStoreDoPromise` and
  `makeDoRpcSync` take `getSyncBackendStub: () => stub` instead of
  `syncBackendStub`. LiveStore calls it for every sync call, because Cloudflare
  leaves a stub broken after many exceptions. Replace
  `syncBackendStub: env.SYNC_BACKEND_DO.getByName(storeId)` with
  `getSyncBackendStub: () => env.SYNC_BACKEND_DO.getByName(storeId)`
  ([#1462](https://github.com/livestorejs/livestore/issues/1462),
  [#1649](https://github.com/livestorejs/livestore/pull/1649)).
- **Store commit callbacks:** Callbacks now synchronously return an event array.
  Replace `store.commit((commit) => { commit(event) })` with
  `store.commit(() => [event])` or `store.commit(event)`
  ([#1611](https://github.com/livestorejs/livestore/issues/1611),
  [#1616](https://github.com/livestorejs/livestore/pull/1616)).
- **Rebuild completion tracking:** The first open after upgrading from a version
  without the completion marker rebuilds derived state once. No application
  configuration changes are needed. Cloudflare deployments should budget for
  replay duration and row writes. Migration hooks must tolerate retries after
  interrupted rebuilds ([#1605](https://github.com/livestorejs/livestore/issues/1605)).
- **State schema fingerprints:** Replaced Effect-internal AST hashing with a
  LiveStore-owned canonical descriptor and a synchronous full-width SHA-256
  fingerprint. No application schema or configuration changes are required.
  The first open after upgrading intentionally creates a new state database and
  rematerializes it once from the event log, so Cloudflare deployments should
  plan for the corresponding row-write usage
  ([#1555](https://github.com/livestorejs/livestore/issues/1555)).

- **Effect dependency compatibility:** The peer range is `^4.0.0`, excluding
  beta/RC releases. Effect-only upgrades preserve state schema fingerprints,
  but changed event schema hashes can produce warnings on rematerialization
  ([#63](https://github.com/livestorejs/livestore/issues/63)). Refined
  `Schema.DateFromMillis` and `Schema.Uint8Array` retain INTEGER and BLOB storage
  ([#1557](https://github.com/livestorejs/livestore/issues/1557),
  [#1606](https://github.com/livestorejs/livestore/pull/1606),
  [#1647](https://github.com/livestorejs/livestore/pull/1647)).
  Thanks [@JamieMason](https://github.com/JamieMason) for the migration work.
- **SQLite migration configuration:** Removed the unsupported manual migration
  strategy and `strategy: 'auto'`. Remove the `strategy` field from migration
  configuration. State databases are rebuilt automatically from the eventlog
  when their schema changes, while hooks and logging remain supported.
  Thanks @IGassmann
  ([#1525](https://github.com/livestorejs/livestore/pull/1525)).
- **Cloudflare DO-RPC routing:** Pass the client's Durable Object `ctx` to
  `handleSyncUpdateRpc(ctx, payload)` and supply `durableObjectState` to
  `makeDoRpcSync`. Live-pull routing is now scoped to the instance instead of
  leaking across co-located or reconstructed objects. Thanks @bohdanbirdie
  ([#1415](https://github.com/livestorejs/livestore/issues/1415),
  [#1545](https://github.com/livestorejs/livestore/pull/1545)).
- **Worker entry points:** Import the generic worker mesh bridge from
  `@livestore/webmesh/worker` and the browser DevTools channel protocol from
  `@livestore/adapter-web/devtools-web-channel`
  ([#1293](https://github.com/livestorejs/livestore/pull/1293)).
- **Effect utility facade:** `TestSchema` is no longer exported from
  `@livestore/utils/effect`, keeping Node-only test assertions out of browser
  bundles. Import it from `effect/testing` instead
  ([#1433](https://github.com/livestorejs/livestore/pull/1433)).
- **Effect utility migrations:** Replace `Schema.DateFromEpochMillis` with
  `Schema.DateFromMillis` (the encoded value remains epoch milliseconds).
  Replace the removed `Scheduler.messageChannel()` helper with Effect's default
  `MixedScheduler` or an application-specific scheduler. Thanks @IGassmann
  ([#1385](https://github.com/livestorejs/livestore/pull/1385),
  [#1370](https://github.com/livestorejs/livestore/pull/1370)).
- **Effect helper errors:** Renamed `Effect.tryAll` to
  `Effect.trySyncOrPromiseOrEffect`. Promise rejections now fail with
  `Cause.UnknownError`, and returned Effects preserve their failure and service
  channels. Thanks @IGassmann
  ([#1527](https://github.com/livestorejs/livestore/pull/1527)).
- **Effect facade exports:** Replace the removed `Encoding` export with
  `Base64Url` and move imports of the removed `BucketQueue` and `ServiceContext`
  helpers to the corresponding Effect 4 APIs. The upgrade guide lists the
  consolidated Effect modules and obsolete peer packages to remove
  ([#1310](https://github.com/livestorejs/livestore/issues/1310),
  [#1647](https://github.com/livestorejs/livestore/pull/1647),
  [#1670](https://github.com/livestorejs/livestore/pull/1670)).

### Internal Changes

For maintainers and contributors:

- **Unit-test tooling:** Local `mono test unit` and `devenv tasks run test:unit`
  now fail when any package's Vitest process exits nonzero, matching CI.
  Package output streams directly to the terminal instead of being buffered
  ([#683](https://github.com/livestorejs/livestore/issues/683),
  [#1671](https://github.com/livestorejs/livestore/pull/1671)).

- **CI composition:** Aligned the megarepo setup with the automatic CI worktree
  policy and consolidated devenv resolver from
  [effect-utils#1207](https://github.com/overengineeringstudio/effect-utils/pull/1207).

- **Release tooling:** Pull-request CI now packs exact-head snapshot candidates
  for forks without secrets. Maintainers can allow npm publication for a fork's
  current and later PR heads with the revocable `ci:publish-snapshot` label
  ([#1559](https://github.com/livestorejs/livestore/issues/1559)). The trusted
  publisher leaves npm registry configuration unset so `actions/setup-node`
  does not inject its token-auth placeholder into the OIDC-only job.
- **Effect rc.111 API burndown:** Ported the internal Effect surface that moved
  between beta.99 and rc.111 — `Schema.TaggedErrorClass` →
  `Schema.TaggedError`, `Schema.UnknownFromJsonString` →
  `Schema.fromJsonString(Schema.Unknown)`, `Schema.toArbitraryLazy` →
  `Schema.toArbitrary`, `Schedule.andThen` → `Schedule.concat`, and the
  `SchemaIssue` constructors that dropped their `actual` argument. SQLite column
  inference now keys off the open `representation` annotation instead of the
  removed `typeConstructor`/`meta` annotations, and JSON-string columns are
  detected through the `application/json` content annotation now that
  `SchemaTransformation.fromJsonString` is a factory rather than a singleton.
  Schema issues no longer carry a `toString()`
  ([Effect-TS/effect#7093](https://github.com/Effect-TS/effect/pull/7093)), so
  the Durable Object RPC server renders decode failures through
  `SchemaIssue.makeFormatterDefault()` like the rest of the codebase.
  The `@effect/vitest` record-arbitrary workaround was dropped because
  [Effect-TS/effect#7148](https://github.com/Effect-TS/effect/pull/7148) fixed it
  upstream ([#1557](https://github.com/livestorejs/livestore/issues/1557)).
- **Effect rc.113 API burndown:** Replaced the removed MessagePack RPC layer
  with `SchemaBinary`, migrated sockets to the pull reader and scoped writer
  APIs, and updated CLI constructors and schema transformations to their rc.113
  names. The FastCheck-based `Vitest.asProp` helper was removed; use
  `Vitest.live.prop` with `arbitrary` options
  ([#1606](https://github.com/livestorejs/livestore/pull/1606)).
- **Tooling:** Shell entry no longer runs the full TypeScript build after
  dependency and generated-source setup. The shared Effect-utils
  `otel:profile:setup` task captures the strict setup graph through native
  devenv tracing and `otelite`; `otel:verify:setup` gates the connected trace
  shape without a repository-local orchestration module
  ([#1402](https://github.com/livestorejs/livestore/issues/1402)).
- **Tooling:** Unit-test failures now block merges. The `test-unit` job ran
  `packages/@livestore/webmesh` and `tests/package-common` through
  `Effect.ignore` on CI, so their failures produced a passing required check.
  Removing that also restores the intent-layer invariant suite as a real gate on
  `context/` changes ([#1404](https://github.com/livestorejs/livestore/issues/1404)).
- **Tooling:** The DevTools Playwright suite is currently broken (0/15) and
  carries a declared, expiring quarantine entry instead of an unrecorded
  `|| echo` wrapper. Its check does **not** gate merges yet — the quarantine
  records the failure with a reason, an issue, and an expiry date rather than
  hiding it ([#1489](https://github.com/livestorejs/livestore/issues/1489)).
- **Tooling:** Cloudflare sync-provider failures now block merges. All six `cf-*`
  matrix cells previously exited 0 on failure, which is why the Durable Object
  hibernation guards could not gate merges
  ([#1404](https://github.com/livestorejs/livestore/issues/1404)).
- **Materialization internals:** Added a journal service for recording,
  rolling back and pruning state database changesets
  ([#1531](https://github.com/livestorejs/livestore/pull/1531)).
- **Leader sync internals:** Local pushes now always await processing, and
  client-only event predicates use explicit `isClientOnly` naming
  ([#1303](https://github.com/livestorejs/livestore/pull/1303),
  [#1310](https://github.com/livestorejs/livestore/issues/1310)).
- **Mock sync backend:** Each connection now receives the full live event stream
  instead of competing for events on one shared queue. Thanks @victornyberg
  and @slashv
  ([#1535](https://github.com/livestorejs/livestore/pull/1535)).
- **Build tooling:** Adopted TypeScript 7 tooling compatibility updates and
  vendored SQLite's contrib extension source so Nix builds no longer download
  it from sqlite.org
  ([#1628](https://github.com/livestorejs/livestore/pull/1628),
  [#1460](https://github.com/livestorejs/livestore/pull/1460)).

## 0.4.0 - 2026-06-02

> **Installing v0.4.0:** Make sure all LiveStore packages use the same version:
>
> ```bash
> pnpm add @livestore/livestore @livestore/adapter-web @livestore/wa-sqlite @livestore/react
> # Or for Cloudflare
> pnpm add @livestore/livestore @livestore/adapter-cloudflare @livestore/sync-cf
> ```

### Highlights

- **New Cloudflare adapter:** Added the Workers/Durable Object adapter and rewrote the sync provider so LiveStore ships WebSocket, HTTP, and Durable Object RPC transports as first-party Cloudflare options (#528, #591).
- **S2 sync backend:** Map LiveStore's event log onto S2's durable stream store via `@livestore/sync-s2`, unlocking scalable basins/streams, SSE live tails, and transport-safe batching for large sync workloads (#292, #709).
- **Schema-first tables:** LiveStore now accepts Effect schema definitions as SQLite table definitions, removing duplicate column configuration in applications (#544).
- **Cloudflare sync provider storage:** Default storage is now Durable Object (DO) SQLite, with an explicit option to use D1 via a named binding. Examples and docs updated to the DO‑by‑default posture (see issue #266, #693).
- **MCP support:** LiveStore now ships a CLI with a first-class MCP server so automation flows can connect to instances, query data, and commit events using the bundled tools (#705).
- **React multi-store API:** The multi-store API is now the primary React integration, replacing `<LiveStoreProvider>` with `<StoreRegistryProvider>` and `useStore()` with store options. The new API supports multiple stores, preloading, and caching out of the box. See the [React integration docs](https://dev.docs.livestore.dev/reference/framework-integrations/react-integration/) (#841).

### Breaking Changes

- **`store.shutdown` API:** The shutdown method now returns an Effect instead of a Promise. Use `yield* store.shutdown()` inside Effects or `await store.shutdownPromise()` when a Promise is needed.

  ```typescript
  // Before
  await store.shutdown()

  // After (Effect API)
  yield * store.shutdown()

  // Or use the Promise helper
  await store.shutdownPromise()
  ```

- **`store.subscribe` callback signature:** The subscription callback is now passed as the second argument, with subscription options moved to an optional third argument object. Replace usages like `store.subscribe(query$, { onUpdate })` with `store.subscribe(query$, onUpdate, options)`.

- **`QueryBuilder.first()` behaviour:** `table.query.first()` now returns `undefined` when no rows match. To keep the old behaviour, pass `{ behaviour: "error" }`, or supply a fallback.

  ```typescript
  // Before: threw an error when no rows matched
  const user = table.query.first() // throws

  // After: returns undefined when no rows match
  const user = table.query.first() // returns undefined

  // To preserve old behaviour
  const strictUser = table.query.first({ behaviour: 'error' })

  // Or provide a fallback value
  const fallbackUser = table.query.first({
    behaviour: 'fallback',
    fallback: () => ({ id: 'default', name: 'Guest' }),
  })
  ```

- **Raw SQL event availability:** The `livestore.RawSql` event is no longer added automatically. Define it explicitly when needed (#469):

  ```typescript
  import { Events, Schema } from '@livestore/livestore'

  const rawSqlEvent = Events.clientOnly({
    name: 'livestore.RawSql',
    schema: Schema.Struct({
      sql: Schema.String,
      bindValues: Schema.optional(Schema.Record(Schema.String, Schema.Any)),
      writeTables: Schema.optional(Schema.ReadonlySet(Schema.String)),
    }),
  })
  ```

- **wa-sqlite version alignment:** `@livestore/wa-sqlite` now follows LiveStore's versioning scheme to keep adapters on matching releases.

  ```bash
  # Before: wa-sqlite had independent versioning
  pnpm add wa-sqlite@1.0.5

  # After: wa-sqlite follows LiveStore versioning
  pnpm add @livestore/wa-sqlite@dev
  ```

  This change affects projects that directly depend on wa-sqlite. Most users rely on it indirectly through LiveStore adapters and don't need to change anything.

- **Cloudflare sync provider storage selection:** Removed implicit D1 auto‑selection and env‑based fallbacks. D1 must be selected explicitly via `storage: { _tag: 'd1', binding: 'DB' }` on the sync Durable Object. The default is DO SQLite (see issue #266, #693).

  Before (implicit D1 when env.DB was present):

  ```ts
  export class SyncBackendDO extends makeDurableObject({
    // storage engine auto‑selected based on env
  }) {}
  ```

  After (explicit binding for D1):

  ```ts
  // wrangler.toml
  // [[d1_databases]]
  // binding = "DB"
  // database_name = "your-db"
  // database_id = "..."

  // code
  export class SyncBackendDO extends makeDurableObject({
    storage: { _tag: 'd1', binding: 'DB' },
  }) {}
  ```

  To use the default DO SQLite, omit the `storage` option or pass `{ _tag: 'do-sqlite' }`.

- **Restructured `LiveStoreEvent` and `EventSequenceNumber` APIs:** Types are now organized into symmetric `Global`, `Client`, and `Input` namespaces that clarify the distinction between sync backend format, client format, and events without sequence numbers (#855):

  | Old Name                                        | New Name                                        |
  | ----------------------------------------------- | ----------------------------------------------- |
  | `LiveStoreEvent.AnyEncodedGlobal`               | `LiveStoreEvent.Global.Encoded`                 |
  | `LiveStoreEvent.AnyEncoded`                     | `LiveStoreEvent.Client.Encoded`                 |
  | `LiveStoreEvent.AnyDecoded`                     | `LiveStoreEvent.Client.Decoded`                 |
  | `LiveStoreEvent.PartialAnyEncoded`              | `LiveStoreEvent.Input.Encoded`                  |
  | `LiveStoreEvent.PartialAnyDecoded`              | `LiveStoreEvent.Input.Decoded`                  |
  | `LiveStoreEvent.EncodedWithMeta`                | `LiveStoreEvent.Client.EncodedWithMeta`         |
  | `EventSequenceNumber.GlobalEventSequenceNumber` | `EventSequenceNumber.Global`                    |
  | `EventSequenceNumber.globalEventSequenceNumber` | `EventSequenceNumber.Global.make`               |
  | `EventSequenceNumber.localEventSequenceNumber`  | `EventSequenceNumber.Client.make`               |
  | `EventSequenceNumber.clientDefault`             | `EventSequenceNumber.Client.DEFAULT`            |
  | `EventSequenceNumber.rebaseGenerationDefault`   | `EventSequenceNumber.REBASE_GENERATION_DEFAULT` |
  | `LiveStoreEvent.EventDefPartialSchema`          | `LiveStoreEvent.EventDefInputSchema`            |
  | `LiveStoreEvent.makeEventDefPartialSchema`      | `LiveStoreEvent.makeEventDefInputSchema`        |

  ```typescript
  // Before
  import { LiveStoreEvent, EventSequenceNumber } from '@livestore/livestore'
  const event: LiveStoreEvent.AnyEncoded = { ... }
  const globalSeq: EventSequenceNumber.GlobalEventSequenceNumber = 1

  // After
  import { LiveStoreEvent, EventSequenceNumber } from '@livestore/livestore'
  const event: LiveStoreEvent.Client.Encoded = { ... }
  const globalSeq: EventSequenceNumber.Global = 1
  ```

- **Error class rename:** `UnexpectedError` has been renamed to `UnknownError` for better semantic clarity and consistency with Effect ecosystem naming conventions. The previous name conflicted with Effect's terminology where "unexpected errors" refer to defects, while this error type represents errors of unknown type from external libraries or infrastructure failures (See [PR #823](https://github.com/livestorejs/livestore/pull/823)).

  Update all references:
  - Class name: `UnexpectedError` → `UnknownError`
  - Error tag: `'LiveStore.UnexpectedError'` → `'UnknownError'`
  - Static methods: `mapToUnexpectedError*` → `mapToUnknownError*`
  - Related type: `MergeResultUnexpectedError` → `MergeResultUnknownError`

  ```typescript
  // Before
  import { UnexpectedError } from '@livestore/common'

  effect.pipe(UnexpectedError.mapToUnexpectedError)

  // After
  import { UnknownError } from '@livestore/common'

  effect.pipe(UnknownError.mapToUnknownError)
  ```

- **React integration API:** The multi-store API is now the primary React integration, replacing `<LiveStoreProvider>` and the old `useStore()`. The new API uses `StoreRegistry`, `<StoreRegistryProvider>`, and `useStore()` with store options. See the [React integration docs](https://dev.docs.livestore.dev/reference/framework-integrations/react-integration/) for full details (#841).

  | Before                                           | After                                                                   |
  | ------------------------------------------------ | ----------------------------------------------------------------------- |
  | `<LiveStoreProvider schema={...} adapter={...}>` | `<StoreRegistryProvider storeRegistry={...}>` + `storeOptions({ ... })` |
  | `const { store } = useStore()`                   | `const store = useStore({ ... })`                                       |
  | `useQuery(query$)`                               | `store.useQuery(query$)`                                                |

  ```tsx
  // Before
  import { LiveStoreProvider, useStore, useQuery } from '@livestore/react'

  const App = () => (
    <LiveStoreProvider schema={schema} adapter={adapter} batchUpdates={batchUpdates}>
      <MyComponent />
    </LiveStoreProvider>
  )

  const MyComponent = () => {
    const { store } = useStore()
    const todos = useQuery(visibleTodos$)
    // ...
  }

  // After
  import { StoreRegistry } from '@livestore/livestore'
  import { StoreRegistryProvider, useStore } from '@livestore/react'

  const useAppStore = () =>
    useStore({
      storeId: 'app-root',
      schema,
      adapter,
      batchUpdates,
    })

  const App = () => {
    const [storeRegistry] = useState(() => new StoreRegistry())
    return (
      <Suspense fallback={<div>Loading...</div>}>
        <StoreRegistryProvider storeRegistry={storeRegistry}>
          <MyComponent />
        </StoreRegistryProvider>
      </Suspense>
    )
  }

  const MyComponent = () => {
    const store = useAppStore()
    const todos = store.useQuery(visibleTodos$)
    // ...
  }
  ```

- **Removed top-level React hook exports:** `useQuery`, `useQueryRef`, and `useClientDocument` are no longer exported at the top level from `@livestore/react`. Use the store methods instead (#946):

  ```typescript
  // Before
  import { useQuery, useClientDocument } from '@livestore/react'
  const todos = useQuery(query$)
  const [state, setState] = useClientDocument(table)

  // After
  import { useStore } from '@livestore/react'

  const store = useStore(storeOptions) // or via a custom hook wrapping useStore() (e.g. useAppStore())
  const todos = store.useQuery(query$)
  const [state, setState] = store.useClientDocument(table)
  ```

  Type exports (`UseClientDocumentResult`, `Dispatch`, `SetStateAction`, etc.) remain available.

- **S2 proxy helper signature changes:** The `getSSEHeaders` and `getPushHeaders` functions in `@livestore/sync-s2/s2-proxy-helpers` now accept an `S2Config` object instead of a token string. This enables s2-lite support via the new `lite` flag which adds the `S2-Basin` header for self-hosted S2 deployments (#978).

  ```typescript
  // Before
  import * as S2Helpers from '@livestore/sync-s2/s2-proxy-helpers'
  const headers = S2Helpers.getSSEHeaders(token)
  const pushHeaders = S2Helpers.getPushHeaders(token)

  // After
  const config: S2Helpers.S2Config = { basin: 'my-basin', token: 'my-token' }
  const headers = S2Helpers.getSSEHeaders(config)
  const pushHeaders = S2Helpers.getPushHeaders(config)

  // For s2-lite (self-hosted), add the lite flag:
  const liteConfig: S2Helpers.S2Config = {
    basin: 'my-basin',
    token: 'unused',
    accountBase: 'http://localhost:4566/v1',
    basinBase: 'http://localhost:4566/v1',
    lite: true, // Adds S2-Basin header for s2-lite routing
  }
  ```

### Changes

#### Platform adapters

LiveStore now runs natively on Cloudflare Workers through the `@livestore/adapter-cloudflare` package. Durable Objects handle coordination and D1 provides persistence, enabling globally distributed applications with local-first behaviour. The adapter provides:

- Stateful Durable Objects for LiveStore instances
- D1 database integration for event persistence
- Hibernate-friendly architecture to minimise compute costs
- Direct integration with the Cloudflare sync provider

See the [Cloudflare adapter documentation](https://dev.docs.livestore.dev/reference/platform-adapters/cloudflare-durable-object-adapter/) for setup details and deployment guidance.

- Cloudflare adapter: Added a development-only reset persistence option to clear Durable Object state (#664).
- Node and Expo adapters: Added development-only reset persistence options to clear local state (#654).
- Web adapter: Archive development state databases with bounded retention to avoid OPFS exhaustion (#649, thanks @IGassmann).

#### Sync provider

The `@livestore/sync-cf` package has been rewritten to offer three first-party transports—WebSocket, HTTP, and Durable Object RPC—so Cloudflare deployments can choose the right balance of latency and infrastructure support:

- **WebSocket transport:** Bidirectional real-time communication with automatic reconnection
- **HTTP transport:** Request/response sync with polling for environments that can’t keep WebSocket connections open
- **Durable Object RPC:** Direct Durable Object calls that avoid network overhead entirely

Key improvements include streaming pull operations (faster initial sync), a two-phase sync (bulk transfer followed by real-time updates), improved error recovery, and comprehensive test coverage.

- **Storage engine configuration:** Default storage is DO SQLite; configure D1 explicitly with `storage: { _tag: 'd1', binding: '<binding>' }`. Removed env‑based fallback detection. Docs include a “Storage engines” section, and examples default to DO storage (see issue #266).
- **DO SQLite insert batching:** Adjusted insert chunk size to stay under parameter limits for large batches.

- WebSocket transport: Introduced message chunking limits to stay under platform constraints (#687).
- Reliability: Retry and backoff on push errors, restart push on advance, and add regression tests (#639).
- Resilience: Improve sync provider robustness and align test helpers for CI and local development (#682, #646).
- Header forwarding: Added `forwardHeaders` option to `makeDurableObject()` for cookie-based authentication. Headers are stored in WebSocket attachments to survive hibernation and accessible via `context.headers` in `onPush`/`onPull` callbacks (#929).
- **Backend reset detection:** LiveStore now detects when a sync backend has been reset and handles it based on the `onBackendIdMismatch` option in `SyncOptions`. Default behaviour (`'reset'`) clears local storage and shuts down so the app can restart with fresh data. Alternative modes include `'shutdown'` (shut down without clearing) and `'ignore'` (continue with stale data). See [Backend Reset Detection docs](https://livestore.dev/building-with-livestore/syncing#backend-reset-detection) (#980).

##### S2 sync backend

LiveStore now ships `@livestore/sync-s2`, a first-party integration with S2—the stream store that exposes basins and append-only streams over HTTP and SSE. LiveStore maps each `storeId` onto its own S2 stream while keeping LiveStore's logical sequencing inside the payload, so teams gain provider-managed durability, retention policies, and elastic fan-out without retooling their event model (#292). The provider still expects an authenticated proxy that provisions basins/streams, forwards LiveStore pushes and pulls, and translates S2 cursors back into LiveStore metadata.

- **Stream primitives:** Helper utilities (`ensureBasin()`, `ensureStream()`, `makeS2StreamName()`) manage S2 provisioning and naming so apps can wire up a single `/api/s2` entry point without manual HTTP plumbing (#292).
- **Live pull over SSE:** The client understands S2's `batch`, `ping`, and `error` SSE events, keeping live cursors in sync while avoiding dropped connections and manual tail loops (#292).
- **Transport-safe batching:** Append helpers respect S2's 1 MiB / 1000-record limits, preventing 413 responses while you stream large batches into managed storage (#709).
- **s2-lite support:** Added support for [s2-lite](https://github.com/s2-streamstore/s2-lite), the open-source self-hosted S2. Set `lite: true` in `S2Config` to enable header-based basin routing. CI tests now run against s2-lite, removing the dependency on hosted S2 credentials (#978).

See the [S2 sync provider docs](https://dev.docs.livestore.dev/reference/syncing/sync-provider/s2/) for full deployment guidance and operational notes.

#### Core Runtime & Storage

- **OpenTelemetry no-op tracing:** SQLite initialization and live queries now measure debug timing independently of tracer internals, preventing crashes when no OpenTelemetry SDK provider is registered ([#1448](https://github.com/livestorejs/livestore/issues/1448)).

- **Event log lookup optimization:** Improved event log lookup performance for large unsynced logs, speeding startup time ([#1012](https://github.com/livestorejs/livestore/pull/1012)).

- **DevTools protocol versioning:** The app and DevTools now exchange an explicit protocol version during handshake, decoupling DevTools runtime compatibility from package versions. Newer or older DevTools builds connect cleanly to any LiveStore runtime that speaks the same protocol ([#1232](https://github.com/livestorejs/livestore/pull/1232)).

- **Unknown event handling:** Schemas now ship an `unknownEventHandling` configuration so older clients can warn, ignore, fail, or forward telemetry when they see future events while keeping the eventlog intact ([#353](https://github.com/livestorejs/livestore/issues/353)).

- **Schema-first tables:** LiveStore now accepts Effect schema definitions as SQLite table inputs, keeping type information and stored schema in the same place. For example:

  ```typescript
  // Define your schema
  const Recipe = Schema.Struct({
    id: Schema.String.pipe(State.SQLite.withPrimaryKey),
    name: Schema.String,
    createdAt: Schema.String.pipe(State.SQLite.withDefault(() => 'CURRENT_TIMESTAMP')),
  })

  // Create table with automatic column inference
  const recipes = State.SQLite.table({
    name: 'recipes',
    schema: Recipe,
  })
  ```

  This keeps the schema as a single source of truth, enforces types at compile time, and removes duplicate column definitions.

- **Materializer hash checks:** Development builds compute hashes for materializer output and raise `MaterializerHashMismatchError` when handlers diverge, catching non-pure implementations before they reach production.

  ```typescript
  // This triggers warnings in development
  const materializers = State.SQLite.materializers(events, {
    todoCreated: (payload) => {
      const id = nanoid() // Non-pure: different ID each call
      const timestamp = Date.now() // Non-pure: uses external state

      return todos.insert({
        id,
        ...payload,
        createdAt: timestamp,
      })
    },

    // Pure materializer - no warnings
    userRegistered: (payload) => users.insert(payload),
  })
  ```

  Pure materializers ensure deterministic replay during sync, improve test reliability, and make debugging predictable.

- **Event deprecation support:** Mark entire events or individual fields as deprecated to guide schema evolution. When deprecated events are committed or deprecated fields have values, a warning is logged via Effect's logging system to help teams migrate away from legacy patterns (#956).

  ```typescript
  import { Events } from '@livestore/livestore'
  import { Schema } from 'effect'
  import { deprecated } from '@livestore/common/schema'

  // Field-level deprecation
  const todoUpdated = Events.synced({
    name: 'v1.TodoUpdated',
    schema: Schema.Struct({
      id: Schema.String,
      title: Schema.optional(Schema.String).pipe(deprecated("Use 'text' instead")),
      text: Schema.optional(Schema.String),
    }),
  })

  // Event-level deprecation
  const todoRenamed = Events.synced({
    name: 'v1.TodoRenamed',
    schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
    deprecated: "Use 'v1.TodoUpdated' instead",
  })
  ```

#### API & DX

- **Per-store `unusedCacheTime` in `StoreRegistry`:** Each store managed by a `StoreRegistry` can now specify its own `unusedCacheTime` via `storeOptions()`, overriding the registry-level default. Short-lived ephemeral stores can be disposed quickly while persistent stores stay cached longer ([#917](https://github.com/livestorejs/livestore/issues/917)).
- **Store:** `store.networkStatus` now surfaces sync backend connectivity so apps can read the latest status or subscribe directly; the signal is no longer re-exposed on client sessions (livestorejs/livestore#394).
- `LiveStoreSchema.Any` type alias simplifies schema composition across adapters.
- Query builder const assertions improve type inference, and `store.subscribe()` now accepts query builders (#371, thanks @rgbkrk).
- **Store.subscribe async iteration:** The async iterator overload now exposes a first-class `AsyncIterable` so `for await` loops work without manual casts, and the new exported `Queryable` type documents the accepted inputs (livestorejs/livestore#736).
- **Queryable type export:** `packages/@livestore/livestore` now re-exports `Queryable<TResult>` so shared utilities and framework adapters can describe the exact shapes accepted by `store.subscribe` and `subscribeStream` (livestorejs/livestore#736).
- Store operations after shutdown are rejected with a descriptive `UnknownError`. Shutdown now returns an Effect (see breaking changes).
- Exact optional property types are enabled, surfacing missing optional handling at compile time (#600).
- Effect `Equal` and `Hash` implementations for `LiveQueryDef` and `SignalDef` improve comparisons.
- Sync payload and store ID are exposed to `onPull`/`onPush` handlers (#451).
- Materializers receive each event's `clientId`, simplifying multi-client workflows (#574).
- React peer dependency relaxed from exact to caret range for smoother upgrades (#621).
- **Effect integration:** Added `Store.Tag(schema, storeId)` API for idiomatic Effect usage. Returns a yieldable `Context.Tag` with static accessors (`query`, `commit`, `use`) and a `layer()` factory method. The previous `makeStoreContext()` and `LiveStoreContextLayer()` APIs are now deprecated:

  ```typescript
  import { Store } from '@livestore/livestore/effect'

  // Before (deprecated)
  const MainStoreContext = makeStoreContext<typeof schema>()('main')
  const MainStore = MainStoreContext.Tag
  const MainStoreLayer = MainStoreContext.Layer({ schema, adapter, ... })

  // After
  const TodoStore = Store.Tag(schema, 'todos')
  const TodoStoreLayer = TodoStore.layer({ adapter, batchUpdates })

  // Use in Effect code - yield directly or use static accessors
  Effect.gen(function* () {
    const { store } = yield* TodoStore
    const todos = yield* TodoStore.query(tables.todos.select())
    yield* TodoStore.commit(events.todoCreated({ id: '1', text: 'Buy milk' }))
  })
  ```

#### Bug fixes

##### Schema & Migration

- Fix client document schema migration with optimistic decoding (#588)
- Fix race condition in schema migration initialization (#566)
- Fix handling of optional fields without defaults in client documents (#487)

##### Query & Caching

- Fix query builder method order to preserve where clauses (#586)
- Fix Symbol values in QueryCache key generation
- Fix SQLite query builder clause order so LIMIT precedes OFFSET, preventing syntax errors (#882)
- Fix `useQuery` returning stale results after a `Store` is disposed and recreated with the same `(storeId, clientId, sessionId)`. The `useRcResource` cache is now scoped per `Store` instance via a `WeakMap`, so a replaced store gets a fresh bucket and previously cached `LiveQuery` instances become GC-eligible ([#1186](https://github.com/livestorejs/livestore/issues/1186), [#1241](https://github.com/livestorejs/livestore/pull/1241)).

##### SQLite & Storage

- Fix SQLite connections not closed on store disposal, preventing database reset after file deletion in the Expo adapter ([#1171](https://github.com/livestorejs/livestore/issues/1171)). Thanks @OrkhanAlikhanov for the detailed repro.
- Fix in-memory SQLite database connection handling in Expo adapter
- Fix OPFS file pool capacity exhaustion from old state databases (#569)
- Upgrade wa-sqlite to SQLite 3.50.4 (#581)
- **WAL snapshot guard:** `@livestore/sqlite-wasm` now aborts WAL-mode snapshot imports with an explicit `SqliteError`, preventing silent corruption when loading backups ([#694](https://github.com/livestorejs/livestore/issues/694)).
- **Fix `changeset_apply` crash during rebase rollback:** The conflict callback was coerced to a null pointer when passed to WASM, causing `RuntimeError: function signature mismatch` during concurrent multi-tab edits. Now wired through the C adapter relay pattern matching other callback APIs. `xConflict` and `xFilter` are explicit parameters on the public API (#998). Thanks, @slashv for the detailed reproduction and @acusti for the initial investigation.

##### Concurrency & Lifecycle

- Fix `useStore` hook-order violation in React strict mode by moving the `retain` effect after the `React.use()` suspension point ([#1181](https://github.com/livestorejs/livestore/issues/1181))

- Fix background push fiber dying silently on non-`RejectedPushError` failures in `ClientSessionSyncProcessor`, leaving sessions unable to push ([#1133](https://github.com/livestorejs/livestore/issues/1133))
- Fix `toGlobal()` leaking a debug `toJSON` method onto the returned `Global.Encoded` object, causing `JSON.stringify` to produce string seqNums instead of integers in custom sync backends (#1165). Thanks @OrkhanAlikhanov for diagnosing the root cause.
- Fix correct type assertion in withLock function
- Fix finalizers execution order (#450)
- Ensure large batches no longer leave follower sessions behind by reconciling leader/follower heads correctly (#362)
- Detect sync backend identity mismatches after Cloudflare state resets and surface an actionable error instead of silent failure (#389)
- Stop advancing the backend head when materializers crash so subsequent boots no longer fail (#409)
- Prevent `store.subscribe` reentrancy crashes by restoring the reactive debug context after nested commits (#577, #656)
- Fix `subscribe` with `skipInitialRun` to properly register reactive dependencies while suppressing the initial callback (#847)
- Fix event equality check failing when args key order differs, which caused duplicate events when syncing with backends that reorder JSON keys (e.g. PostgreSQL `jsonb`) (#1160)
- Fix event equality check failing when args use `Schema.UndefinedOr` or loose `Schema.optional` and the field is omitted at commit time, which caused the sync merge to falsely take the rebase path and trigger `MaterializerHashMismatchError` for state-dependent materializers ([#1217](https://github.com/livestorejs/livestore/issues/1217))

##### TypeScript & Build

- Fix TypeScript build issues and examples restructuring
- Fix TypeScript erasableSyntaxOnly compatibility issues (#459)
- **`table.insert()` now correctly omits nullable fields:** Schema-derived table definitions previously required all fields in `insert()` calls. Nullable columns (e.g. `S.NullOr`) are now correctly omittable, matching SQL semantics where nullable columns implicitly default to `NULL` (#1117).

#### Docs & Examples

- **New example: CF Chat:** A Cloudflare Durable Objects chat example demonstrates WebSocket sync, reactive message handling, and bot integrations across client React components and Durable Object services.
- Cloudflare examples now default to DO SQLite storage. D1 usage is documented via an explicit binding and a one‑line `storage` option in code.
- **Cloudflare Workers deployments:** `mono examples deploy` now provisions Worker targets so DO-backed demos stay current across prod and dev environments (#690, #735).
- Add Netlify dev deployments for examples to simplify testing (#684).
- **Svelte integration docs:** Added the Svelte framework guide plus the Svelte TodoMVC example so `@livestore/svelte` is documented alongside React and Solid.
- Use Twoslash for select getting started snippets in docs (#658).
- **TanStack Start examples:** `web-linearlite`, `web-todomvc-sync-electric`, and `web-todomvc-sync-s2` now run on TanStack Start with Vite 7 compatibility fixes and Cloudflare runtime flags (#747).
- **Docs for coding agents:** Documentation now serves agent-optimised Markdown so automations get concise answers without burning unnecessary tokens (#715).
- **TypeScript-validated snippets:** Most examples are now type checked through the Twoslash pipeline enabling in-docs intellisense (#715).

#### Experimental features

- LiveStore CLI for project scaffolding (experimental preview, not production-ready). Generated projects now link to the `main` branch in the source LiveStore repository ([#1206](https://github.com/livestorejs/livestore/pull/1206)), and the CLI uses `GITHUB_TOKEN` or `GH_TOKEN` for example downloads when available so rate-limited unauthenticated fetches are no longer the default ([#1201](https://github.com/livestorejs/livestore/pull/1201)).

#### Updated (peer) dependencies

- Effect updated to 3.17.14
- React updated to 19.1.1
- Vite updated to 7.1.7
- TypeScript 5.9.2 compatibility

### Internal Changes

> Updates in this section are primarily relevant to maintainers and contributors. They cover infrastructure, tooling, and other non-user-facing work that supports the release.

#### Core Runtime

- Encapsulated Store internals behind `StoreInternalsSymbol` (moved `boot`, `syncProcessor`, `effectContext`, `tableRefs`, `otel`, `sqliteDbWrapper`, `clientSession`, `activeQueries`, `reactivityGraph`, `isShutdown`), reducing public surface and clarifying API boundaries ([#814](https://github.com/livestorejs/livestore/issues/814)).

#### Testing Infrastructure

- Comprehensive sync provider test suite with property-based testing (#386)
- Node.js sync test infrastructure with Wrangler dev server integration (#594)
- Parallel CI test execution reducing test time significantly (#523)
- Cloudflare sync provider tests run against both storage engines (D1 and DO SQLite) using separate wrangler configs.

#### Development Tooling

- **Effect v4 dependency cohort:** Updated the repository-wide Effect v4 dependency family to beta.99 and migrated graph access to the public API while preserving degree-local history traversal ([#1446](https://github.com/livestorejs/livestore/issues/1446)).
- **Expo source-linked tracing:** No-op spans now use OpenTelemetry's canonical invalid span context, so Metro can bundle workspace source without a platform-specific ID generator ([#1450](https://github.com/livestorejs/livestore/issues/1450)).
- **Strict peer dep composition:** Added `@effect/vitest` to `utilsEffectPeerDeps` and `@livestore/peer-deps`, and deduplicated the peer-deps package to derive its dependency list from the canonical `utilsEffectPeerDeps` source ([#1107](https://github.com/livestorejs/livestore/issues/1107)).
- **Hosted example link validation:** Maintainers now have a shared deployment metadata source and `mono examples validate-links` check so docs and example deployments can catch stale first-party demo URLs before publishing ([#1244](https://github.com/livestorejs/livestore/issues/1244)).
- **Chrome DevTools extension assets restored:** Restored `qrcode-generator` 2.0.4 in `@livestore/utils` and included the Chrome DevTools extension assets in the release artifact flow so the published DevTools package contains the Chrome extension build alongside the Vite plugin ([#1215](https://github.com/livestorejs/livestore/pull/1215)).
- Migration from ESLint to Biome for improved performance (#447)
- Automated dependency management with Renovate
- Pre-commit hooks via Husky (#522)
- Comprehensive dependency update script (#516)
- Add GitHub issue templates to improve issue quality (#602)
- Reworked the documentation tooling so maintainers continuously publish token-efficient, TypeScript-backed snippets that stay reliable for coding agents (#715)
- **Snapshot release confirmation prompt:** The `mono release snapshot` command now prompts for confirmation before publishing. Pass `--yes` to skip the prompt in scripts and CI. The prompt is also auto-skipped when `CI` is set (#1049).
- **Prod docs deploy phase split:** The stable-release docs deploy is now split into six independently-timed phases (snippets, diagrams, astro, upload, verify, purge), each wrapped in an OS-level `timeout(1)` + heartbeat. This caps orphan Chromium children from the tldraw renderer at the OS boundary so a single hang no longer blocks the post-publish release flow. A new `deploy-prod.yml` workflow lets operators re-dispatch a single failing target (`gh workflow run deploy-prod.yml -f target=docs`) without re-running the entire publish chain ([#1279](https://github.com/livestorejs/livestore/issues/1279)).

#### wa-sqlite Integration

The wa-sqlite WebAssembly SQLite implementation has been integrated directly into the LiveStore monorepo as a git subtree under `packages/@livestore/wa-sqlite`. This change provides several benefits:

- Direct control over SQLite builds and customizations for LiveStore's needs
- Simplified dependency management and version alignment
- Ability to apply LiveStore-specific patches and optimizations
- Reduced external dependency risks and improved build reproducibility

Key changes:

- Integrated wa-sqlite as git subtree, replacing external npm dependency (#582)
- Ported build scripts and test infrastructure to LiveStore monorepo (#572)
- Updated to SQLite 3.50.4 with LiveStore-optimized configuration (#581)
- Fixed test setup issues and improved reliability (#583)

This integration lays the foundation for future SQLite optimizations specific to LiveStore's event-sourcing and sync requirements.

### Todo

For remaining v0.4.0 work and known issues, see the [v0.4.0 milestone on GitHub](https://github.com/livestorejs/livestore/milestone/8).

Open issues:

- Other tabs lag behind noticeably when committing large batches of events (#304)
- Vite DevTools consistently loses app connection (#331)
- Sync state memory leak: Unbounded pending events accumulation when no sync backend is used (#360)
- Type Annotations on schemas not portable (#383)
- store.shutdown() doesn't wait for pending writes to complete, causing data loss (#416)
- Consider mechanism to reject events on sync (#404)
- [Devtools] Clicking on session doesn't work (#474)
- Fix: Rolling back empty materializers currently fails

## 0.3.0

### New features

- New sync implementation (based on git-like push/pull semantics)
  - See
    [Syncing docs page](https://livestore.dev/docs/reference/syncing/syncing/)
    for more details
  - `sync-cf` backend: More reliable websocket connection handling
  - Configurable sync semantics when app starts (either skip initial sync or
    block with timeout)

- New: Node adapter `@livestore/adapter-node` (experimental)
  - Note: Currently uses the `@livestore/sqlite-wasm` build but the plan is to
    move to a native SQLite build in the future to improve performance and
    reduce bundle size.
  - Still lacks a few devtools-related flows (e.g. graceful import/reset)

- New: `@livestore/sync-electric` backend (experimental)
  - See [docs page](https://livestore.dev/docs/reference/syncing/electricsql/)
    for more details

- New: `@livestore/adapter-expo` now supports syncing (requires Expo 53 or
  later):

  ```ts
  const adapter = makePersistedAdapter({
    sync: { backend: makeWsSync({ url: `https://...` }) },
  })
  ```

- New: Solid integration `@livestore/solid` (experimental)
  - Still very early stage and probably lacks some features. Feedback wanted!
  - Thank you to [@kulshekhar](https://github.com/kulshekhar) for the initial
    implementation! (See
    [PR #225](https://github.com/livestorejs/livestore/pull/225))
  - There are is still a lot of work to be done - contributions welcome!

### Breaking changes

- Breaking: Renamed adapter packages:
  - `@livestore/web` now is `@livestore/adapter-web`
  - `@livestore/expo` now is `@livestore/adapter-expo`
- Breaking: Removed `@livestore/db-schema` package and moved to
  `@livestore/common/schema`
- Breaking: Renamed `store.mutate` to `store.commit`
  - Reason: Make it more clear that committing mutations is also syncing them
    across other clients

- Breaking: Adjusted schema API
  - The new API aims to separate the schema into state and events
  - Mutations are now split up into event definitions and materializer functions

  Before:

  ```ts
  // mutations.ts
  import { defineMutation, Schema } from '@livestore/livestore'

  // Mutations are now split up into event definitions and materializer functions
  export const todoCreated = defineMutation(
    'todoCreated',
    Schema.Struct({
      id: DbSchema.text(),
      text: DbSchema.text(),
    }),
    sql`INSERT INTO todos (id, text) VALUES (${id}, ${text})`,
  )

  // schema.ts
  import { DbSchema, makeSchema } from '@livestore/livestore'
  import * as mutations from './mutations.js'

  const todos = DbSchema.table('todos', {
    id: DbSchema.text({ primaryKey: true }),
    text: DbSchema.text(),
  })

  const uiState = DbSchema.table(
    'uiState',
    {
      id: DbSchema.text({ primaryKey: true }),
      newTodoText: DbSchema.text(),
      filter: DbSchema.text({}),
    },
    {
      derivedMutations: { clientOnly: true },
    },
  )

  const tables = { todos, uiState }
  const schema = makeSchema({ tables, mutations })
  ```

  After:

  ```ts
  // events.ts
  import { Events, Schema } from '@livestore/livestore'

  export const todoCreated = Events.synced({
    name: 'todoCreated',
    schema: Schema.Struct({ id: Schema.String, text: Schema.String }),
  })

  // schema.ts
  import { makeSchema, Schema, State } from '@livestore/livestore'
  import * as events from './events.js'

  const todos = State.SQLite.table({
    name: 'todos',
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      text: State.SQLite.text(),
    },
  })

  // tables with `deriveMutations` are now called `clientDocuments`
  const uiState = State.SQLite.clientDocument({
    name: 'uiState',
    schema: Schema.Struct({
      newTodoText: Schema.String,
      filter: Schema.String,
    }),
  })

  const tables = { todos, uiState }

  // Materalizers let you materialize events into the state
  const materializers = State.SQLite.materializers(events, {
    'v1.TodoCreated': ({ id, text }) => todos.insert({ id, text }),
  })

  // Currently SQLite is the only supported state implementation but there might be more in the future (e.g. pure in-memory JS, DuckDB, ...)
  const state = State.SQLite.makeState({ tables, materializers })

  // Schema is now more clearly separated into state and events
  const schema = makeSchema({ state, events })
  ```

- Breaking `@livestore/react`: Removed `useScopedQuery` in favour of `useQuery`.
  Migration example:

  ```ts
  // before
  const query$ = useScopedQuery(() => queryDb(tables.issues.query.where({ id: issueId }).first()), ['issue', issueId])

  // after
  const query$ = useQuery(
    queryDb(tables.issues.query.where({ id: issueId }).first(), {
      deps: `issue-${issueId}`,
    }),
  )
  ```

- Breaking `@livestore/adapter-web`: Renamed `makeAdapter` to
  `makePersistedAdapter`
- Breaking `@livestore/adapter-expo`: Renamed `makeAdapter` to
  `makePersistedAdapter`
- Breaking: Renamed `localOnly` to `clientOnly` in table/mutation definitions.
- Breaking: Renamed `makeBackend` to `backend` in sync options.
- Breaking `@livestore/react`: `useClientDocument` now only works with for
  tables with client-only derived mutations.
- Breaking: Instead of calling `query$.run()` / `query$.runAndDestroy()`, please
  use `store.query(query$)` instead.
- Breaking: Removed `store.__execute` from `Store`.
- Breaking: Removed `globalReactivityGraph` and explicit passing of
  `reactivityGraph` to queries.
- Breaking: Removed `persisted` option from `store.commit`. This will be
  superceded by
  [eventlog compaction](https://github.com/livestorejs/livestore/issues/136) in
  the future.
- Breaking: The new syncing implementation required some changes to the storage
  format. The `liveStoreStorageFormatVersion` has been bumped to `3` which will
  create new database files.
- Breaking: Moved `queryGraphQL` to `@livestore/graphql` and thus removing
  `graphql` from peer dependencies of `@livestore/livestore`.
- Moved dev helper methods from e.g. `store.__devDownloadDb()` to
  `store._dev.downloadDb()`
- Breaking `@livestore/sync-cf`: Renamed `makeWsSync` to `makeWsSync`

### Notable improvements & fixes

- Added support for write queries in the query builder

  ```ts
  table.query.insert({ id: '123', name: 'Alice' })
  table.query.insert({ id: '123', name: 'Alice' }).onConflict('id', 'ignore')
  table.query.insert({ id: '123', name: 'Alice' }).returning('id')
  table.query.update({ name: 'Bob' }).where({ id: '123' })
  table.query.delete().where({ id: '123' })
  ```

- Introduced `@livestore/peer-deps` package to simplify dependency management
  for Livestore packages if you don't want to manually install all the peer
  dependencies yourself.
- Improved [documentation](https://livestore.dev/) (still a lot of work to do
  here)
- Shows a browser dialog when trying to close a tab/window with unsaved changes
- The SQLite leader database now uses the WAL mode to improve performance and
  reliability. (Thanks [@IGassmann](https://github.com/IGassmann) for the
  contribution #259.)
- Improve Otel tracing integration
- Fix: The query builder now correctly handles `IN` and `NOT IN` where
  operations
- Fix: LiveStore crashes when using reserved keywords as a column name (`from`)
  #245

### Devtools

- Changed devtools path from `/_devtools.html` to `/_livestore`
- General connection stability improvements
- Improved sync view:
  - See sync heads in real-time
  - Connect/disconnect button
- Improved eventlog view:
  - Client-only mutations are now highlighted
  - Added `clientId` / `sessionId` columns
- Grouped slow queries and live queries under new queries tab
- Added SQLite query playground
- Fix: Data browser now more clearly highlights selected table #239

### Examples

- Reworked the Linearlite React example. (Thanks
  [@lukaswiesehan](https://github.com/lukaswiesehan) for the contribution #248.)
- Adjusted mutation names to use past-tense
- Added Otel to `todomvc` and `todomvc-sync-cf` example

### Internal changes

- Embraced git-style push/pull semantics to sync mutations across the system
- Added node syncing integration tests
- Got rid of the coordinator abstraction in favour of a clear separation between
  leader and client sessions
- Renamed from `EventId.local` to `EventSequenceNumber.client`
- Added `@livestore/sqlite-wasm` package which wraps `@livestore/wa-sqlite` and
  exposes web and Node.js compatible VFS implementations
- New devtools protocol via webmesh
  - Should improve reliability of devtools connection (particularly during app
    reloads)
- Large refactoring to share more code between adapters
- Renamed `SynchronousDatabase` to `SqliteDb`
- Upgrade to TypeScript 5.8
- Upgraded dependencies
  - Now supports React 19
  - `effect` (needs to be 3.15.2 or higher)
  - `@livestore/wa-sqlite` (needs to be 1.0.5)

### Still todo:

- Release
  - Write blog post
  - Prepare X/Bluesky thread

### After release:

- Refactor: Get rid of `sql-queries` module
- API improvement: Get rid of `queryDb` by exposing live queries directly on the
  query builder / state primitives
- Optimization: Bring back rehydrating via in-memory database (requires both app
  and mutation db to be in-memory)
- Web adapter:
  - Bug:
    `NotReadableError: The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.`
  - Refactor `shared-worker`
    - Make it optional (for Android support)
    - Make it store-agnostic (so it's reused across store instances)
    - Remove extra broadcast channel for session info in @livestore/adapter-web
- Bug fix + testing: SQLite rollback error:
  `RuntimeError: null function or function signature mismatch, "note": "Failed calling makeChangeset.apply`
  (needs repro info, probably requires property testing)
- Syncing:
  - introduce a way to know when an event is confirmed by the sync backend
  - when no sync backend is configured, the leader sync state should not keep
    `pending` events in memory
  - Testing: Improve sync testing (prop testing): introduce arbitrary latency
    for any kind of async step (~ chaos testing)
  - More graceful handling when receiving a event that doesn't exist in the
    local schema
    - This can happen if a new app version with a new schema and an old client
      with the old schema tries to sync
    - 2 solution paths:
      - Render "upgrade app" screen
      - Go offline until user upgrades the app
  - Clients should detect and gracefully handle when a sync backend resets its
    eventlog (e.g. during debugging)
    - possibly introduce a eventlog id in the global sync metadata
  - `@livestore/sync-cf`:
    - Opening the snyc HTTP endpoint in the browser should provide a helpful
      message
    - use http for initial pull while WS connection is established
    - Adjust networking protocol to embrace a "walk" flow similar to how
      ElectricSQL's protocol works. i.e. instead of doing 1 pull-req and getting
      n pull-res back, we will adjust this to be 1:1 at the expense of slightly
      higher round tripping overhead
      - We will "downgrade" the purpose of the `remaining` field to be only used
        for UX purposes but not for correctness purposes. For correctness we
        will only stop pull-walking when we get an empty array back.
    - Only use DO for write operations and pokes, use a separate way for
      pull-reqs
    - Bring back "broadcast" pull res terminology
  - `@livestore/sync-electric`:
    - fix: connectivity state + offline handling
    - implement sync payload
- Expo adapter: Fix memory leak in certain cases (needs repro info)
- Refactor/improve event sequence number implementation
  - Current pain points/suboptimalities:
    - `syncstate.ts`: branching for global/client-only events
    - Get rid of `leaderMergeCounterTable` in favour of client-only merge
      generation
      - Idea: Embed merge generation in the client-only event sequence number
      - Adjust leader + client session sync processor accordingly
    - Improve table schema for `eventlog` table (if possible)
- Examples:
  - setup: for todomvc, have a shared source of truth for the livestore
    definitions and have some scripts which copy them to the various example
    apps
  - add some docs/comments to the mutations / schema definitions + link to
    mutation best practices (+ mention of AI linting)
- Docs
  - Notes on deployment (when to deploy what)
  - Document event model/eventlog design
    - Unit of sharing/collaboration/auth
    - What if I want got my initial container design wrong and I want to change
      it?
      - Comparables: document databases, kafka streams,
- Devtools
  - Redesign with left sidebar
  - Databrowser:
    - custom handling for client-documents (i.e. render value subfields as
      columns) + allow value editing
  - Fix: When resetting the database but keeping the eventlog
    - on next app start, the app doesn't re-hydrate properly (somehow seems to
      "double hydrate")
  - support app reloading in Expo (requires an equivalent of `beforeunload` to
    be triggered in `makeClientSession`)
  - sync session appears for wrong storeid (needs repro info)
  - sync view:
    - different colors for when a node pulled/pushed
    - show status indicators in each node: uptodate/syncing/error
      - syncing should include the number of events still pending to push/pull
      - maybe we can also figure out how to get the sync backend status?
  - mutations explorer:
    - show client events as tree
    - always show root event s0

## 0.2.0

### Core

- Added query builder API

  ```ts
  const table = DbSchema.table('myTable', {
    id: DbSchema.text({ primaryKey: true }),
    name: DbSchema.text(),
  })

  table.query.select('name')
  table.query.where('name', '==', 'Alice')
  table.query.where({ name: 'Alice' })
  table.query.orderBy('name', 'desc').offset(10).limit(10)
  table.query.count().where('name', 'like', '%Ali%')
  table.get('123', { insertValues: { name: 'Bob' } })
  ```

- Breaking: Renamed `querySQL` to `queryDb` and adjusted the signature to allow
  both the new query builder API and raw SQL queries:

  ```ts
  // before
  const query$ = querySQL(sql`select * from myTable where name = 'Alice'`, {
    schema: Schema.Array(table.schema),
  })

  // after (raw SQL)
  const query$ = queryDb({
    query: sql`select * from myTable where name = 'Alice'`,
    schema: Schema.Array(table.schema),
  })

  // or with the query builder API
  const query$ = queryDb(table.query.select('name').where({ name: 'Alice' }))
  ```

- Breaking: Replaced `rowQuery()` with `table.get()` (as part of the new query
  builder API)

### React integration

- Fix: `useClientDocument` now type-safe for non-nullable/non-default columns.
  Renamed `options.defaultValues` to `options.insertValues`

### Misc

- Removed Drizzle example in favour of new query builder API
- Removed `livestore/examples` repository in favour of `/examples/standalone`
  (additionally `/examples/src` for maintainers)

## 0.1.0

### Core

- Breaking: Updated storage format version to 2 (will create new database files)

- Breaking: Changed `schema.key` to `storeId`
  [#175](https://github.com/livestorejs/livestore/issues/175)

  ```ts
  // before
  const schema = makeSchema({ tables, mutations, key: 'my-app-id' })
  // ...
  <LiveStoreProvider schema={schema} storeId="my-app-id">

  // after
  const schema = makeSchema({ tables, mutations })
  // ...
  <LiveStoreProvider schema={schema} storeId="my-app-id">
  ```

- Breaking: Removed `useLocalId` / `getLocalId` in favour of `store.sessionId` /
  `SessionIdSymbol`
- Upgraded dependencies
  - If you're using `effect` in your project, make sure to install version
    `3.10.x`
    - Note the new version of `effect` now includes `Schema` directly, so
      `@effect/schema` is no longer needed as a separate dependency. (See
      [Effect blog post](https://effect.website/blog/releases/effect/310/#effectschema-moved-to-effectschema).)

- Breaking: Moved `effect-db-schema` to `@livestore/db-schema` (mostly an
  internal change unless you're using the package directly)

- Breaking: Adjusted `boot` signature when creating a store to now pass in a
  `Store` instead of a helper database object

  ```tsx
  <LiveStoreProvider
    schema={schema}
    boot={(store) => store.mutate(mutations.todoCreated({ id: nanoid(), text: 'Make coffee' }))}
    adapter={adapter}
    batchUpdates={batchUpdates}
  >
    // ...
  </LiveStoreProvider>
  ```

- Prepared the foundations for the upcoming
  [rebase sync protocol](https://github.com/livestorejs/livestore/issues/195)
  - Implementation detail: New event id strategy (uses a global event id integer
    sequence number and each event also keeps a reference to its parent event
    id)

### React integration

- Breaking: The React integration has been moved into a new separate package:
  `@livestore/react` (before: `@livestore/livestore/react`)

- Breaking: Renamed `useTemporaryQuery` to `useScopedQuery`

### Web adapter

- Devtools address is now automatically logged during development making
  connecting easier. ![](https://i.imgur.com/nmkS9yR.png)

- Breaking: Changed syncing adapter interface:

  ```ts
  const adapter = makePersistedAdapter({
    storage: { type: 'opfs' },
    worker: LiveStoreWorker,
    sharedWorker: LiveStoreSharedWorker,
    syncBackend: {
      type: 'cf',
      url: import.meta.env.VITE_LIVESTORE_SYNC_URL,
      roomId: `todomvc_${appId}`,
    },
  })
  ```

### Expo adapter

- Updated to Expo SDK 52 (`52.0.0-preview.23`)

- Fix: Crash in release builds
  [#206](https://github.com/livestorejs/livestore/issues/206)

- Fix: Disable devtools in release builds
  [#205](https://github.com/livestorejs/livestore/issues/205)

### Devtools

- Feature: New SQLite query playground ![](https://i.imgur.com/99zq6vk.png)

- Fix: Databrowser no longer crashes when removing tables
  [#189](https://github.com/livestorejs/livestore/issues/189)

- Breaking (in combination with web adapter): Removed `_devtools.html` in favour
  of `@livestore/devtools-vite`.
  [#192](https://github.com/livestorejs/livestore/issues/192)
  - Replace `@livestore/devtools-react` with `@livestore/devtools-vite` in your
    `package.json`
  - Delete `_devtools.html` if it exists
  - Add the following to your `vite.config.ts`:

    ```ts
    import { livestoreDevtoolsPlugin } from '@livestore/devtools-vite'

    export default defineConfig({
      // ...
      plugins: [
        // ...
        livestoreDevtoolsPlugin({ schemaPath: './src/db/schema/index.ts' }),
        // ...
      ],
    })
    ```

### Misc

- Improved CI setup [#179](https://github.com/livestorejs/livestore/issues/179)
  [#166](https://github.com/livestorejs/livestore/issues/166)
