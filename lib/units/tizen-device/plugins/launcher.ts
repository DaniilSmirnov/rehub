import {requireOptions} from '../../../types/device-options.js'
import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../wire/util.js'
import { GetInstalledApplications,KillDeviceApp,LaunchDeviceApp,TerminateDeviceApp } from '../../../wire/wire.js'
import group from '../../base-device/plugins/group.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import sdb from './sdb/index.js'
import webinspector from './webinspector/index.js'

export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(sdb)
    .dependency(webinspector)
    .dependency(group)
    .define((rawOptions, transport, router, sdb, webinspector, group) => {
        requireOptions(rawOptions, ['appInspectPort'])
        const options = rawOptions
        const reply = wireutil.reply(options.serial)

        const success = (channel: string, body: string|object|undefined) => transport.send([channel, reply.okay('success', body)])

        let currentApp: {pkg?: string; pid?: number; port?: number; error?: string} | null = null
        const plugin = {
            get app() {return currentApp},
            set app(value: typeof currentApp) {currentApp = value},

            killApp: async(force?: boolean) => {
                try {
                    if (!plugin.app?.pkg) {
                        throw 'No application running'
                    }
                    const result = await sdb.killApp(plugin.app.pkg, force)
                    plugin.app = null

                    return {result}
                }
                catch (err: unknown) {
                    return {result: false, error: formatCaughtError(err) || err}
                }
            },

            launchApp: async(channel: string, message: { pkg: string }) => {
                await plugin.killApp(true)

                plugin.app = await sdb.debugApp(message.pkg)
                    .catch(({message: error}) => ({error}))

                if ('error' in plugin.app || plugin.app.port === undefined) {
                    transport.send([channel, reply.fail('fail', plugin.app)])
                    return
                }
                await sdb.forwardPort(options.appInspectPort, plugin.app.port) // only for external webinspector connection

                await webinspector.start(plugin.app.port)
                success(channel, plugin.app)
            },

            start: async() => {
                group.on('leave', () => plugin.killApp(true))
                group.on('join', () => plugin.killApp(true))

                router
                    .on(GetInstalledApplications, async(channel) =>
                        success(channel, Object.fromEntries(await sdb.getApps()))
                    )

                    .on(LaunchDeviceApp, plugin.launchApp)

                    .on(TerminateDeviceApp, async(channel) =>
                        success(channel, await plugin.killApp())
                    )
                    .on(KillDeviceApp, async(channel) =>
                        success(channel, await plugin.killApp(true))
                    )
            }
        }

        return plugin
    })
