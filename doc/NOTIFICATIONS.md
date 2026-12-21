# Notifications

The processor can tell a chat or any HTTP endpoint when something happens to a device.

| Event | When |
|---|---|
| `device.quarantined` | a device was taken out of automatic selection: low, hot or failing battery (see [DEVICE_HEALTH.md](DEVICE_HEALTH.md)) |
| `device.quarantine_lifted` | it came back |
| `device.lost_in_use` | a device disconnected while someone was using it |
| `device.absent` | a device disconnected (heartbeat lost or unplugged) |

## Channels

Set them on the processor (options, or `DH_` environment variables):

```bash
# Slack: an incoming webhook
DH_NOTIFY_SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
# Telegram: a bot and the chat it posts to
DH_NOTIFY_TELEGRAM_BOT_TOKEN=123456:ABC...
DH_NOTIFY_TELEGRAM_CHAT_ID=-1001234567890
# Any HTTP endpoint
DH_NOTIFY_WEBHOOK_URL=https://ci.example.org/rehub-events
DH_NOTIFY_WEBHOOK_SECRET=change-me
# Optional
DH_NOTIFY_EVENTS=device.quarantined,device.lost_in_use   # default: all
DH_NOTIFY_PUBLIC_URL=https://rehub.example.org           # adds a link to the device
```

## Generic webhook

`POST` with a JSON body:

```json
{
  "id": "0b6f…",
  "type": "device.quarantined",
  "timestamp": "2026-12-21T10:00:00.000Z",
  "text": "⚠️ Google Pixel 8 (R58M123) is in quarantine and will not be given to autotests: battery level 5% is below 10%",
  "link": "https://rehub.example.org/#/control/R58M123",
  "event": {"type": "device.quarantined", "serial": "R58M123", "device": "Google Pixel 8", "reason": "battery level 5% is below 10%"}
}
```

Headers: `X-Rehub-Event` (the type), `X-Rehub-Event-Id` (the same on every retry, to drop duplicates)
and, with a secret, `X-Rehub-Signature: sha256=<hex>`, the HMAC-SHA256 of the raw body:

```python
import hmac, hashlib
expected = 'sha256=' + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
assert hmac.compare_digest(expected, request.headers['X-Rehub-Signature'])
```

Delivery is best effort: up to 3 retries (after 1, 5 and 15 s) on network errors, `429` and `5xx`;
other `4xx` answers are not retried. Nothing is stored, so an event sent while every channel is
down is lost.
