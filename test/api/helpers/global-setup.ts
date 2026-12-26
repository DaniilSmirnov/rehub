import {ADMIN_EMAIL, ADMIN_NAME, baseUrl} from './env.ts'

// Signs the admin in through the mock auth unit; the suites read the JWT from API_ADMIN_TOKEN
export default async function globalSetup() {
    if (process.env.API_ADMIN_TOKEN) {
        return
    }
    const response = await fetch(`${baseUrl}/auth/api/v1/mock`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: ADMIN_NAME, email: ADMIN_EMAIL}),
    })
    if (!response.ok) {
        throw new Error(`Mock sign-in of ${ADMIN_EMAIL} failed: ${response.status} ${await response.text()}`)
    }
    const {jwt} = await response.json() as {jwt?: string}
    if (!jwt) {
        throw new Error('Mock sign-in answered without a jwt')
    }
    process.env.API_ADMIN_TOKEN = jwt
}
