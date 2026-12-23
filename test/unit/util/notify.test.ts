import {createHmac} from 'node:crypto'
import {describe, expect, it, vi} from 'vitest'
import {Notifier, buildDeliveries, deliver, describeEvent, type Delivery} from '../../../lib/util/notify.js'

const event = {type: 'device.quarantined' as const, serial: 'R58', device: 'Google Pixel 8', reason: 'battery level 5% is below 10%'}
const now = new Date('2026-12-21T10:00:00Z')

describe('notifications', () => {
    it('describes events for people', () => {
        expect(describeEvent(event)).toBe('⚠️ Google Pixel 8 (R58) is in quarantine and will not be given to autotests: battery level 5% is below 10%')
        expect(describeEvent({type: 'device.lost_in_use', serial: 'R58', user: {email: 'a@x', name: 'Ann'}}))
            .toBe('🔌 R58 disconnected while Ann was using it')
    })

    it('builds a signed webhook with a stable event id', () => {
        const [webhook] = buildDeliveries(event, {webhookUrl: 'https://hooks.example/x', webhookSecret: 's3cret'}, now, 'id-1')
        expect(webhook.url).toBe('https://hooks.example/x')
        expect(JSON.parse(webhook.body)).toMatchObject({id: 'id-1', type: 'device.quarantined', timestamp: now.toISOString(), event})
        expect(webhook.headers['X-Rehub-Event-Id']).toBe('id-1')
        expect(webhook.headers['X-Rehub-Signature'])
            .toBe(`sha256=${createHmac('sha256', 's3cret').update(webhook.body).digest('hex')}`)
    })

    it('builds Slack and Telegram messages with a link to the device', () => {
        const deliveries = buildDeliveries(event, {
            slackWebhookUrl: 'https://hooks.slack.com/x',
            telegramBotToken: 'T',
            telegramChatId: '-100',
            publicUrl: 'https://rehub.example.org/',
        }, now)
        expect(deliveries.map((delivery) => delivery.channel)).toEqual(['slack', 'telegram'])
        expect(JSON.parse(deliveries[0].body).text).toContain('<https://rehub.example.org/#/control/R58|Open>')
        expect(deliveries[1].url).toBe('https://api.telegram.org/botT/sendMessage')
        expect(JSON.parse(deliveries[1].body)).toMatchObject({chat_id: '-100'})
    })

    it('sends only the chosen events', () => {
        expect(buildDeliveries(event, {webhookUrl: 'https://x', events: ['device.absent']})).toEqual([])
    })

    it('retries server errors and stops on client errors', async () => {
        const delivery: Delivery = {channel: 'webhook', url: 'https://x', headers: {}, body: '{}'}
        const wait = vi.fn(async () => undefined)
        const flaky = vi.fn()
            .mockRejectedValueOnce(new Error('ECONNRESET'))
            .mockResolvedValueOnce({ok: false, status: 503})
            .mockResolvedValueOnce({ok: true, status: 200})
        await expect(deliver(delivery, flaky, wait)).resolves.toBe(true)
        expect(flaky).toHaveBeenCalledTimes(3)

        const rejected = vi.fn().mockResolvedValue({ok: false, status: 404})
        await expect(deliver(delivery, rejected, wait)).resolves.toBe(false)
        expect(rejected).toHaveBeenCalledTimes(1)

        const down = vi.fn().mockResolvedValue({ok: false, status: 500})
        await expect(deliver(delivery, down, wait)).resolves.toBe(false)
        expect(down).toHaveBeenCalledTimes(4)
    })

    it('looks up the device name and never throws', async () => {
        const send = vi.fn(async () => true)
        const notifier = new Notifier({webhookUrl: 'https://x'}, async () => 'Samsung Galaxy S10', send)
        notifier.notify({type: 'device.absent', serial: 'R58'})
        await vi.waitFor(() => expect(send).toHaveBeenCalled())
        expect(JSON.parse((send.mock.calls[0] as any)[0].body).text).toBe('🔌 Samsung Galaxy S10 (R58) is disconnected')

        const off = new Notifier({}, async () => { throw new Error('no db') }, send)
        expect(off.enabled).toBe(false)
        expect(() => off.notify({type: 'device.absent', serial: 'R58'})).not.toThrow()
    })
})
