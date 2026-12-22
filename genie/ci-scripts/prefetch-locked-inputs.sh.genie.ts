import { textFileArtifact } from '../lib/core.ts'

export default textFileArtifact(new URL('../templates/prefetch-locked-inputs.sh', import.meta.url))
