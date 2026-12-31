import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type DescFile, type DescMessage, getOption, hasOption } from '@bufbuild/protobuf'
import { kind as kindOption } from '@/api/genproto/common/events/v1/options_pb'

const dir = join(process.cwd(), 'src/api/genproto/common/events/v1')
const modules = await Promise.all(
  readdirSync(dir)
    .filter(path => path.endsWith('_events_pb.ts'))
    .map(path => import(/* @vite-ignore */ join(dir, path))),
)

// Every kind the protos define, with its properties' message. Read from the generated descriptors, so a kind the backend
// adds is checked as soon as `bun run generate` brings it in. Not import.meta.glob: knip would read every generated file
// as used, and flag its ignore of them.
export const KINDS = modules
  .flatMap(exports => Object.values(exports))
  .filter((value): value is DescFile => (value as DescFile | undefined)?.kind === 'file')
  .flatMap(file => file.messages)
  .filter(message => hasOption(message, kindOption))
  .map((message): [string, DescMessage] => [getOption(message, kindOption), message])
