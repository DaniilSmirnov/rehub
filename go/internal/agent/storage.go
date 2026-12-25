package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
)

// Storage is the storage unit as devices use it (base-device/support/storage.ts).
type Storage struct {
	URL    string
	Serial string
	Client *http.Client
}

func (s *Storage) client() *http.Client {
	if s.Client != nil {
		return s.Client
	}
	return http.DefaultClient
}

func (s *Storage) resolve(ref string) (*url.URL, *url.URL, error) {
	base, err := url.Parse(s.URL)
	if err != nil {
		return nil, nil, err
	}
	target, err := base.Parse(ref)
	return base, target, err
}

// Get downloads href. The user's JWT goes only to the storage unit itself,
// never to an external URL.
func (s *Storage) Get(ctx context.Context, href, channel, jwt string) (io.ReadCloser, int64, error) {
	base, target, err := s.resolve(href)
	if err != nil {
		return nil, 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, 0, err
	}
	if target.Scheme == base.Scheme && target.Host == base.Host {
		req.Header.Set("channel", channel)
		req.Header.Set("Authorization", "Bearer "+jwt)
		req.Header.Set("device", s.Serial)
	}
	res, err := s.client().Do(req)
	if err != nil {
		return nil, 0, err
	}
	if res.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		res.Body.Close()
		return nil, 0, fmt.Errorf("could not download file: status %d, %s", res.StatusCode, body)
	}
	return res.Body, res.ContentLength, nil
}

// Store uploads data as a file of kind ("blob", "image"…) and returns the
// stored file as the storage unit describes it ({href, …}).
func (s *Storage) Store(ctx context.Context, kind, filename, contentType string, data io.Reader, jwt string) (map[string]any, error) {
	_, target, err := s.resolve("s/upload/" + kind)
	if err != nil {
		return nil, err
	}
	pr, pw := io.Pipe()
	form := multipart.NewWriter(pw)
	go func() {
		header := make(map[string][]string)
		header["Content-Disposition"] = []string{fmt.Sprintf(`form-data; name="file"; filename=%q`, filename)}
		header["Content-Type"] = []string{contentType}
		part, err := form.CreatePart(header)
		if err == nil {
			_, err = io.Copy(part, data)
		}
		if err == nil {
			err = form.Close()
		}
		pw.CloseWithError(err)
	}()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target.String(), pr)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("internal", "Internal "+jwt)
	res, err := s.client().Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusCreated {
		return nil, fmt.Errorf("upload to %s failed: HTTP %d", target, res.StatusCode)
	}
	var result struct {
		Resources struct {
			File map[string]any `json:"file"`
		} `json:"resources"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return nil, err
	}
	return result.Resources.File, nil
}
