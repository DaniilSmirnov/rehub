export const METADATA_REQUIRES_CONNECTION = 'requiresDeviceConnection'

export const deviceConnectionRequired =
  () =>
  (target: object): void => {
    Reflect.defineMetadata(METADATA_REQUIRES_CONNECTION, true, target)
  }
