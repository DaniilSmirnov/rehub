import {describe, expect, it} from 'vitest'
import {batteryProblem, evaluateBattery, type Quarantine} from '../../../lib/util/device-health.js'

const policy = {minBattery: 10, maxTemp: 50}
const battery = (percent: number, temp = 30, health = 'good') => ({level: percent, scale: 100, temp, health})
const auto: Quarantine = {reason: 'low', since: new Date(0), manual: false}
const manual: Quarantine = {reason: 'broken screen', since: new Date(0), manual: true, by: 'admin@x'}

describe('device health', () => {
    it('finds a low, hot or failing battery', () => {
        expect(batteryProblem(battery(50), policy)).toBeNull()
        expect(batteryProblem(battery(9), policy)).toBe('battery level 9% is below 10%')
        expect(batteryProblem(battery(50, 51), policy)).toBe('battery temperature 51°C is above 50°C')
        expect(batteryProblem(battery(50, 30, 'dead'), policy)).toBe('battery health: dead')
        expect(batteryProblem({level: 4, scale: 50, temp: 30}, policy)).toBe('battery level 8% is below 10%')
    })

    it('turns a rule off at 0', () => {
        expect(batteryProblem(battery(1, 90), {minBattery: 0, maxTemp: 0})).toBeNull()
    })

    it('quarantines a healthy-listed device that breaks a rule', () => {
        expect(evaluateBattery(battery(5), null, policy)).toEqual({action: 'quarantine', reason: 'battery level 5% is below 10%'})
        expect(evaluateBattery(battery(50), null, policy)).toBeNull()
    })

    it('releases only well clear of the limits', () => {
        expect(evaluateBattery(battery(15), auto, policy)).toBeNull()
        expect(evaluateBattery(battery(20), auto, policy)).toEqual({action: 'release'})
        expect(evaluateBattery(battery(80, 47), auto, policy)).toBeNull()
        expect(evaluateBattery(battery(80, 45), auto, policy)).toEqual({action: 'release'})
    })

    it('never touches a quarantine set by hand', () => {
        expect(evaluateBattery(battery(100), manual, policy)).toBeNull()
        expect(evaluateBattery(battery(1), manual, policy)).toBeNull()
    })
})
