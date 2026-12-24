import { v4 as uuidv4 } from 'uuid'

/** IDs stored in MongoDB and sent over the API use UUIDs without separators. */
export const compactId = (): string => uuidv4().replace(/-/g, '')
export const tokenId = (): string => compactId() + compactId()
