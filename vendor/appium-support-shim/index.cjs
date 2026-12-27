'use strict'

// appium-sdb (Tizen) needs only logger.getLogger() and system.isWindows()
// from appium-support. The real package pulls jimp, file-type and an old uuid
// with known advisories, so rehub replaces it with this file through
// package.json "overrides".

const util = require('node:util')

const LEVELS = ['debug', 'info', 'warn', 'error']

const debugEnabled = (prefix) => {
  const filter = process.env.DEBUG || ''
  return filter.split(/[\s,]+/).some((part) => part === '*' || part.toLowerCase() === prefix.toLowerCase())
}

function getLogger(prefix = 'appium') {
  const write = (level, args) => {
    if (level === 'debug' && !debugEnabled(prefix)) {
      return
    }
    const line = `[${prefix}] ${util.format(...args)}`
    if (level === 'error' || level === 'warn') {
      console.error(line)
    } else {
      console.log(line)
    }
  }

  const log = {}
  for (const level of LEVELS) {
    log[level] = (...args) => write(level, args)
  }
  log.errorAndThrow = (err) => {
    const error = err instanceof Error ? err : new Error(String(err))
    write('error', [error.message])
    throw error
  }

  return log
}

const system = {
  isWindows: () => process.platform === 'win32',
  isMac: () => process.platform === 'darwin',
  isLinux: () => process.platform === 'linux',
}

const logger = { getLogger }

module.exports = { logger, system, default: { logger, system } }
