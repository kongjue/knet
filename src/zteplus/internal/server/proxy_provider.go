package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"

	"zteplus/internal/rpkghost"
)

const (
	proxyCapability  = "proxy"
	adapterKNetProxy = "knet-proxy/1"
	adapterZTEClash  = "zteclash/1"
)

// proxyAdapter is everything the console asks a proxy plugin. One adapter
// covers one data format; plugins name theirs with "provides".
type proxyAdapter interface {
	// latency lists how long the sites opened through the proxy took.
	latency(context.Context) map[string]lineProbe
	// enabled reads the plugin's own pause switch; known is false without an answer.
	enabled(context.Context) (on, known bool)
	// rule evaluates offline where a client's connection would go.
	rule(ctx context.Context, client, host string, port int) (proxyRule, bool)
	// node tests one outbound against the plugin's own test address.
	node(ctx context.Context, name string) (ms int, result nodeResult)
}

type proxyRule struct{ Target, Outbound string }

type nodeResult int

const (
	nodeUnknown nodeResult = iota
	nodeOK
	nodeFailed
)

// proxyProvider is an installed plugin that offers a proxy. The embedded
// adapter is nil when its data format is unknown here.
type proxyProvider struct {
	proxyAdapter
	item    rpkghost.Item
	adapter string
}

// builtinAdapters covers releases from before "provides" existed.
var builtinAdapters = map[string]string{
	"knet-proxy": adapterKNetProxy,
	"zteclash":   adapterZTEClash,
}

func proxyAdapterName(item rpkghost.Item) (string, bool) {
	for _, p := range item.Manifest.Provides {
		if p.Capability == proxyCapability {
			return p.Adapter, true
		}
	}
	name, ok := builtinAdapters[item.ID]
	return name, ok
}

func proxyProviders(b rpkgBackend, inv rpkghost.Inventory) []proxyProvider {
	var out []proxyProvider
	for _, item := range inv.Items {
		name, ok := proxyAdapterName(item)
		if !ok {
			continue
		}
		p := proxyProvider{item: item, adapter: name}
		if name == adapterKNetProxy || name == adapterZTEClash {
			p.proxyAdapter = zteclashAPI{b, item.ID}
		}
		out = append(out, p)
	}
	return out
}

// activeProxy picks the provider to ask: the one taking over traffic, else a
// running one, else the first whose format is known.
func activeProxy(list []proxyProvider) (proxyProvider, bool) {
	var best proxyProvider
	score := 0
	for _, p := range list {
		if p.proxyAdapter == nil {
			continue
		}
		n := 1
		if p.item.Running {
			n = 2
			if p.item.NetworkStatus.RedirectActive {
				n = 3
			}
		}
		if n > score {
			best, score = p, n
		}
	}
	return best, score > 0
}

// zteclashAPI speaks the zteclash/1 format.
type zteclashAPI struct {
	b  rpkgBackend
	id string
}

// call returns the plugin's status code, 0 when there was no usable answer.
func (z zteclashAPI) call(ctx context.Context, path string, payload, out any) int {
	method := http.MethodGet
	var body []byte
	if payload != nil {
		method = http.MethodPost
		body, _ = json.Marshal(payload)
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://127.0.0.1/"+path, bytes.NewReader(body))
	if err != nil {
		return 0
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	var res replyBuffer
	z.b.RPKGServeUI(&res, req, z.id, path)
	if res.code == http.StatusOK && json.Unmarshal(res.body.Bytes(), out) != nil {
		return 0
	}
	return res.code
}

func (z zteclashAPI) latency(ctx context.Context) map[string]lineProbe {
	var raw json.RawMessage
	code := z.call(ctx, "api/latency", nil, &raw)
	return proxyProbes(code, raw)
}

func (z zteclashAPI) enabled(ctx context.Context) (on, known bool) {
	var got struct {
		Enabled *bool `json:"enabled"`
	}
	if z.call(ctx, "api/overview", nil, &got) != http.StatusOK || got.Enabled == nil {
		return false, false
	}
	return *got.Enabled, true
}

// rule sends a hostname for offline evaluation only.
func (z zteclashAPI) rule(ctx context.Context, client, host string, port int) (proxyRule, bool) {
	var got proxyRule
	code := z.call(ctx, "api/rules/check", map[string]any{"client": client, "target": host, "port": port}, &got)
	return got, code == http.StatusOK && got.Target != ""
}

// node never passes the user's address on: the plugin has its own test endpoint.
func (z zteclashAPI) node(ctx context.Context, name string) (int, nodeResult) {
	var got struct {
		MS *int `json:"millis"`
	}
	switch code := z.call(ctx, "api/nodes/probe", map[string]string{"name": name}, &got); {
	case code == http.StatusOK && got.MS != nil:
		return *got.MS, nodeOK
	case code == http.StatusBadRequest:
		return 0, nodeFailed
	}
	return 0, nodeUnknown
}

// proxyProbes reads the plugin's answer; nothing when it is stopped or too old to know.
func proxyProbes(code int, body []byte) map[string]lineProbe {
	var got struct {
		Sites []struct {
			ID  string  `json:"id"`
			Via string  `json:"via"`
			OK  bool    `json:"ok"`
			Ms  float64 `json:"ms"`
		} `json:"sites"`
	}
	if code != http.StatusOK || json.Unmarshal(body, &got) != nil {
		return nil
	}
	out := map[string]lineProbe{}
	for _, p := range got.Sites {
		if p.Via != "" {
			out[p.ID] = lineProbe{LatencyMs: p.Ms, Lost: !p.OK, Via: p.Via}
		}
	}
	return out
}

// replyBuffer holds a small plugin answer.
type replyBuffer struct {
	head http.Header
	code int
	body bytes.Buffer
}

func (b *replyBuffer) Header() http.Header {
	if b.head == nil {
		b.head = http.Header{}
	}
	return b.head
}

func (b *replyBuffer) WriteHeader(code int) {
	if b.code == 0 {
		b.code = code
	}
}

func (b *replyBuffer) Write(p []byte) (int, error) {
	b.WriteHeader(http.StatusOK)
	if b.body.Len()+len(p) > 64<<10 {
		return 0, io.ErrShortBuffer
	}
	return b.body.Write(p)
}
