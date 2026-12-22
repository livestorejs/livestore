import { jsonArtifact } from '../../../genie/lib/core.ts'
import {
  changesetsIgnoredPackageJsonNames,
  publishableLivestorePackageDescriptors,
  publishableLivestorePackageJsonNames,
} from '../../../genie/release-topology.ts'

export default jsonArtifact({
  data: {
    publishablePackages: publishableLivestorePackageDescriptors,
    publishablePackageNames: publishableLivestorePackageJsonNames,
    changesetsIgnoredPackageNames: changesetsIgnoredPackageJsonNames,
  },
})
