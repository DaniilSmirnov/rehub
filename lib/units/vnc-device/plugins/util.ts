export function keyNameToX11KeyCode(keyName: string|Iterable<string>|ArrayLike<string>) {
    // Mapping stored in https://datatracker.ietf.org/doc/html/rfc6143#section-7.5.4
    const keyCodeMap: Record<string, number> = {
        backspace: 0xff08,
        tab: 0xff09,
        enter: 0xff0d,
        escape: 0xff1b,
        insert: 0xff63,
        delete: 0xffff,
        home: 0xff50,
        end: 0xff57,
        pageup: 0xff55,
        pagedown: 0xff56,
        dpad_left: 0xff51,
        dpad_up: 0xff52,
        dpad_right: 0xff53,
        dpad_down: 0xff54,
        f1: 0xffbe,
        f2: 0xffbf,
        f3: 0xffc0,
        f4: 0xffc1,
        f5: 0xffc2,
        f6: 0xffc3,
        f7: 0xffc4,
        f8: 0xffc5,
        f9: 0xffc6,
        f10: 0xffc7,
        f11: 0xffc8,
        f12: 0xffc9,
        shiftleft: 0xffe1,
        shiftright: 0xffe2,
        controlleft: 0xffe3,
        controlright: 0xffe4,
        metaleft: 0xffe7,
        metaright: 0xffe8,
        altleft: 0xffe9,
        altright: 0xffea
    }

    const aliases: Record<string, string> = {
        del: 'backspace', forward_del: 'delete', page_up: 'pageup', page_down: 'pagedown',
        move_home: 'home', move_end: 'end', shift_left: 'shiftleft', shift_right: 'shiftright',
        ctrl_left: 'controlleft', ctrl_right: 'controlright', alt_left: 'altleft',
        alt_right: 'altright', meta_left: 'superleft', meta_right: 'superright',
        caps_lock: 'capslock', num_lock: 'numlock'
    }
    const extra: Record<string, number> = {capslock: 0xffe5, numlock: 0xff7f, menu: 0xff67,
        superleft: 0xffeb, superright: 0xffec, space: 0x20}
    if (typeof keyName !== 'string') {
        return null
    }
    const name = aliases[keyName.toLowerCase()] || keyName.toLowerCase()
    return keyCodeMap[name] || extra[name] ||
        (Array.from(keyName).length === 1 ? characterKeysym(keyName) : null)
}
export default keyNameToX11KeyCode

export function characterKeysym(char: string) {
    if (char === '\n' || char === '\r') {
        return 0xff0d
    }
    if (char === '\t') {
        return 0xff09
    }
    const code = char.codePointAt(0)
    if (code === undefined) {
        throw new Error('Expected a character')
    }
    return code <= 0xff ? code : 0x01000000 | code
}
