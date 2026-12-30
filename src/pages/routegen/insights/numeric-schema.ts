import { type GetFilterSchemaResponse, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'

const NUMERIC_VALUE_TYPES = new Set([PropertyValueType.INTEGER, PropertyValueType.FLOAT])

export const filterNumericSchema = <T extends GetFilterSchemaResponse | null>(schema: T): T => {
  if (!schema) return schema
  return {
    ...schema,
    autoPropertyKeys: schema.autoPropertyKeys.filter(pk => NUMERIC_VALUE_TYPES.has(pk.valueType)),
    customPropertyKeys: schema.customPropertyKeys.filter(pk => NUMERIC_VALUE_TYPES.has(pk.valueType)),
  }
}
