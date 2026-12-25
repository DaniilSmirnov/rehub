package agent

import (
	"context"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
)

// The scrcpy server release the agent runs (resources/scrcpy-release.ts).
const ScrcpyVersion = "5.0.1"

// ABI is what the device can run (support/abi.ts and sdk.ts).
type ABI struct {
	All          []string
	PIE          bool
	SDK          int
	PreviewLevel int
}

func split(list string) []string {
	if list == "" {
		return nil
	}
	return strings.Split(list, ",")
}

func ABIOf(props map[string]string) ABI {
	sdk, _ := strconv.Atoi(props["ro.build.version.sdk"])
	preview, _ := strconv.Atoi(props["ro.build.version.preview_sdk"])
	abi := ABI{PIE: sdk >= 16, SDK: sdk, PreviewLevel: sdk + preview}
	if list := props["ro.product.cpu.abilist"]; list != "" {
		abi.All = split(list)
	} else {
		abi.All = []string{props["ro.product.cpu.abi"]}
		if second := props["ro.product.cpu.abi2"]; second != "" {
			abi.All = append(abi.All, second)
		}
	}
	return abi
}

// Resources are the host files pushed to devices: scrcpy-server from
// vendor/scrcpy and minicap from @devicefarmer/minicap-prebuilt.
type Resources struct {
	// The repository (or image) root holding vendor/ and node_modules/
	Root string
	// Push scrcpy and stream with it (--need-scrcpy)
	Scrcpy bool
}

// Installed are the launchers of what got pushed; an empty one is unavailable.
type Installed struct {
	MinicapBin, MinicapApk string
	ScrcpyJar              string
}

type resource struct {
	src  string
	dest []string
	mode os.FileMode
}

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func (r Resources) minicap(abi ABI) (bin, lib, apk *resource) {
	prebuilt := filepath.Join(r.Root, "node_modules/@devicefarmer/minicap-prebuilt/prebuilt")
	suffix := ""
	if !abi.PIE {
		suffix = "-nopie"
	}
	for _, a := range abi.All {
		if p := filepath.Join(prebuilt, a, "bin", "minicap"+suffix); bin == nil && exists(p) {
			bin = &resource{p, []string{"/data/local/tmp/minicap", "/data/data/com.android.shell/minicap"}, 0o755}
		}
		for _, level := range []int{abi.PreviewLevel, abi.SDK} {
			if p := filepath.Join(prebuilt, a, "lib", fmt.Sprintf("android-%d", level), "minicap.so"); lib == nil && exists(p) {
				lib = &resource{p, []string{"/data/local/tmp/minicap.so", "/data/data/com.android.shell/minicap.so"}, 0o755}
			}
		}
	}
	if p := filepath.Join(prebuilt, "noarch", "minicap.apk"); exists(p) {
		apk = &resource{p, []string{"/data/local/tmp/minicap.apk"}, 0o755}
	}
	return bin, lib, apk
}

// install pushes res and checks it is executable, trying the next
// destination when it is not (a noexec /data/local/tmp).
func install(ctx context.Context, client *adb.Client, res *resource) (string, error) {
	for _, dest := range res.dest {
		client.ShellOutput(ctx, adb.Command("rm", "-f", dest))
		if err := client.PushFile(ctx, res.src, dest, res.mode); err != nil {
			return "", fmt.Errorf("unable to push %s: %w", res.src, err)
		}
		st, err := client.Stat(ctx, dest)
		if err != nil {
			return "", err
		}
		if res.mode&0o100 == 0 || st.Mode&0o100 != 0 {
			return dest, nil
		}
	}
	return "", fmt.Errorf("%s is not executable on the device", path.Base(res.src))
}

// Install stops a running minicap and pushes the screen tools.
func (r Resources) Install(ctx context.Context, client *adb.Client, abi ABI) (Installed, error) {
	var out Installed
	client.ShellOutput(ctx, "kill $(pidof minicap) 2>/dev/null")
	bin, lib, apk := r.minicap(abi)
	apkLauncher := ""
	if apk != nil {
		dest, err := install(ctx, client, apk)
		if err != nil {
			return out, err
		}
		apkLauncher = "CLASSPATH=" + dest + " app_process /system/bin io.devicefarmer.minicap.Main"
	}
	binLauncher := ""
	if bin != nil && lib != nil {
		binDest, err := install(ctx, client, bin)
		if err != nil {
			return out, err
		}
		libDest, err := install(ctx, client, lib)
		if err != nil {
			return out, err
		}
		binLauncher = "LD_LIBRARY_PATH=" + path.Dir(libDest) + " exec " + binDest
	}
	if abi.SDK >= 23 {
		// The apk captures as webp there, whatever the grabber
		binLauncher = apkLauncher
	}
	out.MinicapBin, out.MinicapApk = binLauncher, apkLauncher
	if out.MinicapBin == "" && out.MinicapApk == "" {
		return out, fmt.Errorf("no minicap for ABIs %v, SDK %d under %s", abi.All, abi.SDK, r.Root)
	}

	if r.Scrcpy {
		src := filepath.Join(r.Root, "vendor/scrcpy", "scrcpy-server-v"+ScrcpyVersion)
		dest := "/data/local/tmp/devicehub-scrcpy-server-" + ScrcpyVersion + ".jar"
		if !exists(src) {
			// Like Node: stream with minicap instead
			return out, nil
		}
		if err := client.PushFile(ctx, src, dest, 0o644); err == nil {
			out.ScrcpyJar = dest
		}
	}
	return out, nil
}
