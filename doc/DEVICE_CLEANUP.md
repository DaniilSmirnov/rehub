# Device cleanup after a session

When a user releases an Android device, the device unit puts it back in shape for the next one.
Everything here is set on the provider (or `stf local`) and applies to all its devices; each option
can also be set as a `DH_` environment variable.

| Option | Default | What it does |
|---|---|---|
| `--cleanup` / `--no-cleanup` | on | Uninstalls the apps installed during the session |
| `--cleanup-folder <dir>...` | none | Empties these folders, e.g. `/sdcard/Download /sdcard/DCIM`. System folders are refused |
| `--cleanup-clear-packages <pkg>...` | none | Clears the data of these apps (`pm clear`), e.g. `com.android.chrome` to drop history, cookies and logins. System packages are refused |
| `--cleanup-reset-settings` | off | Sets font size, window/transition/animator scales back to 1 and turns auto-rotation on |
| `--cleanup-disable-bluetooth` | off | Turns Bluetooth off |
| `--cleanup-bluetooth-bonds` | off | Forgets paired Bluetooth devices |
| `--cleanup-reboot-every <n>` | 0 (never) | Reboots the device after every n-th session, after the other steps. The count starts again when the device unit restarts |

Example for a shared manual-testing farm:

```bash
stf provider ... \
  --cleanup-folder /sdcard/Download /sdcard/DCIM /sdcard/Pictures \
  --cleanup-clear-packages com.android.chrome \
  --cleanup-reset-settings \
  --cleanup-reboot-every 20
```

`stf local` does not have the new options yet; set them on the provider.
