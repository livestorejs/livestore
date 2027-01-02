// Generated file - DO NOT EDIT
// Source: pr-snapshot-artifact.test.mjs.genie.ts
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import {
  assessRegistryCohort,
  createManifest,
  hasCurrentHeadApproval,
  isAuthorizedReviewState,
  isAuthorizedSnapshotState,
  selectEligibleProducerRun,
  snapshotTag,
  snapshotVersion,
  successfulProducerAttempt,
  validateManifest,
} from './pr-snapshot-artifact.mjs'

// Pinned actions render their release comment before the step's name.
const findStep = (text, name, from = 0) => {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    `^([ \\t]*)- (?:#[^\\r\\n]*\\r?\\n\\1  )?name: ${escapedName}[ \\t]*\\r?$`,
    'gm',
  )
  for (const match of text.matchAll(pattern)) {
    const marker = match.index + match[1].length
    if (marker >= from) return marker
  }
  return -1
}

test('step lookup matches exact names and returns list markers at or after the offset', () => {
  const workflow = `steps:
      - name: Checkout (trusted).*
      - name: Checkout (trusted).* extra
      - name: Checkout (trusted).*
`
  const first = workflow.indexOf('- name:')
  const last = workflow.lastIndexOf('- name:')
  assert.equal(findStep(workflow, 'Checkout (trusted).*'), first)
  assert.equal(findStep(workflow, 'Checkout (trusted).*', first), first)
  assert.equal(findStep(workflow, 'Checkout (trusted).*', first + 1), last)
  assert.equal(findStep(workflow, 'Checkout (trusted).*', last + 1), -1)
  assert.equal(findStep(workflow, 'Checkout'), -1)
})

test('checkout trust assertion handles pinned-action comments without accepting github.sha', () => {
  for (const comment of ['', '# v4.4.0\n        ']) {
    const workflow = `steps:
      - ${comment}name: Checkout trusted validator only
        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262
        with:
          ref: \${{ github.workflow_sha }}
      - # v4.4.0
        name: Use pinned Node validator runtime
        with:
          ref: \${{ github.workflow_sha }}
`
    const checkoutStart = findStep(workflow, 'Checkout trusted validator only')
    const checkoutEnd = findStep(workflow, 'Use pinned Node validator runtime', checkoutStart)
    assert.equal(checkoutStart, workflow.indexOf('- '))
    assert.equal(checkoutEnd, workflow.indexOf('- # v4.4.0', checkoutStart + 1))
    const checkout = workflow.slice(checkoutStart, checkoutEnd)
    assert.match(checkout, /ref: \$\{\{ github\.workflow_sha \}\}/)
    assert.doesNotMatch(checkout, /github\.sha|head-sha/)

    const untrustedWorkflow = workflow.replace('ref: ${{ github.workflow_sha }}', 'ref: ${{ github.sha }}')
    const untrustedStart = findStep(untrustedWorkflow, 'Checkout trusted validator only')
    const untrustedEnd = findStep(untrustedWorkflow, 'Use pinned Node validator runtime', untrustedStart)
    assert.throws(
      () =>
        assert.match(
          untrustedWorkflow.slice(untrustedStart, untrustedEnd),
          /ref: \$\{\{ github\.workflow_sha \}\}/,
        ),
      assert.AssertionError,
    )
  }
})

const assertPackPrSnapshotGuard = (workflow) => {
  const lines = workflow.split('\n')
  const start = lines.findIndex((line) => line === '  pack-pr-snapshot:')
  assert.notEqual(start, -1, 'pack-pr-snapshot job must exist')
  const remaining = lines.slice(start + 1)
  const end = remaining.findIndex((line) => /^(?: {2}[\w-]+:|[^\s#])/.test(line))
  const jobLines = remaining.slice(0, end === -1 ? undefined : end)
  const ifStart = jobLines.findIndex((line) => /^ {4}if:/.test(line))
  assert.notEqual(ifStart, -1, 'pack-pr-snapshot must have a job-level if condition')
  const ifRemaining = jobLines.slice(ifStart + 1)
  const ifEnd = ifRemaining.findIndex(
    (line) => /^ {0,4}\S/.test(line) && line.trimStart().startsWith('#') === false,
  )
  const condition = [
    jobLines[ifStart].replace(/^ {4}if:[ \t]*/, ''),
    ...ifRemaining.slice(0, ifEnd === -1 ? undefined : ifEnd),
  ].join('\n')
  assert.match(condition, /github\.event_name\s*==\s*'pull_request'/)
  assert.doesNotMatch(condition, /head\.repo\.full_name\s*==\s*github\.repository/)
}

test('snapshot guard assertion ignores later jobs and stops at the end of the jobs map', () => {
  const snapshotJob = `jobs:
  pack-pr-snapshot:
    if: github.event_name == 'pull_request'
    steps: []
`
  assert.doesNotThrow(() =>
    assertPackPrSnapshotGuard(`${snapshotJob}  later-job:
    if: github.event.pull_request.head.repo.full_name == github.repository
`),
  )
  assert.doesNotThrow(() =>
    assertPackPrSnapshotGuard(`${snapshotJob}env:
  SAME_REPO: head.repo.full_name == github.repository
`),
  )
  assert.doesNotThrow(() => assertPackPrSnapshotGuard(snapshotJob))
})

test('snapshot guard assertion accepts a trusted-privilege runs-on label', () => {
  assert.doesNotThrow(() =>
    assertPackPrSnapshotGuard(`jobs:
  pack-pr-snapshot:
    if: github.event_name == 'pull_request'
    runs-on:
      - "namespace-profile-linux-x86-64;\${{ (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && ';container.privileged=true' || '' }}"
    steps: []
`),
  )
})

test('snapshot guard assertion reads a folded job-level if independently of field order', () => {
  assert.doesNotThrow(() =>
    assertPackPrSnapshotGuard(`jobs:
  pack-pr-snapshot:
    runs-on:
      - "namespace-profile-linux-x86-64;\${{ github.event.pull_request.head.repo.full_name == github.repository }}"
    if: >-
      github.event_name == 'pull_request'
    steps: []
`),
  )
  assert.throws(
    () =>
      assertPackPrSnapshotGuard(`jobs:
  pack-pr-snapshot:
    if: >-
      github.event_name == 'pull_request' &&
      github.event.pull_request.head.repo.full_name ==
        github.repository
    runs-on: ubuntu-24.04
`),
    assert.AssertionError,
  )
})

test('snapshot guard assertion rejects a same-repo guard in the snapshot job itself', () => {
  assert.throws(
    () =>
      assertPackPrSnapshotGuard(`jobs:
  pack-pr-snapshot:
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
    steps: []
`),
    assert.AssertionError,
  )
})

test('requires a trusted verification receipt before declaring a registry cohort complete', () => {
  const version = `0.0.0-snapshot-pr.42.${'a'.repeat(40)}`
  const matching = [
    { name: '@livestore/common', version, tag: '' },
    { name: '@livestore/utils', version, tag: version },
  ]

  assert.deepEqual(
    assessRegistryCohort({
      expectedVersion: version,
      packageStates: matching,
      hasVerifiedReceipt: false,
    }),
    { action: 'dispatch' },
  )
  assert.deepEqual(
    assessRegistryCohort({
      expectedVersion: version,
      packageStates: matching,
      hasVerifiedReceipt: true,
    }),
    { action: 'complete' },
  )
  assert.deepEqual(
    assessRegistryCohort({
      expectedVersion: version,
      packageStates: [{ name: '@livestore/common', version: '', tag: '' }],
      hasVerifiedReceipt: true,
    }),
    { action: 'dispatch' },
  )
  assert.deepEqual(
    assessRegistryCohort({
      expectedVersion: version,
      packageStates: [{ name: '@livestore/common', version, tag: 'another-version' }],
      hasVerifiedReceipt: true,
    }),
    { action: 'conflict', packageName: '@livestore/common', conflictingVersion: 'another-version' },
  )
})

const writeOctal = ({ header, start, length, value }) => {
  const encoded = value.toString(8).padStart(length - 1, '0')
  header.write(encoded, start, length - 1, 'ascii')
  header[start + length - 1] = 0
}

const tar = (entries) => {
  const chunks = []
  for (const [name, content] of entries) {
    const body = Buffer.from(content)
    const header = Buffer.alloc(512)
    header.write(name, 0, 100, 'utf8')
    writeOctal({ header, start: 100, length: 8, value: 0o644 })
    writeOctal({ header, start: 108, length: 8, value: 0 })
    writeOctal({ header, start: 116, length: 8, value: 0 })
    writeOctal({ header, start: 124, length: 12, value: body.length })
    writeOctal({ header, start: 136, length: 12, value: 0 })
    header.fill(0x20, 148, 156)
    header[156] = '0'.charCodeAt(0)
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    writeOctal({
      header,
      start: 148,
      length: 8,
      value: header.reduce((sum, byte) => sum + byte, 0),
    })
    chunks.push(header, body, Buffer.alloc(Math.ceil(body.length / 512) * 512 - body.length))
  }
  chunks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(chunks))
}

const fixture = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'livestore-pr-snapshot-'))
  const artifactDir = path.join(dir, 'artifact')
  await mkdir(artifactDir)
  const topologyPath = path.join(dir, 'topology.json')
  const headSha = 'a'.repeat(40)
  const version = `0.0.0-snapshot-pr.42.${headSha}`
  const packageNames = ['@livestore/a', '@livestore/b']
  await writeFile(topologyPath, JSON.stringify({ publishablePackageNames: packageNames }))
  const files = packageNames.map((name) => {
    const file = `${name.slice('@livestore/'.length)}.tgz`
    const packageJson = {
      name,
      version,
      dependencies: name.endsWith('/b') === true ? { '@livestore/a': version } : {},
      scripts: { test: 'node --test' },
    }
    return {
      file,
      bytes: tar([
        ['package/package.json', JSON.stringify(packageJson)],
        ['package/dist/index.js', 'export {}\n'],
      ]),
    }
  })
  await Promise.all(files.map(({ file, bytes }) => writeFile(path.join(artifactDir, file), bytes)))
  return { dir: artifactDir, topologyPath, headSha, version }
}

test('creates and validates an exact-run package cohort', async () => {
  const { dir, topologyPath, headSha, version } = await fixture()
  await createManifest({
    artifactDir: dir,
    topologyPath,
    repository: 'livestorejs/livestore',
    prNumber: 42,
    headSha,
    runId: 100,
    runAttempt: 2,
  })
  const publishListPath = path.join(dir, '..', 'publish-list.txt')
  const result = await validateManifest({
    artifactDir: dir,
    topologyPath,
    repository: 'livestorejs/livestore',
    prNumber: 42,
    headSha,
    runId: 100,
    runAttempt: 2,
    publishListPath,
  })
  assert.equal(result.version, version)
  assert.equal(result.npmTag, `pr-42-${headSha}`)
  assert.equal(result.packageCount, 2)
  assert.match(result.manifestDigest, /^[0-9a-f]{64}$/)
  assert.equal(
    await readFile(publishListPath, 'utf8'),
    '@livestore/a\ta.tgz\n@livestore/b\tb.tgz\n',
  )
})

test('requires an approval for the unchanged head', () => {
  const oldHead = 'a'.repeat(40)
  const currentHead = 'b'.repeat(40)
  const reviews = [{ state: 'APPROVED', commit_id: oldHead }]

  assert.equal(
    hasCurrentHeadApproval({ headSha: oldHead, currentHeadSha: currentHead, reviews }),
    false,
  )
  assert.equal(
    hasCurrentHeadApproval({ headSha: currentHead, currentHeadSha: currentHead, reviews }),
    false,
  )
  assert.equal(
    hasCurrentHeadApproval({
      headSha: currentHead,
      currentHeadSha: currentHead,
      reviews: [...reviews, { state: 'APPROVED', commit_id: currentHead }],
    }),
    true,
  )
})

test('requires the authoritative required-review decision', () => {
  const headSha = 'a'.repeat(40)
  const approvedReview = { state: 'APPROVED', commit_id: headSha }

  assert.equal(
    isAuthorizedReviewState({
      headSha,
      currentHeadSha: headSha,
      reviewDecision: 'REVIEW_REQUIRED',
      reviews: [approvedReview],
    }),
    false,
    'a non-counting approval must not authorize',
  )
  assert.equal(
    isAuthorizedReviewState({
      headSha,
      currentHeadSha: headSha,
      reviewDecision: 'CHANGES_REQUESTED',
      reviews: [approvedReview, { state: 'CHANGES_REQUESTED', commit_id: headSha }],
    }),
    false,
    'a later changes-requested decision must not authorize',
  )
  assert.equal(
    isAuthorizedReviewState({
      headSha,
      currentHeadSha: headSha,
      reviewDecision: 'APPROVED',
      reviews: [approvedReview],
    }),
    true,
  )
})

test('a fork label only authorizes when it is the configured trust label', () => {
  const headSha = 'c'.repeat(40)
  const forked = {
    repository: 'livestorejs/livestore',
    headRepository: 'contributor/livestore',
    headSha,
    currentHeadSha: headSha,
    reviewDecision: 'REVIEW_REQUIRED',
    reviews: [],
    trustLabel: 'ci:publish-snapshot',
  }

  assert.equal(isAuthorizedSnapshotState({ ...forked, labelNames: ['ci:publish-snapshot'] }), true)
  // A different label — however plausible — grants nothing.
  assert.equal(isAuthorizedSnapshotState({ ...forked, labelNames: ['ci:deploy-docs'] }), false)
  // And an empty trust label must fail loudly rather than match nothing silently.
  assert.throws(
    () =>
      isAuthorizedSnapshotState({ ...forked, labelNames: ['ci:publish-snapshot'], trustLabel: '' }),
    /Fork trust label is required/,
  )
})

test('authorizes repository-owned snapshots by review and fork snapshots by live label', () => {
  const headSha = 'a'.repeat(40)
  const common = {
    repository: 'livestorejs/livestore',
    headSha,
    currentHeadSha: headSha,
    labelNames: [],
    reviewDecision: 'APPROVED',
    reviews: [{ state: 'APPROVED', commit_id: headSha }],
    trustLabel: 'ci:publish-snapshot',
  }

  assert.equal(isAuthorizedSnapshotState({ ...common, headRepository: common.repository }), true)
  assert.equal(
    isAuthorizedSnapshotState({
      ...common,
      headRepository: 'contributor/livestore',
      reviewDecision: 'REVIEW_REQUIRED',
      reviews: [],
    }),
    false,
  )
  assert.equal(
    isAuthorizedSnapshotState({
      ...common,
      headRepository: 'contributor/livestore',
      labelNames: ['ci:publish-snapshot'],
      reviewDecision: 'REVIEW_REQUIRED',
      reviews: [],
    }),
    true,
  )
  assert.equal(
    isAuthorizedSnapshotState({
      ...common,
      headRepository: 'contributor/livestore',
      currentHeadSha: 'b'.repeat(40),
      labelNames: ['ci:publish-snapshot'],
      reviewDecision: 'REVIEW_REQUIRED',
      reviews: [],
    }),
    false,
  )
})

test('generated promotion workflow is anchored to trusted main', async () => {
  const workflow = await readFile(new URL('../workflows/release.yml', import.meta.url), 'utf8')
  assert.doesNotMatch(workflow, /pull_request_review:/)
  assert.match(workflow, /cron: '\*\/5 \* \* \* \*'/)
  const dispatchStart = workflow.indexOf('\n  dispatch-authorized-pr-snapshots:')
  const validateStart = workflow.indexOf('\n  validate-pr-snapshot:', dispatchStart)
  const dispatch = workflow.slice(dispatchStart, validateStart)
  assert.match(dispatch, /actions: write/)
  assert.doesNotMatch(dispatch, /id-token: write/)
  assert.match(dispatch, /gh workflow run release\.yml.*--ref main/s)
  assert.match(dispatch, /pulls\?state=open&base=main&per_page=100.*--slurp/)
  assert.match(dispatch, /pullRequest\(number:\$number\)\{reviewDecision\}/)
  assert.match(dispatch, /reviewDecision.*APPROVED/s)
  assert.match(dispatch, /ci:publish-snapshot/)
  assert.match(dispatch, /\.head_repository\.full_name == \$head_repository/)
  assert.match(dispatch, /\.head_branch == \$head_ref/)
  assert.match(dispatch, /\.head_sha == \$sha/)
  assert.doesNotMatch(dispatch, /\.pull_requests/)
  assert.match(dispatch, /pack-pr-snapshot.*conclusion == "success"/s)
  assert.match(dispatch, /artifacts\?per_page=100.*expired == false/s)
  assert.match(dispatch, /ci_run_id="\$selected_run_id"/)
  assert.match(dispatch, /selected_pack_attempt="\$pack_attempt"/)
  assert.match(
    dispatch,
    /verified-pr-snapshot-\$head_sha-\$selected_run_id-\$selected_pack_attempt/,
  )
  assert.match(dispatch, /assess-registry.*--verified-receipt="\$verified_receipt"/s)
  assert.match(dispatch, /cohort_failed=true.*scan_failed=true.*continue/s)
  assert.match(dispatch, /if \[ "\$scan_failed" = true \]; then\s+exit 1/s)

  const checkoutStart = findStep(workflow, 'Checkout trusted validator only')
  const checkoutEnd = findStep(workflow, 'Use pinned Node validator runtime', checkoutStart)
  assert.notEqual(checkoutStart, -1)
  assert.notEqual(checkoutEnd, -1)
  const checkout = workflow.slice(checkoutStart, checkoutEnd)
  assert.match(checkout, /ref: \$\{\{ github\.workflow_sha \}\}/)
  assert.doesNotMatch(checkout, /github\.sha|head-sha/)

  const attestStart = workflow.indexOf('\n  attest-pr-snapshot:', validateStart)
  const authorizeStart = workflow.indexOf('\n  authorize-pr-snapshot:', attestStart)
  const publishStart = workflow.indexOf('\n  publish-pr-snapshot:', authorizeStart)
  const nextJobStart = workflow.indexOf('\n  create-release-pr:', publishStart)
  assert.match(workflow.slice(validateStart, attestStart), /GITHUB_WORKFLOW_REF.*refs\/heads\/main/)
  assert.match(
    workflow.slice(validateStart, attestStart),
    /workflow_dispatch.*refs\/heads\/main.*promote-pr-snapshot/s,
  )
  assert.doesNotMatch(workflow.slice(validateStart, attestStart), /id-token: write/)
  assert.match(workflow.slice(validateStart, attestStart), /pull-requests: read/)
  assert.match(workflow.slice(attestStart, authorizeStart), /id-token: write/)
  assert.match(workflow.slice(authorizeStart, publishStart), /pull-requests: read/)
  assert.match(workflow.slice(authorizeStart, publishStart), /ci:publish-snapshot/)

  const publish = workflow.slice(publishStart, nextJobStart)
  assert.match(publish, /pull-requests: read/)
  const publishNodeSetupStart = findStep(publish, 'Use pinned npm trusted-publishing client')
  const publishNodeSetupEnd = findStep(
    publish,
    'Download validated promotion artifact',
    publishNodeSetupStart,
  )
  assert.notEqual(publishNodeSetupStart, -1)
  assert.notEqual(publishNodeSetupEnd, -1)
  assert.doesNotMatch(publish.slice(publishNodeSetupStart, publishNodeSetupEnd), /registry-url:/)
  assert.match(
    publish,
    /group: 'pr-snapshot-\$\{\{ needs\.validate-pr-snapshot\.outputs\.head-sha \}\}'/,
  )
  assert.match(publish, /\.base\.ref/)
  assert.match(publish, /\.head\.repo\.full_name/)
  assert.doesNotMatch(publish, /npm dist-tag/)
  assert.match(publish, /npm publish/)
  assert.match(workflow.slice(validateStart, attestStart), /jobs\?filter=all/)
  assert.match(workflow.slice(validateStart, attestStart), /sort_by\(\.run_attempt\) \| last/)
  assert.match(workflow.slice(validateStart, attestStart), /inputs\.ci_run_id/)
  assert.match(
    workflow.slice(validateStart, attestStart),
    /\.head\.repo\.full_name == \$head_repository/,
  )
  assert.match(workflow.slice(validateStart, attestStart), /\.head\.ref == \$head_branch/)
  assert.match(workflow.slice(validateStart, attestStart), /\.head\.sha == \$head_sha/)
  assert.doesNotMatch(workflow.slice(validateStart, attestStart), /\.pull_requests\[0\]/)
  // A CI run without an open, non-draft PR is skipped: every later step and job needs the identity.
  const validate = workflow.slice(validateStart, attestStart)
  assert.match(
    validate,
    /if \[ "\$matching_count" = 0 \]; then\s+echo [^\n]+\s+exit 0\s+fi\s+test "\$matching_count" = 1/,
  )
  const laterSteps = validate.slice(findStep(validate, 'Checkout trusted validator only')).split(/\n {6}- /)
  assert.equal(laterSteps.length, 5)
  for (const step of laterSteps) assert.match(step, /\n {8}if: steps\.identity\.outputs\.pr-number != ''\n/)
  for (const job of [workflow.slice(attestStart, authorizeStart), workflow.slice(authorizeStart, publishStart)]) {
    assert.match(job, /\n {4}if: needs\.validate-pr-snapshot\.outputs\.pr-number != ''\n/)
  }
  assert.match(workflow, /validated-pr-snapshot-.*release-run-attempt/)
  assert.match(workflow, /promotion-pr-snapshot-.*promotion-attempt/)

  assert.match(publish, /Verify complete immutable registry cohort/)
  assert.match(publish, /dist\.integrity/)
  assert.match(publish, /dist-tags/)
  assert.match(publish, /\[ -n "\$remote_tag" \].*\[ "\$remote_tag" != "\$SNAPSHOT_VERSION" \]/s)
  assert.match(
    publish,
    /mutable tag \$SNAPSHOT_TAG is absent; OIDC publishing cannot repair dist-tags/,
  )
  assert.match(publish, /\[ "\$remote_integrity" = "\$local_integrity" \]/)
  assert.doesNotMatch(publish, /\[ "\$remote_tag" = "\$SNAPSHOT_VERSION" \]/)
  assert.match(publish, /needs\.validate-pr-snapshot\.outputs\.package-count/)
  assert.match(publish, /Upload trusted verification receipt/)
  assert.match(publish, /ci:publish-snapshot/)
  assert.match(
    publish,
    /verified-pr-snapshot-.*outputs\.head-sha.*outputs\.run-id.*outputs\.run-attempt/s,
  )
  assert.match(publish, /sourceRunAttempt/)
  assert.match(publish, /overwrite: true/)

  const ciWorkflow = await readFile(new URL('../workflows/ci.yml', import.meta.url), 'utf8')
  assertPackPrSnapshotGuard(ciWorkflow)
  assert.doesNotMatch(ciWorkflow, /pull_request_target:/)
  assert.match(
    ciWorkflow,
    /name: 'pr-snapshot-\$\{\{ github\.event\.pull_request\.head\.sha \}\}-\$\{\{ github\.run_attempt \}\}'/,
  )
  assert.match(
    workflow.slice(validateStart, attestStart),
    /name: 'pr-snapshot-\$\{\{ steps\.identity\.outputs\.head-sha \}\}-\$\{\{ steps\.identity\.outputs\.run-attempt \}\}'/,
  )
})

test('derives a deterministic publish-time tag for each PR head cohort', () => {
  const firstHead = 'a'.repeat(40)
  const secondHead = 'b'.repeat(40)
  const firstTag = snapshotTag({ prNumber: 42, headSha: firstHead })

  assert.equal(firstTag, `pr-42-${firstHead}`)
  assert.notEqual(firstTag, snapshotTag({ prNumber: 42, headSha: secondHead }))
  assert.notEqual(firstTag, snapshotTag({ prNumber: 43, headSha: firstHead }))
  assert.notEqual(firstTag, 'snapshot')
  assert.notEqual(
    snapshotVersion({ prNumber: 42, headSha: firstHead }),
    snapshotVersion({ prNumber: 43, headSha: firstHead }),
  )
})

test('selects the successful producer attempt when only failed jobs were rerun', () => {
  assert.equal(
    successfulProducerAttempt({
      jobName: 'pack-pr-snapshot',
      jobs: [
        { name: 'pack-pr-snapshot', conclusion: 'success', run_attempt: 1 },
        { name: 'lint', conclusion: 'success', run_attempt: 2 },
      ],
    }),
    1,
  )

  assert.equal(
    successfulProducerAttempt({
      jobName: 'pack-pr-snapshot',
      jobs: [
        { name: 'pack-pr-snapshot', conclusion: 'success', run_attempt: 1 },
        { name: 'pack-pr-snapshot', conclusion: 'success', run_attempt: 2 },
      ],
    }),
    2,
  )
})

test('selects an exact repository, branch, and SHA producer run for forks', () => {
  const headSha = 'a'.repeat(40)
  const artifact = (attempt) => ({ name: `pr-snapshot-${headSha}-${attempt}`, expired: false })
  const runs = [
    {
      id: 100,
      headRepository: 'other/livestore',
      headBranch: 'feature',
      headSha,
      event: 'pull_request',
      conclusion: 'success',
      packAttempt: 1,
      artifacts: [artifact(1)],
      createdAt: '2026-07-18T10:00:00Z',
    },
    {
      id: 101,
      headRepository: 'contributor/livestore',
      headBranch: 'feature',
      headSha,
      event: 'pull_request',
      conclusion: 'success',
      packAttempt: 2,
      artifacts: [artifact(2)],
      createdAt: '2026-07-18T09:00:00Z',
    },
  ]

  assert.equal(
    selectEligibleProducerRun({
      runs,
      headRepository: 'contributor/livestore',
      headBranch: 'feature',
      headSha,
    })?.id,
    101,
  )
  assert.equal(
    selectEligibleProducerRun({
      runs,
      headRepository: 'contributor/livestore',
      headBranch: 'other',
      headSha,
    }),
    null,
  )
  runs[1].artifacts[0].expired = true
  assert.equal(
    selectEligibleProducerRun({
      runs,
      headRepository: 'contributor/livestore',
      headBranch: 'feature',
      headSha,
    }),
    null,
  )
})

test('rejects a tarball changed after manifest creation', async () => {
  const { dir, topologyPath, headSha } = await fixture()
  await createManifest({
    artifactDir: dir,
    topologyPath,
    repository: 'livestorejs/livestore',
    prNumber: 42,
    headSha,
    runId: 100,
    runAttempt: 1,
  })
  await writeFile(path.join(dir, 'a.tgz'), Buffer.from('tampered'))
  await assert.rejects(
    validateManifest({
      artifactDir: dir,
      topologyPath,
      repository: 'livestorejs/livestore',
      prNumber: 42,
      headSha,
      runId: 100,
      runAttempt: 1,
      publishListPath: path.join(dir, '..', 'publish-list.txt'),
    }),
    /Digest mismatch/,
  )
})

test('rejects identity drift and unexpected artifact files', async () => {
  const { dir, topologyPath, headSha } = await fixture()
  await createManifest({
    artifactDir: dir,
    topologyPath,
    repository: 'livestorejs/livestore',
    prNumber: 42,
    headSha,
    runId: 100,
    runAttempt: 1,
  })
  await assert.rejects(
    validateManifest({
      artifactDir: dir,
      topologyPath,
      repository: 'livestorejs/livestore',
      prNumber: 42,
      headSha,
      runId: 101,
      runAttempt: 1,
      publishListPath: path.join(dir, '..', 'publish-list.txt'),
    }),
    /runId mismatch/,
  )

  await writeFile(path.join(dir, 'unexpected.txt'), 'unexpected')
  await assert.rejects(
    validateManifest({
      artifactDir: dir,
      topologyPath,
      repository: 'livestorejs/livestore',
      prNumber: 42,
      headSha,
      runId: 100,
      runAttempt: 1,
      publishListPath: path.join(dir, '..', 'publish-list.txt'),
    }),
    /missing or unexpected files/,
  )
})

test('rejects traversal paths and lifecycle scripts', async () => {
  const { dir, topologyPath, headSha, version } = await fixture()
  await writeFile(
    path.join(dir, 'a.tgz'),
    tar([
      ['package/../escape', 'x'],
      ['package/package.json', JSON.stringify({ name: '@livestore/a', version })],
    ]),
  )
  await assert.rejects(
    createManifest({
      artifactDir: dir,
      topologyPath,
      repository: 'livestorejs/livestore',
      prNumber: 42,
      headSha,
      runId: 100,
      runAttempt: 1,
    }),
    /Unsafe tar entry path/,
  )

  await writeFile(
    path.join(dir, 'a.tgz'),
    tar([
      [
        'package/package.json',
        JSON.stringify({ name: '@livestore/a', version, scripts: { prepare: 'echo unsafe' } }),
      ],
    ]),
  )
  await assert.rejects(
    createManifest({
      artifactDir: dir,
      topologyPath,
      repository: 'livestorejs/livestore',
      prNumber: 42,
      headSha,
      runId: 100,
      runAttempt: 1,
    }),
    /lifecycle script prepare/,
  )

  await writeFile(
    path.join(dir, 'a.tgz'),
    tar([
      [
        'package/package.json',
        JSON.stringify({
          name: '@livestore/a',
          version,
          publishConfig: { access: 'public', registry: 'https://attacker.example' },
        }),
      ],
    ]),
  )
  await assert.rejects(
    createManifest({
      artifactDir: dir,
      topologyPath,
      repository: 'livestorejs/livestore',
      prNumber: 42,
      headSha,
      runId: 100,
      runAttempt: 1,
    }),
    /publishConfig keys mismatch/,
  )

  await writeFile(
    path.join(dir, 'a.tgz'),
    tar([
      ['package/.npmrc', 'registry=https://attacker.example'],
      ['package/package.json', JSON.stringify({ name: '@livestore/a', version })],
    ]),
  )
  await assert.rejects(
    createManifest({
      artifactDir: dir,
      topologyPath,
      repository: 'livestorejs/livestore',
      prNumber: 42,
      headSha,
      runId: 100,
      runAttempt: 1,
    }),
    /must not contain .npmrc/,
  )
})
