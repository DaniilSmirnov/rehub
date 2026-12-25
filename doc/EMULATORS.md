# Emulator pool

A provider can run Android emulators itself and offer them as ordinary devices. It starts the
listed AVDs, keeps them running, and after every session starts a used emulator again from its
clean state, so each user gets a fresh device. Emulators are cheap to add for scale and for
OS versions you have no hardware for.

```bash
stf provider --emulator-avd pixel_7_api_34 --emulator-avd pixel_7_api_34 --emulator-avd tablet_api_30 ...
```

| Option | Default | |
|---|---|---|
| `--emulator-avd` | none | An AVD to run; repeat it for more emulators, the same AVD several times included |
| `--emulator-binary` | `$ANDROID_HOME/emulator/emulator`, else `emulator` | The emulator binary |
| `--emulator-args` | empty | More arguments for every emulator, e.g. `-gpu swiftshader_indirect -memory 2048` |
| `--emulator-reset-on-release` | `true` | Start an emulator again from a clean state each time a user releases it |

## How it works

- Every emulator runs with `-no-window -no-audio -no-boot-anim -read-only -no-snapshot-save` on
  its own console port: the first on 5554, the next on 5556, and so on. Its ADB serial follows,
  `emulator-5554`, `emulator-5556`, and stays the same across restarts.
- `-read-only` lets several emulators share one AVD, and with `-no-snapshot-save` nothing a user
  does is kept: a new start boots from the AVD's own state (its quick-boot snapshot, if it has one).
- When a user releases an emulator, its device process stops it through the emulator console
  (as `adb emu kill` does), and the provider starts it again. While it boots, the device shows as
  absent, then comes back ready.
- An emulator that exits on its own is started again too, after 1 s, then 2 s, 4 s and so on up to
  a minute while it keeps failing.
- When the provider stops, it stops its emulators.

The other cleanup options still apply between sessions when the reset is off.

## Requirements

- The Android SDK emulator and the system images of the AVDs on the provider host, and the AVDs
  themselves (`avdmanager create avd ...`) for the user that runs the provider.
- Hardware acceleration: KVM on Linux (`/dev/kvm` readable by that user, and passed to the
  container when the provider runs in Docker), Hypervisor.framework on macOS.
- About 2–4 GB of memory and 2 CPU cores per emulator.
- The provider's ADB server must be the one the emulators register with (the default local one).

Snapshot the AVD once in the state you want users to get (`emulator -avd X`, set it up, quit with
saving), so that each reset boots in seconds instead of cold-booting.
