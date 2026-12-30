import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'
import { z } from 'zod'

const codec = {
  mode: 'strict' as const,
  typeSymbol: 'dsh-novelai#json',
  create: () => z.string(),
  jsonSchema: { type: 'string' }
}
export const remote = createTypertRemoteInfo(
  {
    package: 'dsh-novelai',
    methods: {
      'novelaiDesk/dispatch': {
        service: 'novelaiDesk',
        invocation: { kind: 'direct' },
        parameters: [{ name: 'request', source: 'json', codec, strictCodec: codec }],
        result: codec
      }
    }
  },
  z
)
export const TYPERT = {
  package: remote.package,
  face: 'host',
  schemas: [],
  get invocations() {
    return remote.descriptors
  },
  model: { services: [], events: [], objects: [] }
}
