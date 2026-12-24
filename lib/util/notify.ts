import {errorMessage as formatCaughtError} from './validation.js'
/**
 * Outgoing notifications about devices: a generic signed webhook, Slack and Telegram.
 *
 * Delivery is best effort with a few retries; a channel that is down never blocks
 * the caller. The generic webhook carries an HMAC-SHA256 signature of the body in
 * `X-Rehub-Signature: sha256=<hex>` when a secret is set, and an `X-Rehub-Event-Id`
 * that stays the same across retries, so the receiver can drop duplicates.
 */
import {createHmac, randomUUID} from 'node:crypto'
import logger from './logger.js'

const log = logger.createLogger('notify')

export const NOTIFY_EVENTS = [
    'device.quarantined',
    'device.quarantine_lifted',
    'device.lost_in_use',
    'device.absent',
] as const

export type NotifyEventType = typeof NOTIFY_EVENTS[number]

export interface NotifyEvent {
    type: NotifyEventType
    serial: string
    /** Human-readable device name, e.g. "Google Pixel 8". */
    device?: string
    user?: {email: string, name?: string}
    reason?: string
}

export interface NotifyOptions {
    webhookUrl?: string
    webhookSecret?: string
    slackWebhookUrl?: string
    telegramBotToken?: string
    telegramChatId?: string
    /** Only these events are sent; empty or missing means all. */
    events?: string[]
    /** Prefix for links in messages, e.g. https://rehub.example.org */
    publicUrl?: string
}

export interface Delivery {
    channel: string
    url: string
    headers: Record<string, string>
    body: string
}

const RETRY_DELAYS_MS = [1000, 5000, 15000]
const REQUEST_TIMEOUT_MS = 10000

export function describeEvent(event: NotifyEvent): string {
    const device = event.device ? `${event.device} (${event.serial})` : event.serial
    const user = event.user ? (event.user.name || event.user.email) : undefined
    switch (event.type) {
    case 'device.quarantined':
        return `⚠️ ${device} is in quarantine and will not be given to autotests: ${event.reason ?? 'no reason given'}`
    case 'device.quarantine_lifted':
        return `✅ ${device} is out of quarantine`
    case 'device.lost_in_use':
        return `🔌 ${device} disconnected while ${user ?? 'someone'} was using it`
    case 'device.absent':
        return `🔌 ${device} is disconnected`
    }
}

export function signBody(body: string, secret: string): string {
    return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

/** The requests one event turns into, one per configured channel. */
export function buildDeliveries(event: NotifyEvent, options: NotifyOptions, now = new Date(), id: string = randomUUID()): Delivery[] {
    if (options.events?.length && !options.events.includes(event.type)) {
        return []
    }
    const text = describeEvent(event)
    const link = options.publicUrl ? `${options.publicUrl.replace(/\/$/, '')}/#/control/${encodeURIComponent(event.serial)}` : undefined
    const deliveries: Delivery[] = []

    if (options.webhookUrl) {
        const body = JSON.stringify({id, type: event.type, timestamp: now.toISOString(), text, ...(link && {link}), event})
        deliveries.push({
            channel: 'webhook',
            url: options.webhookUrl,
            headers: {
                'Content-Type': 'application/json',
                'X-Rehub-Event': event.type,
                'X-Rehub-Event-Id': id,
                ...(options.webhookSecret && {'X-Rehub-Signature': signBody(body, options.webhookSecret)}),
            },
            body,
        })
    }
    if (options.slackWebhookUrl) {
        deliveries.push({
            channel: 'slack',
            url: options.slackWebhookUrl,
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({text: link ? `${text}\n<${link}|Open>` : text}),
        })
    }
    if (options.telegramBotToken && options.telegramChatId) {
        deliveries.push({
            channel: 'telegram',
            url: `https://api.telegram.org/bot${options.telegramBotToken}/sendMessage`,
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
                chat_id: options.telegramChatId,
                text: link ? `${text}\n${link}` : text,
                disable_web_page_preview: true,
            }),
        })
    }
    return deliveries
}

type Fetch = (url: string, init: RequestInit) => Promise<{ok: boolean, status: number}>
type Sleep = (ms: number) => Promise<void>

const sleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.())

export async function deliver(delivery: Delivery, fetchImpl: Fetch = fetch, wait: Sleep = sleep): Promise<boolean> {
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        try {
            const response = await fetchImpl(delivery.url, {
                method: 'POST',
                headers: delivery.headers,
                body: delivery.body,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
            if (response.ok) {
                return true
            }
            // A client error will not get better on a retry, except for rate limiting
            if (response.status >= 400 && response.status < 500 && response.status !== 429) {
                log.warn('Notification to %s rejected with status %s', delivery.channel, String(response.status))
                return false
            }
        }
        catch (err: unknown) {
            log.debug('Notification to %s failed: %s', delivery.channel, formatCaughtError(err))
        }
        if (attempt < RETRY_DELAYS_MS.length) {
            await wait(RETRY_DELAYS_MS[attempt])
        }
    }
    log.warn('Gave up on a notification to %s', delivery.channel)
    return false
}

export type DeviceNameLookup = (serial: string) => Promise<string | undefined>

export class Notifier {
    constructor(
        private readonly options: NotifyOptions,
        private readonly deviceName: DeviceNameLookup = async () => undefined,
        private readonly send: (delivery: Delivery) => Promise<boolean> = (delivery) => deliver(delivery)
    ) {}

    get enabled(): boolean {
        const {webhookUrl, slackWebhookUrl, telegramBotToken, telegramChatId} = this.options
        return !!(webhookUrl || slackWebhookUrl || (telegramBotToken && telegramChatId))
    }

    /** Never throws and never waits for delivery. */
    notify(event: NotifyEvent): void {
        if (!this.enabled) {
            return
        }
        void (async() => {
            try {
                const device = event.device ?? await this.deviceName(event.serial).catch(() => undefined)
                const deliveries = buildDeliveries({...event, ...(device && {device})}, this.options)
                await Promise.all(deliveries.map((delivery) => this.send(delivery)))
            }
            catch (err: unknown) {
                log.warn('Unable to send notification "%s": %s', event.type, formatCaughtError(err))
            }
        })()
    }
}
