import syrup from '@devicefarmer/stf-syrup'
import Bluebird from 'bluebird'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import { AccountAddMenuMessage,AccountAddMessage,AccountCheckMessage,AccountGetMessage,AccountRemoveMessage } from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import adb from '../support/adb.js'
import service from './service.js'
import touch from './touch/index.js'
import identity from './util/identity.js'
export default syrup.serial()
    .dependency(service)
    .dependency(identity)
    .dependency(touch)
    .dependency(router)
    .dependency(transport)
    .dependency(adb)
    .define(function(options, service, identity, touch, router, transport, adb) {
        let log = logger.createLogger('device:plugins:account')
        function checkAccount(type: string, account: string) {
            return Bluebird.resolve(service.getAccounts({type: type}))
                .timeout(30000)
                .then(function(accounts) {
                    if (accounts.indexOf(account) >= 0) {
                        return true
                    }
                    throw new Error('The account is not added')
                })
        }
        router.on(AccountCheckMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            log.info('Checking if account "%s" is added', message.account)
            checkAccount(message.type, message.account)
                .then(function() {
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch(function(err) {
                    log.error('Account check failed', err.stack)
                    transport.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
        router.on(AccountGetMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            log.info('Getting account(s)')
            Bluebird.resolve(service.getAccounts(message))
                .timeout(30000)
                .then(function(accounts) {
                    transport.send([
                        channel,
                        reply.okay('success', accounts)
                    ])
                })
                .catch(function(err) {
                    log.error('Account get failed', err.stack)
                    transport.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
        router.on(AccountRemoveMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            log.info('Removing "%s" account(s)', message.type)
            Bluebird.resolve(service.removeAccount(message))
                .timeout(30000)
                .then(function() {
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch(function(err) {
                    log.error('Account removal failed', err.stack)
                    transport.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
        router.on(AccountAddMenuMessage, function(channel) {
            let reply = wireutil.reply(options.serial)
            log.info('Showing add account menu for Google Account')
            Bluebird.resolve(service.addAccountMenu())
                .timeout(30000)
                .then(function() {
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch(function(err) {
                    log.error('Add account menu failed', err.stack)
                    transport.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
        router.on(AccountAddMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            let type = 'com.google'
            let account = message.user + '@gmail.com'
            log.info('Adding Google Account automatedly')
            let version = identity.version.substring(0, 3)
            function automation() {
                switch (version) {
                case '2.3': // tested: 2.3.3-2.3.6
                    return Bluebird.resolve(service.pressKey('dpad_down')).delay(1000)
                        .then(function() {
                            return service.pressKey('dpad_down')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(2000)
                        .then(function() {
                            return service.pressKey('dpad_down')
                        }).delay(2000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(2000)
                        .then(function() {
                            return service.type(message.user)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(1000)
                        .then(function() {
                            return service.type(message.password)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        })
                case '4.0': // tested: 4.0.3 and 4.0.4
                    return Bluebird.resolve(service.pressKey('tab')).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(2000)
                        .then(function() {
                            return service.type(message.user)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(1000)
                        .then(function() {
                            return service.type(message.password)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        })
                case '4.1': // tested: 4.1.1 and 4.1.2
                    return Bluebird.resolve(service.pressKey('tab')).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(2000)
                        .then(function() {
                            return service.type(message.user)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(1000)
                        .then(function() {
                            return service.type(message.password)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        })
                case '4.2': // tested: 4.2.2
                    return Bluebird.resolve(service.pressKey('tab')).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(2000)
                        .then(function() {
                            return service.type(message.user)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(1000)
                        .then(function() {
                            return service.type(message.password)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('tab')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('tab')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('tab')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        })
                // case '4.3': // tested: 4.3
                // case '4.4': // tested: 4.4.2
                default:
                    return Bluebird.resolve(service.pressKey('tab')).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(2000)
                        .then(function() {
                            return service.type(message.user)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('switch_charset')
                        }).delay(100)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(1000)
                        .then(function() {
                            return service.type(message.password)
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('tab')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('tab')
                        }).delay(1000)
                        .then(function() {
                            return service.pressKey('enter')
                        })
                }
            }
            // First check if the account is already added so we don't continue
            return checkAccount(type, account)
                .then(function() {
                    transport.send([
                        channel,
                        reply.fail('Add account failed: account was already added')
                    ])
                })
                .catch(function() {
                    return Bluebird.resolve(adb.getDevice(options.serial).clear('com.google.android.gsf.login')
                        .catch(function() {
                            // The package name is different in 2.3, so let's try the old name
                            // if the new name fails.
                            return adb.getDevice(options.serial).clear('com.google.android.gsf')
                        })
                        .then(function() {
                            return service.addAccountMenu()
                        }))
                        .delay(5000)
                        .then(function() {
                            // Just in case the add account menu has any button focused
                            return touch.tap({contact: 0, x: 0, y: 0.9})
                        })
                        .delay(500)
                        .then(function() {
                            return automation()
                        })
                        .delay(3000)
                        .then(function() {
                            return service.pressKey('home')
                        })
                        .then(function() {
                            return checkAccount(type, account)
                        })
                        .then(function() {
                            transport.send([
                                channel,
                                reply.okay()
                            ])
                        })
                        .catch(function(err) {
                            log.error('Add account failed %s', err.message)
                            transport.send([
                                channel,
                                reply.fail('Add account failed: ' + err.message)
                            ])
                        })
                })
        })
    })
