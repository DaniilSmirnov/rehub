/** Keep known properties typed while retaining the legacy null prototype. */
export const createDictionary = <T extends object>(properties: T): T => Object.assign(Object.create(null), properties)
