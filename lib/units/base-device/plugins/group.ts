import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import EventEmitter from 'events'
import * as grouputil from '../../../util/grouputil.js'
import type { InactivityMonitor } from '../../../util/inactivity-monitor.js'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import {
GroupMessage,
JoinGroupMessage,
LeaveGroupMessage,
UngroupMessage
} from '../../../wire/wire.js'
import router from '../support/router.js'
import transport from '../support/transport.js'

interface OwnerState {
    email: string
    name: string
    group: string
}

interface JoinEvent {
    owner: OwnerState
    adbKeys: ADBKey[]
    // The full keys stored for some of adbKeys, in the ~/.android/adbkey.pub format
    adbPublicKeys: string[]
    timeout: number
    usage: string
}

type ADBKey = string
type Joined = boolean

interface GroupEvents {
    join: [JoinEvent]
    renew: [JoinEvent]
    leave: [OwnerState, string]
    autojoin: [ADBKey, Joined]
    error: [string]
    timeout: []
}

export class GroupManager extends EventEmitter<GroupEvents> {
    private currentOwner: OwnerState | null = null
    private currentUsage: string | null = null

    constructor(private inactivity: InactivityMonitor) { super() }

    keepalive() { // WARN: high-frequency call
        this.inactivity.keepalive()
    }

    async joinExclusive(owner: OwnerState, adbKeys: ADBKey[], timeout: number, adbPublicKeys: string[] = []) {
        if (this.currentOwner) {throw new Error('busy')}
        this.currentOwner = owner
        this.currentUsage = 'debug'
        const event = {owner, adbKeys, adbPublicKeys, timeout, usage: 'debug'}
        const results = await Promise.allSettled(this.rawListeners('join').map(listener => Promise.resolve().then(() => listener.call(this, event))))
        const failed = results.find(result => result.status === 'rejected')
        if (failed?.status === 'rejected') {throw failed.reason}
        return owner
    }

    async leaveExclusive(reason: string) {
        const owner = this.currentOwner
        this.currentOwner = null
        this.currentUsage = null
        this.inactivity.stop()

        if (!owner) {
            return
        }

        const results = await Promise.allSettled(
            this.rawListeners('leave')
                .map(listener =>
                    Promise.resolve().then(() => listener.call(this, owner, reason))
                )
        )

        const failed = results.find(result => result.status === 'rejected')
        if (failed?.status === 'rejected') {
            throw failed.reason
        }
    }

    // The current lease, or null when the device is free
    lease(): {email: string, usage: string | null} | null {
        return this.currentOwner ? {email: this.currentOwner.email, usage: this.currentUsage} : null
    }

    async get() {
        if (!this.currentOwner) {
            throw new grouputil.NoGroupError()
            return
        }

        return this.currentOwner
    }

    join(owner: OwnerState, timeout: number, usage: string, adbKeys: ADBKey[], adbPublicKeys: string[] = []) {
        try {
            if (!owner?.group) {
                throw new Error(`New group is not valid: ${JSON.stringify(owner)}`)
            }

            if (!!this.currentOwner?.group) {
                if (this.currentOwner.email === owner.email) {
                    this.startTimeout(timeout)
                    super.emit('renew', {owner: this.currentOwner, timeout, usage: this.currentUsage || '', adbKeys, adbPublicKeys})
                    return this.currentOwner
                }

                this.leave('takeover', false)
            }

            this.currentOwner = owner
            this.currentUsage = usage || null
            this.startTimeout(timeout)

            super.emit('join', { owner, timeout, usage, adbKeys, adbPublicKeys })

            return this.currentOwner
        }
        catch (err: unknown) {
            super.emit('error', `Failed to join group ${JSON.stringify(owner)}, Error: ${formatCaughtError(err)}`)
            return this.currentOwner
        }
    }

    private startTimeout(timeout: number) {
        this.inactivity.start(timeout, () => {
            this.leave('automatic_timeout')
            this.emit('timeout')
        })
    }

    leave(reason: string, send = true) {
        if (!this.currentOwner) {
            return null
        }

        this.inactivity.stop()

        if (send) {
            super.emit('leave', this.currentOwner, reason)
        }

        this.currentOwner = null
        this.currentUsage = null
        return null
    }

    beforeActionCheck =
        async(_message: Pick<GroupMessage, 'requirements'>) => true

    // Set that for custom checks before GroupMessage/UngroupMessage processed (optional)
    setCheckBeforeAction =
        (cb: (message: Pick<GroupMessage, 'requirements'>) => Promise<boolean>) => {
            this.beforeActionCheck = cb
        }
}

export default syrup.serial()
    .dependency(router)
    .dependency(transport)
    .define(async(options, router, transport) => {
        const log = logger.createLogger('base-device:plugins:group')

        const plugin = new GroupManager(transport.inactivity)
        transport.silent?.bindGroup(plugin)

        const publishBooking = (e: JoinEvent) => {
            log.important('Now owned by "%s"', e.owner.email)
            log.important('Device now in group "%s"', e.owner.name)
            log.info(`Rent time is ${e.timeout}`)
            log.info('Subscribing to group channel "%s"', e.owner.group)

            transport.send([
                wireutil.global,
                wireutil.pack(JoinGroupMessage, {
                    serial: options.serial,
                    owner: e.owner,
                    usage: e.usage,
                    timeout: e.timeout
                })
            ])
        }
        plugin.on('join', publishBooking)
        plugin.on('renew', publishBooking)

        plugin.on('leave', (owner, reason) => {
            log.important('No longer owned by "%s" (reason: %s)', owner.email, reason)

            transport.send([
                wireutil.global,
                wireutil.pack(LeaveGroupMessage, {
                    serial: options.serial,
                    owner,
                    reason
                })
            ])
        })

        plugin.on('error', error => log.error(error))

        router
            .on(GroupMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    const check = await plugin.beforeActionCheck(message).catch(err => {
                        log.error('Error before processing GroupMessage: %s', err?.message)
                        transport.send([
                            channel,
                            reply.fail(err.message)
                        ])

                        return false
                    })

                    if (!check) {
                        return
                    }

                    plugin.join(message.owner!, message.timeout || options.groupTimeout, message.usage!, message.keys, message.publicKeys)
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                }
                catch (err: unknown) {
                    log.error('Failed processing GroupMessage: %s', formatCaughtError(err))
                    if (err instanceof grouputil.AlreadyGroupedError) {
                        transport.send([
                            channel,
                            reply.fail(formatCaughtError(err))
                        ])
                    }
                }
            })
            .on(UngroupMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    const check = await plugin.beforeActionCheck(message).catch(err => {
                        log.error('Error before processing UngroupMessage: %s', err?.message)
                        transport.send([
                            channel,
                            reply.fail(err.message)
                        ])

                        return false
                    })

                    if (!check) {
                        return
                    }

                    plugin.leave('ungroup_request')
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                }
                catch (err: unknown) {
                    log.error('Failed processing UngroupMessage: %s', formatCaughtError(err))
                    if (err instanceof grouputil.NoGroupError) {
                        transport.send([
                            channel,
                            reply.fail(formatCaughtError(err))
                        ])
                    }
                }
            })

        // Any inbound device message counts as activity: refresh the current
        // group's lease so an actively-used device doesn't time out. Under
        // ROUTER/DEALER the router no longer sees a per-channel subscription, so
        // this activity-based keepalive lives here where the current group is
        // known (the router's emitted "channel" is a correlationId, not a group
        // channel). Silent commands update the same monitor only after lease authorization.
        router.on('message', () => {
            if (!options.silent) {plugin.keepalive()}
        })

        lifecycle.observe(async() => {
            try {
                if (options.silent) {
                    await transport.silent?.close()
                }
                else {
                    plugin.leave('device_absent')
                }
            }
            catch (err: unknown) {
                log.error('Failed leave from group on process exit: %s', formatCaughtError(err))
                if (err instanceof grouputil.NoGroupError) {
                    return true
                }
            }
        })

        return plugin
    })
