import cp from 'child_process'
import { readFileSync } from 'fs'
import os from 'os'
import semver from 'semver'
import util from 'util'
import { NamedError } from '../../util/named-error.js'
const loadJSON = (path: string|URL) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const pkg = loadJSON('../../../package.json')
// import pkg from '../../../package.json'// with { type: 'json'} // eslint doesn't understand this syntax since it's outdated.
import * as zmq from 'zeromq'
import logger from '../../util/logger.js'
/* Runs fn now; a throw becomes a rejection */
const attempt = <T>(fn: () => T | PromiseLike<T>) => new Promise<T>(resolve => resolve(fn()))

export const command = 'doctor'
export const describe = 'Diagnose potential issues with your installation.'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
}
export const handler = async function(): Promise<void> {
    let log = logger.createLogger('cli:doctor')
    class CheckError extends NamedError {
        declare name: string
        declare message: string


        constructor(...args: Parameters<typeof util.format>) {
            super(util.format(...args))

        }

    }

    function call(command: string, args?: readonly string[], options?: cp.SpawnOptionsWithoutStdio) {
        return new Promise<string>(function(resolve, reject) {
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
    interface Checker {
        call(command: string, args?: readonly string[], options?: cp.SpawnOptionsWithoutStdio): Promise<string>
        extract(what: string, re: RegExp): (input: string) => Promise<string>
        version(range: string | semver.Range): (version: string) => Promise<void>
    }
    function check(label: string, fn: (checker: Checker) => PromiseLike<unknown>) {
        class Check {

            constructor() {
            }
            call(command: string, args?: readonly string[], options?: cp.SpawnOptionsWithoutStdio) {
                return call(command, args, options).catch(function(err) {
                    if (err.code === 'ENOENT') {
                        throw new CheckError('%s is not installed (`%s` is missing)', label, command)
                    }
                    throw err
                })
            }
            extract(what: string, re: RegExp) {
                return function(input: string) {
                    return attempt(function() {
                        let match = re.exec(input)
                        if (!match) {
                            throw new CheckError(util.format('%s %s cannot be detected', label, what))
                        }
                        // version format x.x > x.x.x
                        const version = match[1]
                        return version.length >= 5 ? version : version + '.0'
                    })
                }
            }
            version(wantedVersion: string|semver.Range) {
                return function(currentVersion: string) {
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
     await (Promise.all([
        checkOSArch(),
        checkOSPlatform(),
        checkOSRelease(),
        checkNodeVersion(),
        checkLocalMongoDBVersion(),
        checkZeroMQ(),
        checkProtoBuf(),
        checkADB()
    ])); return
}
