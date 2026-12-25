import Promise from 'bluebird'
import cp from 'child_process'
import util from 'util'
import { defer } from './bluebird-v2.js'
import logger from './logger.js'
import { NamedError } from './named-error.js'
let log = logger.createLogger('util:procutil')
class ExitError extends NamedError {
    declare name: string
    declare code: number
    declare message: string


    constructor(code: number, cmdline?: string) {
        super()
        this.code = code
        this.message = util.format('Exit code "%d" (%s)', code, cmdline)
    }

}

export const fork = function(filename: string, args: string[], options?: cp.ForkOptions) {
    log.info('Forking "%s %s"', filename, args.join(' '))
    const cmdline = `${filename} ${args.join(' ')}`
    let resolver = defer()
    let proc = cp.fork(filename, args, options)
    function sigintListener() {
        proc.kill('SIGINT')
    }
    function sigtermListener() {
        proc.kill('SIGTERM')
    }
    process.on('SIGINT', sigintListener)
    process.on('SIGTERM', sigtermListener)
    proc.on('error', function(err) {
        resolver.reject(err)
        proc.kill()
    })
    proc.on('exit', function(code, signal) {
        if (signal) {
            resolver.resolve(code)
        }
        else if (code !== null && code > 0 && code !== 130 && code !== 143) {
            resolver.reject(new ExitError(code, cmdline))
        }
        else {
            resolver.resolve(code)
        }
    })
    return resolver.promise.cancellable()
        .finally(function() {
            process.removeListener('SIGINT', sigintListener)
            process.removeListener('SIGTERM', sigtermListener)
        })
        .catch(Promise.CancellationError, function() {
            return new Promise(function(resolve) {
                proc.on('exit', function() {
                    resolve()
                })
                proc.kill()
            })
        })
}
export const gracefullyKill = function(proc: cp.ChildProcess, timeout: number) {
    function killer(signal: NodeJS.Signals) {
        let deferred = defer()
        function onExit() {
            deferred.resolve()
        }
        proc.once('exit', onExit)
        proc.kill(signal)
        return deferred.promise.finally(function() {
            proc.removeListener('exit', onExit)
        })
    }
    return killer('SIGTERM')
        .timeout(timeout)
        .catch(function() {
            return killer('SIGKILL')
                .timeout(timeout)
                .catch(err =>
                    log.info(`Error while gracefully killing process: ${err}`)
                )
        })
}
export { ExitError }
