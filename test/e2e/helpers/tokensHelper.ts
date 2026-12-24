import playwrightConfig from '../playwright.config'
import { readJson, type AccessTokenResponse, type MockLoginResponse } from './api'

const baseUrl = playwrightConfig?.use?.baseURL

export async function generateAdminToken(): Promise<string> {
    const mockUrl = `${baseUrl}/auth/api/v1/mock`
    const body = {
        name: 'administrator'
        , email: 'administrator@fakedomain.com'
    }

    const mockResponse = await fetch(mockUrl, {
        method: 'POST'
        , headers: {
            'Content-Type': 'application/json',
        }
        , body: JSON.stringify(body)
    })

    if (!mockResponse.ok) {
        throw new Error(`Ошибка запроса mockUrl: статус ${mockResponse.status}`)
    }

    const {jwt} = await readJson<MockLoginResponse>(mockResponse)

    const tokenUrl = `${baseUrl}/api/v1/user/accessTokens?title="tokenTitle"`
    const tokenResponse = await fetch(tokenUrl, {
        method: 'POST'
        , headers: {
            Authorization: `Bearer ${jwt.trim()}`,
        }
    })

    if (!tokenResponse.ok) {
        throw new Error(`Ошибка запроса tokenUrl: статус ${tokenResponse.status}`)
    }

    const respToken = await readJson<AccessTokenResponse>(tokenResponse)

    // The API returns the token object ({id, title, jwt, ...}); the bearer value is its jwt
    const token = respToken.token.jwt
    console.log('Using token =', token.trim())
    return token
}

export async function deleteAllAdminsTokens() {
    const token = await generateAdminToken()
    const tokensResp = await fetch(`${baseUrl}/api/v1/users/administrator@fakedomain.com/accessTokens`, {
        method: 'DELETE'
        , headers: {
            Authorization: `Bearer ${token}`,
        }
    })
    console.log(await tokensResp.json())
}
