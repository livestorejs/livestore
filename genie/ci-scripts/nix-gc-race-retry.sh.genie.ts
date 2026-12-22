import { textFileArtifact } from '../lib/core.ts'

export default textFileArtifact(new URL('../templates/nix-gc-race-retry.sh', import.meta.url))
