declare module 'my-local-ip' {
    export default function localIp(): string | undefined
}
declare module 'postman-request' {
    import request = require('request')
    export = request
}
declare module 'mjpeg-consumer' {
    import {Transform, type TransformOptions} from 'node:stream'
    export default class MjpegConsumer extends Transform {constructor(options?: TransformOptions)}
}
declare module 'markdown-serve' {
    import type {RequestHandler} from 'express'
    export function middleware(options: {rootDirectory: string; view?: string}): RequestHandler
}
declare module '@devicefarmer/adbkit-apkreader' {
    import Bluebird from 'bluebird'
    interface Manifest {package: string; versionCode: number; versionName: string; application: Record<string, unknown>}
    export default class ApkReader {
        static open(path: string | Buffer): Bluebird<ApkReader>
        readManifest(): Bluebird<Manifest>
    }
}
declare module '@devicefarmer/stf-device-db' {
    interface DeviceData {
        flags?: Record<string, unknown>
        name: {id: string}
        date: string
        image: string
        cpu: Record<string, unknown>
        memory: Record<string, unknown>
        display?: {s?: number}
    }
    export function find(properties: {model?: string; name?: string; product?: string}): DeviceData | null
}
declare module '@devicefarmer/stf-browser-db' {
    interface BrowserData {name: string; icon: string; developer: string; platforms: {android?: {package: string}}}
    const browsers: Record<string, BrowserData>
    export = browsers
}
declare module 'protobufjs' {
    // STFService loads protobuf.js v5 schemas at runtime. Its generated message
    // classes predate protobuf-ts and are confined to the Android service adapter.
    interface Builder {lookup(name: string): {children: {name: string}[]}; build(): {jp: {co: {cyberagent: {stf: {proto: import('./stf-service.js').ServiceProtocol}}}}}}
    export function loadProtoFile(filename: string): Builder
}

declare module 'minimatch' {
    function minimatch(path: string, pattern: string): boolean
    export = minimatch
}

declare module 'proxy-addr' {
    import type {IncomingMessage} from 'http'
    function proxyaddr(request: IncomingMessage, trust: proxyaddr.TrustFunction): string
    namespace proxyaddr {
        type TrustFunction = (address: string, index: number) => boolean
        function compile(addresses: string | string[]): TrustFunction
    }
    export = proxyaddr
}
