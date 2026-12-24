import groupsEngine from '../../units/groups-engine/index.js'
import type { CommandArguments } from '../types.js'
export const command = 'groups-engine'
export const describe = 'Start the groups engine unit.'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .env('DH')
        .option('connect-proxy', {type: 'string',
            alias: 'c',
            describe: 'Proxy ROUTER endpoint(s) to connect to.',
            array: true,
            demandOption: true
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `STF_GROUPS_ENGINE_` .)')
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
     await (groupsEngine({
        endpoints: {
            proxy: argv.connectProxy
        }
    })); return
}
