import { spawn } from 'child_process'
import EventEmitter from 'node:events'
import usb from 'usb-hotplug'
import { listDevicesArgs,parseDeviceList,runGoIos } from '../ios-device/support/go-ios.js'

type IsSimulator = boolean

interface IOSSimEvents {
    attached: [string, IsSimulator]
    detached: [string, IsSimulator]
    error: [Error]
}

export default class IOSObserver extends EventEmitter<IOSSimEvents> {
    private readonly APPLE_VENDOR_ID = 1452

    private sims = new Set<string>()
    private usbListenerStarted = false
    private physicalDevices = new Set<string>()
    private stopped = false
    private refreshing: Promise<void> | null = null
    listnerInterval: NodeJS.Timeout | undefined

    private goIosDevices = new Set<string>()

    // With goIosPath, real iPhones are found with `ios list` (usbmuxd) instead of USB hotplug, which
    // does not see them on Linux, and simulators (macOS only) are not looked for
    constructor(private readonly goIosPath?: string) {
        super()
    }

    async processGoIosDevices(): Promise<void> {
        const devices = parseDeviceList(await runGoIos(this.goIosPath!, listDevicesArgs(), 15_000))
        if (this.stopped) {return}

        for (const udid of Array.from(this.goIosDevices)) {
            if (!devices.includes(udid)) {
                this.goIosDevices.delete(udid)
                this.emit('detached', udid, false)
            }
        }

        for (const udid of devices) {
            if (!this.goIosDevices.has(udid)) {
                this.goIosDevices.add(udid)
                this.emit('attached', udid, false)
            }
        }
    }

    getXCRunSimctlDevices = (): Promise<string[]> =>
        new Promise((resolve, reject) => {
            const proc = spawn('sh', [
                '-c',
                `xcrun simctl list devices | grep "(Booted)" | grep -E -o "([0-9A-F]{8}-([0-9A-F]{4}-){3}[0-9A-F]{12})" || true`
            ], {
                timeout: 10 * 60 * 1000,
                stdio: ['ignore', 'pipe', 'pipe']
            })

            let output = ''

            proc.stdout?.on('data', (data) => {
                output += data.toString()
            })

            proc.on('error', reject)

            proc.once('exit', (code) => {
                proc.removeAllListeners('data')
                proc.removeAllListeners('error')

                // Exit codes 0 and 1 are acceptable (1 means grep found no matches)
                if (code !== null && code > 1) {
                    reject(new Error(`Process exited with code ${code}`))
                    return
                }

                const lines = output.trim().split('\n').filter(line => line.trim())
                resolve(lines)
            })
        })

    async processSimulators(): Promise<void> {
        const devices = await this.getXCRunSimctlDevices()
        if (this.stopped) {return}

        for (const udid of Array.from(this.sims)) {
            if (!devices.includes(udid)) {
                this.sims.delete(udid)
                this.emit('detached', udid, true)
            }
        }

        for (const device of devices) {
            if (!this.sims.has(device)) {
                this.sims.add(device)
                this.emit('attached', device, true)
            }
        }
    }

    private formatUDID(serial: string): string {
        if (serial.length === 24) {
            return `${serial.slice(0, 8)}-${serial.slice(8)}`.toUpperCase()
        } else if (serial.length === 40) {
            return serial.toLowerCase()
        }

        return serial
    }

    hasDevice(udid: string): boolean {
        return this.sims.has(udid) || this.physicalDevices.has(udid) || this.goIosDevices.has(udid)
    }

    private scanPhysicalDevices(): void {
        const devices = new Set<string>()
        for (const device of usb.listDevices()) {
            if (device.serialNumber && !device.interfaces.length && device.vendorId === this.APPLE_VENDOR_ID) {
                devices.add(this.formatUDID(device.serialNumber))
            }
        }
        for (const udid of this.physicalDevices) {
            if (!devices.has(udid)) {
                this.physicalDevices.delete(udid)
                this.emit('detached', udid, false)
            }
        }
        for (const udid of devices) {
            if (!this.physicalDevices.has(udid)) {
                this.physicalDevices.add(udid)
                this.emit('attached', udid, false)
            }
        }
    }

    refresh(): Promise<void> {
        if (this.stopped) {return Promise.resolve()}
        this.refreshing ??= (async() => {
            if (this.goIosPath) {await this.processGoIosDevices()}
            else {
                this.scanPhysicalDevices()
                await this.processSimulators()
            }
        })().finally(() => {this.refreshing = null})
        return this.refreshing
    }

    listen = (): void => {
        if (this.stopped) {return}
        if (!this.goIosPath && !this.usbListenerStarted) {
            usb.watchDevices((err, event) => {
                if (this.stopped) {return}
                if (err) {this.emit('error', err); return}
                if (!event?.serialNumber) {return}
                const udid = this.formatUDID(event.serialNumber)
                if (event.eventType === 'Disconnected') {
                    if (this.physicalDevices.delete(udid)) {this.emit('detached', udid, false)}
                }
                else if (event.device && !event.device.interfaces.length && event.device.vendorId === this.APPLE_VENDOR_ID) {
                    if (!this.physicalDevices.has(udid)) {
                        this.physicalDevices.add(udid)
                        this.emit('attached', udid, false)
                    }
                }
            })
            this.usbListenerStarted = true
        }
        void this.refresh().catch((err) => {
            if (!this.stopped) {this.emit('error', err)}
        }).finally(() => {
            if (!this.stopped) {this.listnerInterval = setTimeout(this.listen, 2_000)}
        })
    }

    stop(): void {
        this.stopped = true
        if (this.usbListenerStarted) {
            usb.stopWatching()
        }
        clearTimeout(this.listnerInterval)
    }
}
