import { type Endpoint, EndpointKind } from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'

// A server from before names sends no kind, and has only proxies.
export const isName = ({ kind }: Pick<Endpoint, 'kind'>) => kind === EndpointKind.NAME
