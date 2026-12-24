// protobuf-ts leaves a field out of the wire when it holds its default value, required proto2
// fields included. STFService parses with Java protobuf, which rejects a message that lacks a
// required field: SetWakeLockRequest {enabled: false} or a KEY DOWN event (0) would never
// arrive. This makes the generated writer always write required fields.
//
// Usage: tsx scripts/proto2-required.ts <generated wire.ts>
import {readFileSync, writeFileSync} from 'node:fs'

export function writeRequiredFields(source: string): string {
    // In internalBinaryWrite, each field is a comment naming it, then `if (<not default>)`,
    // then the write. Only the `if` of a required field goes.
    return source.replace(
        /^(\s*\/\* required [^*]+\*\/\n)\s*if \(message\.\w+(?: !== (?:""|0|false)|\.length)\)\n(\s*)/gm,
        (_match, comment: string, indent: string) => comment + indent.replace(/^ {4}/, ''),
    )
}

if (import.meta.filename === process.argv[1]) {
    const file = process.argv[2]
    const source = readFileSync(file, 'utf8')
    writeFileSync(file, writeRequiredFields(source))
}
