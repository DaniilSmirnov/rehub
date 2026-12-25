// Package keys maps the key names the UI sends to Android key codes
// (lib/util/keyutil.ts).
package keys

import (
	"fmt"
	"strings"
)

// Named is the key code of name ("home", "enter", "a"…).
func Named(name string) (int32, error) {
	code, ok := codes["KEYCODE_"+strings.ToUpper(name)]
	if !ok {
		return 0, fmt.Errorf("unknown key %q", name)
	}
	return code, nil
}
