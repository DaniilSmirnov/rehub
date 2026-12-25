import type {Response} from 'express'
import type {ApiRequest} from '../../../lib/units/api/types.ts'
import {partial, type DeepPartial} from './partial.ts'

/** A controller request carrying only what the test sets up. */
export const apiRequest = (req: DeepPartial<ApiRequest> = {}): ApiRequest => partial<ApiRequest>(req)

/**
 * Types a stub response as an Express one for the controller, keeping the
 * stub's own members (mocks included) visible to the test's assertions.
 */
export const apiResponse = <T extends object>(stub: T): Response & T => Object.assign(partial<Response>(stub), stub)
