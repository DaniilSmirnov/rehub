import { EventEmitter } from 'node:events'
import rfb from 'rfb2'

export interface RfbStream extends EventEmitter {
    write(data: Buffer | string): boolean
    end(): unknown
}
export interface RfbClient extends rfb.RfbClient {
    serverVersion: string
    securityType: number
    pack_stream: {unpack(format: string, callback: (values: number[]) => void): void}
    readSecurityResult(): void
    clientInit(): void
    readError(): void
    setPixelFormat(): void
    autoUpdate: boolean
    pointerEvent(x: number, y: number, buttons: number): void
    keyEvent(code: number, down: number): void
}
export interface ConnectionOptions {
    stream: RfbStream
    password?: string
    credentialsCallback(callback: (password: string) => void): void
    security: number[]
    encodings: number[]
}
// rfb2 ships declarations that omit stream injection and describe a different
// credentialsCallback signature from the implementation in rfbclient.js.
export const createRfbConnection = (options: ConnectionOptions): RfbClient => rfb.createConnection(options)
