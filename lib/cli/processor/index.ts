import os from 'os'
import type {Argv} from 'yargs'
import processor from '../../units/processor/index.js'
import type { CommandArguments } from '../types.js'
import {DEFAULT_HEALTH_POLICY} from '../../util/device-health.js'
import {NOTIFY_EVENTS} from '../../util/notify.js'
export const command = 'processor [name]'
export const describe = 'Start a processor unit.'
export const builder = function(yargs: Argv) {
    return yargs
        .env('DH')
        .strict()
        .option('connect-proxy', {
            alias: 'p',
            describe: 'Proxy ZeroMQ DEALER endpoint to connect to.',
            type: 'string',
            array: true,
            demandOption: true
        })
        .option('bind-router', {
            alias: 'r',
            describe: 'The address to bind the device-facing ZeroMQ ROUTER endpoint to.',
            type: 'string',
            default: 'tcp://*:7160'
        })
        .option('name', {
            describe: 'An easily identifiable name for log output and the DEALER routing id.',
            type: 'string',
            default: os.hostname()
        })
        .option('heartbeat-timeout', {
            describe: 'How long to wait for a heartbeat (in milliseconds) until marking a device absent.',
            type: 'number',
            default: 30000
        })
        .option('public-ip', {
            alias: 'pi',
            describe: 'Defined public ip for stf',
            type: 'string',
            default: 'localhost'
        })
        .option('auto-restore-owner', {
            describe: 'Keep a device for the same user whenever it disappears while in use ' +
            '(for example, to reboot), and hand it back when it returns within two minutes. ' +
            'Off by default: a device that disappears is released. Set it the same way on ' +
            'every processor.',
            type: 'boolean',
            default: false
        })
        .option('quarantine-min-battery', {
            describe: 'Take a device out of automatic selection (/autotests, booking by amount) while its ' +
            'battery is below this percent; it returns at 10 points above. 0 turns the rule off.',
            type: 'number',
            default: DEFAULT_HEALTH_POLICY.minBattery
        })
        .option('quarantine-max-temp', {
            describe: 'Take a device out of automatic selection while its battery is hotter than this ' +
            '(degrees Celsius); it returns at 5 degrees below. 0 turns the rule off.',
            type: 'number',
            default: DEFAULT_HEALTH_POLICY.maxTemp
        })
        .option('notify-webhook-url', {
            describe: 'POST a JSON event to this URL on device events (quarantine, disconnect).',
            type: 'string'
        })
        .option('notify-webhook-secret', {
            describe: 'Sign webhook bodies with HMAC-SHA256 using this secret (X-Rehub-Signature header).',
            type: 'string'
        })
        .option('notify-slack-webhook-url', {
            describe: 'Slack incoming webhook URL for device events.',
            type: 'string'
        })
        .option('notify-telegram-bot-token', {
            describe: 'Telegram bot token for device events; needs --notify-telegram-chat-id.',
            type: 'string'
        })
        .option('notify-telegram-chat-id', {
            describe: 'Telegram chat to send device events to.',
            type: 'string'
        })
        .option('notify-events', {
            describe: `Only send these events (default: all): ${NOTIFY_EVENTS.join(', ')}.`,
            type: 'string',
            array: true
        })
        .option('notify-public-url', {
            describe: 'Public address of the UI, for links in notifications (e.g. https://rehub.example.org).',
            type: 'string'
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `DH_PROCESSOR_` (e.g. ' +
        '`DH_PROCESSOR_CONNECT_PROXY`).')
}
export const handler = async function(argv: CommandArguments<typeof builder>): Promise<void> {
    await processor({
        name: argv.name,
        endpoints: {
            proxy: argv.connectProxy,
            deviceRouter: argv.bindRouter,
        },
        heartbeatTimeout: argv.heartbeatTimeout,
        publicIp: argv.publicIp,
        autoRestoreOwner: argv.autoRestoreOwner,
        health: {
            minBattery: argv.quarantineMinBattery,
            maxTemp: argv.quarantineMaxTemp
        },
        notify: {
            webhookUrl: argv.notifyWebhookUrl,
            webhookSecret: argv.notifyWebhookSecret,
            slackWebhookUrl: argv.notifySlackWebhookUrl,
            telegramBotToken: argv.notifyTelegramBotToken,
            telegramChatId: argv.notifyTelegramChatId,
            // DH_NOTIFY_EVENTS comes in as one comma-separated string
            events: (argv.notifyEvents ?? []).flatMap(value => String(value).split(',')).map((value: string) => value.trim()).filter(Boolean),
            publicUrl: argv.notifyPublicUrl
        }
    })
}
