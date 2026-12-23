import { createRegistry } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { file_common_v1_filter_schema } from '@/api/genproto/common/v1/filter_schema_pb'
import { file_common_v1_filters } from '@/api/genproto/common/v1/filters_pb'
import { file_public_dashboards_v1_dashboards } from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import { file_shared_activity_v1_activity } from '@/api/genproto/shared/activity/v1/activity_pb'
import { file_shared_insights_v1_insights } from '@/api/genproto/shared/insights/v1/insights_pb'
import { file_shared_profiles_v1_profiles } from '@/api/genproto/shared/profiles/v1/profiles_pb'

// CEL copies this registry when the validator is made, so an enum a rule names resolves only if its file is
// listed here; one that doesn't is an "unresolved attribute" error, and only on inputs that reach it.
export const validationRegistry = createRegistry(
  file_common_v1_filters,
  file_common_v1_filter_schema,
  file_shared_insights_v1_insights,
  file_shared_profiles_v1_profiles,
  file_shared_activity_v1_activity,
  file_public_dashboards_v1_dashboards,
)

export const validator = createValidator({ registry: validationRegistry })
