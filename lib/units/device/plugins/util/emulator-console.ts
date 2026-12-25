import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {readFile} from 'node:fs/promises'

// The emulator's console (telnet on its console port) is how `adb emu kill` stops it.
// Newer emulators ask for the token in ~/.emulator_console_auth_token first.

export const consolePortOf = (serial: string): number | null => {
    const match = /^emulator-(\d+)$/.exec(serial)
    return match ? Number(match[1]) : null
}

export async function readConsoleToken(file = path.join(os.homedir(), '.emulator_console_auth_token')) {
    try {
        return (await readFile(file, 'utf8')).trim()
    }
    catch {
        return ''
    }
}

/** Sends commands to the console and resolves when the emulator closes it, or after the timeout */
export function consoleCommands(port: number, commands: string[], {host = '127.0.0.1', timeout = 10_000} = {}) {
    return new Promise<string>((resolve, reject) => {
        const socket = net.connect({host, port})
        let output = ''
        let sent = false
        const timer = setTimeout(() => {
            socket.destroy()
            resolve(output)
        }, timeout)
        socket.setEncoding('utf8')
        socket.on('data', (chunk: string) => {
            output += chunk
            // Commands go out once the banner, which ends with OK, has arrived
            if (!sent && /OK\r?\n/.test(output)) {
                sent = true
                socket.write(commands.map(command => `${command}\n`).join(''))
            }
        })
        socket.on('close', () => {
            clearTimeout(timer)
            resolve(output)
        })
        socket.on('error', (err) => {
            clearTimeout(timer)
            reject(err)
        })
    })
}

export async function killEmulator(port: number, token?: string) {
    const auth = token ?? await readConsoleToken()
    return consoleCommands(port, [...(auth ? [`auth ${auth}`] : []), 'kill'])
}
