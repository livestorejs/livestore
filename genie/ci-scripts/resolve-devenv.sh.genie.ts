import { textFileArtifact } from '../lib/core.ts'

export default textFileArtifact(new URL('../templates/resolve-devenv.sh', import.meta.url))
