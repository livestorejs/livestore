import { textFileArtifact } from '../lib/core.ts'

export default textFileArtifact(new URL('../templates/run-with-nix-gc-race-retry.sh', import.meta.url))
