import {exec} from 'node:child_process'
import {promisify} from 'node:util'

/** Run a shell command and resolve with its stdout; rejects when it exits non-zero. */
export async function execShellCommand(cmd: string): Promise<string> {
    const {stdout} = await promisify(exec)(cmd)
    return stdout
}
