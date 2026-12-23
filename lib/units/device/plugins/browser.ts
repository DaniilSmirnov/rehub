import browsers from '@devicefarmer/stf-browser-db'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import { BrowserClearMessage,BrowserOpenMessage } from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import adb from '../support/adb.js'
import service from './service.js'
const mapping = (function() {
    const list: Record<string, string> = Object.create(null)
    Object.keys(browsers).forEach(function(id) {
        let browser = browsers[id]
        if (browser.platforms.android) {
            list[browser.platforms.android.package] = id
        }
    })
    return list
})()
export default syrup.serial()
    .dependency(router)
    .dependency(transport)
    .dependency(adb)
    .dependency(service)
    .define(function(options, router, transport, adb, service) {
        let log = logger.createLogger('device:plugins:browser')
        function pkg(component: string|undefined) {
            return (component ?? '').split('/', 1)[0]
        }
        function appReducer(acc: import('../../../wire/wire.js').DeviceBrowserAppMessage[], app: {component: string; selected: boolean; system: boolean}) {
            let packageName = pkg(app.component)
            let browserId = mapping[packageName]
            if (!browserId) {
                log.warn('Unmapped browser "%s"', packageName)
                return acc
            }
            acc.push({
                id: app.component,
                type: browserId,
                name: browsers[browserId].name,
                selected: app.selected,
                system: app.system
            })
            return acc
        }
        function compareIgnoreCase(a: string, b: string) {
            let la = (a || '').toLowerCase()
            let lb = (b || '').toLowerCase()
            if (la === lb) {
                return 0
            }
            else if (la < lb) {
                return -1
            }
            else {
                return 1
            }
        }
        function updateBrowsers(data: {selected: boolean; apps: {component: string; selected: boolean; system: boolean}[]}) {
            log.info('Updating browser list')
            transport.send([
                wireutil.global,
                wireutil.envelope(new wire.DeviceBrowserMessage(options.serial, data.selected, data.apps.reduce(appReducer, []).sort(function(appA: {name: string}, appB: {name: string}) {
                    return compareIgnoreCase(appA.name, appB.name)
                })))
            ])
        }
        function loadBrowsers() {
            log.info('Loading browser list')
            return service.getBrowsers()
                .then(updateBrowsers)
        }
        function ensureHttpProtocol(url: string|string[]) {
        // Check for '://' because a protocol-less URL might include
        // a username:password combination.
            return (url.indexOf('://') === -1 ? 'http://' : '') + url
        }
        service.on('browserPackageChange', updateBrowsers)
        router.on(BrowserOpenMessage, function(channel, message) {
            message.url = ensureHttpProtocol(message.url)
            if (message.browser) {
                log.info('Opening "%s" in "%s"', message.url, message.browser)
            }
            else {
                log.info('Opening "%s"', message.url)
            }
            let reply = wireutil.reply(options.serial)
            adb.getDevice(options.serial).startActivity({
                action: 'android.intent.action.VIEW',
                component: message.browser,
                data: message.url
            })
                .then(function() {
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch(function(err) {
                    if (message.browser) {
                        log.error('Failed to open "%s" in "%s"', message.url, message.browser, err.stack)
                    }
                    else {
                        log.error('Failed to open "%s"', message.url, err.stack)
                    }
                    transport.send([
                        channel,
                        reply.fail()
                    ])
                })
        })
        router.on(BrowserClearMessage, function(channel, message) {
            log.info('Clearing "%s"', message.browser)
            let reply = wireutil.reply(options.serial)
            adb.getDevice(options.serial).clear(pkg(message.browser))
                .then(function() {
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch(function(err) {
                    log.error('Failed to clear "%s"', message.browser, err.stack)
                    transport.send([
                        channel,
                        reply.fail()
                    ])
                })
        })
        return loadBrowsers()
    })
