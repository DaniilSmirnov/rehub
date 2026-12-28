// Runs against the built package (npm run build first): a local server stands in for rehub.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {apiBaseUrl, createRehubClient} from '../dist/index.js'

test('apiBaseUrl adds /api/v1 once', () => {
    assert.equal(apiBaseUrl('https://rehub.example.com/'), 'https://rehub.example.com/api/v1')
    assert.equal(apiBaseUrl('https://rehub.example.com/api/v1'), 'https://rehub.example.com/api/v1')
})

test('sends the token and query, parses the answer', async () => {
    const seen: {url?: string, auth?: string} = {}
    const server = createServer((req, res) => {
        seen.url = req.url
        seen.auth = req.headers.authorization
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({success: true, description: 'ok', group: {id: 'g1', devices: []}}))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
        const {port} = server.address() as AddressInfo
        const client = createRehubClient({url: `http://127.0.0.1:${port}`, token: 'T'})
        const {data, error} = await client.GET('/autotests', {
            params: {query: {amount: 2, timeout: 600, run: 'nightly'}},
        })
        assert.equal(error, undefined)
        assert.equal(data?.group?.id, 'g1')
        assert.equal(seen.auth, 'Bearer T')
        assert.match(seen.url ?? '', /^\/api\/v1\/autotests\?/)
        assert.match(seen.url ?? '', /amount=2/)
    }
    finally {
        server.close()
    }
})
