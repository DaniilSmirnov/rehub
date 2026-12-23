import cp from 'child_process'
import os from 'os'
import util from 'util'
import semver from 'semver'
import {readFileSync} from 'fs'
const loadJSON = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const pkg = loadJSON('../../../package.json')
// import pkg from '../../../package.json'// with { type: 'json'} // eslint doesn't understand this syntax since it's outdated.
import logger from '../../util/logger.js'
import * as zmq from 'zeromq'
/* Runs fn now; a throw becomes a rejection */
const attempt = <T>(fn: () => T | PromiseLike<T>) => new Promise<T>(resolve => resolve(fn()))

export const command = 'doctor'
export const describe = 'Diagnose potential issues with your installation.'
export const builder = function(yargs) {
    return yargs
}
export const handler = function() {
    let log = logger.createLogger('cli:doctor')
    class CheckError extends Error {
        constructor(format: string, ...args: unknown[]) {
            super(util.format(format, ...args))
            this.name = 'CheckError'
        }
    }
    function call(command, args, options) {
        return new Promise(function(resolve, reject) {
            let proc = cp.spawn(command, args, options)
            let stdout: Buffer[] = []
            proc.stdout.on('data', function(data) {
                stdout.push(data)
            })
            proc.on('error', reject)
            proc.on('close', function(code, signal) {
                if (signal) {
                    reject(new CheckError('Exited with signal %s', signal))
                }
                else if (code === 0) {
                    resolve(Buffer.concat(stdout).toString())
                }
                else {
                    reject(new CheckError('Exited with status %s', code))
                }
            })
        })
    }
    function check(label, fn) {
        function Check() {
        }
        Check.prototype.call = function(command, args, options) {
            return call(command, args, options).catch(function(err) {
                if (err.code === 'ENOENT') {
                    throw new CheckError('%s is not installed (`%s` is missing)', label, command)
                }
                throw err
            })
        }
        Check.prototype.extract = function(what, re) {
            return function(input) {
                return attempt(function() {
                    let match = re.exec(input)
                    if (!match) {
                        throw new CheckError('%s %s cannot be detected', label, what)
                    }
                    // version format x.x > x.x.x
                    const version = match[1]
                    return version.length >= 5 ? version : version + '.0'
                })
            }
        }
        Check.prototype.version = function(wantedVersion) {
            return function(currentVersion) {
                return attempt(function() {
                    log.info('Using %s %s', label, currentVersion)
                    let sanitizedVersion = currentVersion.replace(/~.*/, '')
                    return semver.satisfies(sanitizedVersion, wantedVersion)
                })
                    .then(function(satisfied) {
                        if (!satisfied) {
                            throw new CheckError('%s is currently %s but needs to be %s', label, currentVersion, wantedVersion)
                        }
                    })
            }
        }
        return attempt(function() {
            return fn(new Check())
        })
            .catch(function(err) {
                if (err instanceof CheckError) {
                    log.error(err.message)
                }
                else {
                    log.error('Unexpected error checking %s: %s', label, err)
                }
            })
    }
    function checkOSArch() {
        log.info('OS Arch: %s', os.arch())
    }
    function checkOSPlatform() {
        log.info('OS Platform: %s', os.platform())
        if (os.platform() === 'win32') {
            log.warn('STF has never been tested on Windows. Contributions are welcome!')
        }
    }
    function checkOSRelease() {
        log.info('OS Platform: %s', os.release())
    }
    function checkNodeVersion() {
        log.info('Using Node %s', process.versions.node)
    }
    function checkLocalMongoDBVersion() {
        return check('MongoDB', function(checker) {
            return checker.version(pkg.externalDependencies.monogdb)(pkg.dependencies.mongodb)
        })
    }
    function checkZeroMQ() {
        return check('ZeroMQ', function(checker) {
            return checker.version(pkg.externalDependencies.zeromq)(zmq.version)
        })
    }
    function checkProtoBuf() {
        return check('ProtoBuf', function(checker) {
            return checker.call('protoc', ['--version'])
                .then(checker.extract('version', /libprotoc ([^\s]+)/))
                .then(checker.version(pkg.externalDependencies.protobuf))
        })
    }
    function checkADB() {
        return check('ADB', function(checker) {
            return checker.call('adb', ['version'])
                .then(checker.extract('version', /Android Debug Bridge version ([^\s]+)/))
                .then(checker.version(pkg.externalDependencies.adb))
        })
    }
    return Promise.all([
        checkOSArch(),
        checkOSPlatform(),
        checkOSRelease(),
        checkNodeVersion(),
        checkLocalMongoDBVersion(),
        checkZeroMQ(),
        checkProtoBuf(),
        checkADB()
    ])
}
