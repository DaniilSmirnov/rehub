import type {ChildProcess} from 'node:child_process'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'
import { MongoClient } from 'mongodb'
import { PathLike } from 'fs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const results = resolve(root, 'test/e2e/test-results/ios-stand')
mkdirSync(results, { recursive: true })
type StandProcess = import("node:child_process").ChildProcess & {standName: string}
const children: StandProcess[] = []
let udid: string|undefined
let mongoData: PathLike
const env: NodeJS.ProcessEnv = { ...process.env, MONGODB_PORT_27017_TCP: 'mongodb://127.0.0.1:27028/?replicaSet=iosE2E',
    MONGODB_DB_NAME: 'rehub_ios_e2e', IOS_E2E_BASE_URL: 'http://localhost:17100', STF_ADMIN_EMAIL: 'ios-e2e@example.com', STF_ADMIN_NAME: 'iOS E2E', SECRET: 'rehub-ios-e2e-local',
    XCODE_XCCONFIG_FILE: resolve(root, 'test/e2e/ios/wda.xcconfig') }
const run = (command: string, args: any[]|readonly string[]) => execFileSync(command, args, { cwd: root, env, encoding: 'utf8' }).trim()
const delay = (ms: number|undefined ) => new Promise(resolve => setTimeout(resolve, ms))

function start(name: string, command: string, args: string[], stdio?: import("node:child_process").StdioOptions) {
    const fd = stdio ? undefined : openSync(resolve(results, `${name}.log`), 'w')
    const child = Object.assign(spawn(command, args, { cwd: root, env, detached: true, timeout: name === 'simulator-boot' ? 600_000 : undefined, stdio: stdio || ['ignore', fd, fd] }), {standName: name})
    if (fd !== undefined) closeSync(fd)
    children.push(child)
    child.on('error', error => console.error(`${name}: ${error.message}`))
    return child
}
async function complete(child: ChildProcess&{ standName: string }) {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
    if (code !== 0) throw new Error(`Command failed (${code}); see ${results}`)
}
async function waitFor(label: string, check: { (): Promise<boolean>; (): Promise<boolean>; (): Promise<boolean>; (): Promise<boolean>; (): any }, timeout = 120_000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
        const exited = children.find(child => child.exitCode !== null || child.signalCode !== null)
        if (exited) {
            throw new Error(`${exited.standName} exited (${exited.exitCode ?? exited.signalCode}) while waiting for ${label}; see ${results}`)
        }
        try { if (await check()) return } catch {}
        await delay(1000)
    }
    throw new Error(`Timed out waiting for ${label}; see ${results}`)
}
async function freePort(port: number) {
    await new Promise((resolve, reject) => {
        const server = net.createServer()
        server.once('error', () => reject(new Error(`Port ${port} is occupied; stop the other local stand first`)))
        server.listen(port, () => server.close(resolve))
    })
}
async function cleanup() {
    for (const child of [...children].reverse()) {
        try { if (child.pid) process.kill(-child.pid, 'SIGTERM') } catch {}
    }
    await delay(3000)
    for (const child of [...children].reverse()) {
        try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch {}
    }
    if (mongoData) rmSync(mongoData, { recursive: true, force: true })
    if (udid) {
        try { run('xcrun', ['simctl', 'shutdown', udid]) } catch {}
        try { run('xcrun', ['simctl', 'delete', udid]) } catch {}
    }
}
let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
    if (stopping) return
    stopping = true
    await cleanup()
    process.exit(130)
})
try {
    if (process.platform !== 'darwin') throw new Error('iOS simulator e2e requires macOS and Xcode')
    if (!existsSync(resolve(root, 'test/e2e/node_modules/@playwright/test/cli.js'))) {
        throw new Error('Install E2E dependencies first: npm --prefix test/e2e ci')
    }
    run('xcodebuild', ['-version'])
    run('idb', ['--help'])
    const mongod = process.env.IOS_E2E_MONGOD || 'mongod'
    run(mongod, ['--version'])
    for (const port of [27028, 17100, 17102, 17103, 17104, 17105, 17106, 17110, 17120, 17150, 17160, 18100, 19100, 17409, 18200]) await freePort(port)
    // A dedicated simulator and database keep the run independent from existing devices.
    const runtimes = (JSON.parse(run('xcrun', ['simctl', 'list', 'runtimes', '--json'])) as {runtimes: {isAvailable: boolean; name: string; version: string; identifier: string}[]}).runtimes
    const runtime = process.env.IOS_E2E_RUNTIME || runtimes.filter((r ) => r.isAvailable && r.name.startsWith('iOS'))
        .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0]?.identifier
    if (!runtime) throw new Error('Install an iOS Simulator runtime in Xcode Settings > Components')
    const type = process.env.IOS_E2E_DEVICE_TYPE || 'com.apple.CoreSimulator.SimDeviceType.iPhone-17'
    udid = run('xcrun', ['simctl', 'create', `ReHub-E2E-${process.pid}`, type, runtime])
    env.IOS_E2E_UDID = udid
    env.IOS_E2E_WDA_URL = 'http://127.0.0.1:18100'
    console.log(`Simulator: ${udid} (${runtime})\nStand logs: ${results}`)
    console.log('Booting simulator and building ReHub…')
    run('xcrun', ['simctl', 'boot', udid])
    await complete(start('simulator-boot', 'xcrun', ['simctl', 'bootstatus', udid, '-b']))
    children.pop()
    if (!process.env.IOS_E2E_SKIP_BUILD) {
        await complete(start('build', 'npm', ['run', 'build']))
        children.pop()
        await complete(start('assets', 'npm', ['run', 'copy-assets']))
        children.pop()
        await complete(start('ui-build', 'npm', ['--prefix', 'ui', 'run', 'build:prod']))
        children.pop()
    }
    mongoData = mkdtempSync(resolve(tmpdir(), 'rehub-ios-mongo-'))
    console.log(`MongoDB data: ${mongoData}`)
    start('mongo', mongod, ['--dbpath', mongoData, '--bind_ip', '127.0.0.1', '--port', '27028', '--replSet', 'iosE2E'])
    await waitFor('MongoDB', async () => {
        const client = new MongoClient('mongodb://127.0.0.1:27028/?directConnection=true', { serverSelectionTimeoutMS: 1000 })
        try {
            await client.connect()
            await client.db('admin').command({ replSetInitiate: { _id: 'iosE2E', members: [{ _id: 0, host: '127.0.0.1:27028' }] } })
            return true
        } finally { await client.close() }
    })
    await waitFor('MongoDB primary', async () => {
        const client = new MongoClient(env.MONGODB_PORT_27017_TCP!, { serverSelectionTimeoutMS: 1000 })
        try { await client.connect(); return true } finally { await client.close() }
    })
    start('rehub', process.execPath, ['.build/bin/stf.mjs', 'local', '--without-provider', '--public-ip', 'localhost',
        '--port', '17100', '--app-port', '17105', '--api-port', '17106', '--auth-port', '17120',
        '--websocket-port', '17110', '--storage-port', '17102', '--storage-plugin-image-port', '17103',
        '--storage-plugin-apk-port', '17104', '--bind-proxy-router', 'tcp://127.0.0.1:17150',
        '--bind-processor-router', 'tcp://127.0.0.1:17160'])
    await waitFor('ReHub', async () => (await fetch('http://localhost:17100/auth/')).ok)
    start('ios-device', process.execPath, ['.build/bin/stf.mjs', 'ios-device', '--serial', udid,
        '--is-simulator', '--host', 'localhost', '--provider', 'ios-e2e', '--public-ip', 'localhost',
        '--screen-port', '17409', '--screen-ws-url-pattern', 'ws://localhost:17409',
        '--connect-port', '18200', '--wda-host', '127.0.0.1', '--wda-port', '18100', '--mjpeg-port', '19100',
        '--storage-url', 'http://localhost:17100/', '--connect-processor', 'tcp://127.0.0.1:17160', '--no-cleanup'])
    await waitFor('WebDriverAgent', async () => (await fetch(`${env.IOS_E2E_WDA_URL}/status`)).ok, 300_000)
    await complete(start('playwright', process.execPath, ['test/e2e/node_modules/@playwright/test/cli.js',
        'test', '--config', 'test/e2e/ios/playwright.config.ts', ...process.argv.slice(2)], 'inherit'))
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
} finally {
    if (!stopping) await cleanup()
}
