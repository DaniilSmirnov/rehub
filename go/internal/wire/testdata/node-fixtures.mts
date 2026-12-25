// Envelopes as the Node side encodes them, for wire's compatibility tests.
// Regenerate from the repository root: npx tsx go/internal/wire/testdata/node-fixtures.mts > go/internal/wire/testdata/node.json
import { Any } from '../../../../lib/wire/google/protobuf/any.ts'
import { Envelope, GroupMessage, TransactionDoneMessage } from '../../../../lib/wire/wire.ts'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const done = Envelope.toBinary({message: Any.pack({source: 'serial', seq: 0, success: true, data: 'success'}, TransactionDoneMessage)})
// DeviceWire appends the correlation id as a second channel field
const doneWithChannel = Buffer.concat([Buffer.from(done), Buffer.from(Envelope.toBinary({channel: 'txn_1'}))])
const group = Envelope.toBinary({
    channel: 'txn_2',
    commandDeadline: 4102444800000,
    message: Any.pack({
        owner: {email: 'a@b.c', name: 'A', group: 'g1'},
        timeout: 900, requirements: [], usage: 'automation', keys: [], publicKeys: [],
    }, GroupMessage),
})
console.log(JSON.stringify({done: hex(done), doneWithChannel: hex(doneWithChannel), group: hex(group)}, null, 1))
