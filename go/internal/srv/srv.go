// Package srv resolves srv+ endpoints the way lib/util/srv does:
// srv+tcp://name becomes tcp://target:port for each SRV record of name, by
// priority and then weighted at random (net.LookupSRV already orders them so).
package srv

import (
	"context"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
)

// Resolver looks up SRV records; net.DefaultResolver in production.
type Resolver interface {
	LookupSRV(ctx context.Context, service, proto, name string) (string, []*net.SRV, error)
}

// Resolve returns the URLs endpoint stands for: itself unless it is srv+.
func Resolve(ctx context.Context, r Resolver, endpoint string) ([]string, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme == "" {
		return nil, fmt.Errorf("must include protocol in %q", endpoint)
	}
	scheme, ok := strings.CutPrefix(u.Scheme, "srv+")
	if !ok {
		return []string{endpoint}, nil
	}
	_, records, err := r.LookupSRV(ctx, "", "", u.Hostname())
	if err != nil {
		return nil, err
	}
	var out []string
	for _, rec := range records {
		resolved := *u
		resolved.Scheme = scheme
		resolved.Host = net.JoinHostPort(strings.TrimSuffix(rec.Target, "."), strconv.Itoa(int(rec.Port)))
		out = append(out, resolved.String())
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no SRV records for %s", u.Hostname())
	}
	return out, nil
}

// First resolves every endpoint and returns the first URL: all devices of a
// provider connect to the same processor, as in lib/units/provider.
func First(ctx context.Context, r Resolver, endpoints []string) (string, error) {
	var lastErr error
	for _, endpoint := range endpoints {
		urls, err := Resolve(ctx, r, endpoint)
		if err != nil {
			lastErr = err
			continue
		}
		return urls[0], nil
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("no endpoints")
	}
	return "", lastErr
}
