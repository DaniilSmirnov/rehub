import Promise from 'bluebird'
import split from 'split'
import { Duplex,Readable } from 'stream'
import { Log } from './logger.ts'
import { NamedError } from './named-error.js'
class NoSuchLineError extends NamedError {
    declare name: string


    constructor(message?: string) {
        super(message)
    }

}


/**
 * Read everything from the stream in a buffer
 * @param {Readable} stream readable stream to read from
 * @returns {Promise<Buffer>} result buffer
 */
export const readAll = function(stream: Readable): Promise<Buffer> {
    let resolver = Promise.defer<Buffer>()
    let collected = Buffer.alloc(0)
    function errorListener(/** @type {Error} */ err: Error) {
        resolver.reject(err)
    }
    function endListener() {
        resolver.resolve(collected)
    }
    function readableListener() {
        let chunk
        while ((chunk = stream.read())) {
            collected = Buffer.concat([collected, chunk])
        }
    }
    stream.on('error', errorListener)
    stream.on('readable', readableListener)
    stream.on('end', endListener)
    readableListener()
    return resolver.promise.finally(function() {
        stream.removeListener('error', errorListener)
        stream.removeListener('readable', readableListener)
        stream.removeListener('end', endListener)
    })
}
export const findLine = function(stream: Readable, re: RegExp): Promise<string> {
    let resolver = Promise.defer<string>()
    let piped = stream.pipe(split())
    function errorListener(err: unknown) {
        resolver.reject(err)
    }
    function endListener() {
        resolver.reject(new NoSuchLineError())
    }
    function lineListener(line: string) {
        if (re.test(line)) {
            resolver.resolve(line)
        }
    }
    piped.on('error', errorListener)
    piped.on('data', lineListener)
    piped.on('end', endListener)
    return resolver.promise.finally(function() {
        piped.removeListener('error', errorListener)
        piped.removeListener('data', lineListener)
        piped.removeListener('end', endListener)
        stream.unpipe(piped)
    })
}
export const talk = function(log: Log, format: string, stream: Duplex) {
    stream.pipe(split())
        .on('data', function(chunk) {
            let line = chunk.toString().trim()
            if (line.length) {
                log.info(format, line)
            }
        })
}
export { NoSuchLineError }
