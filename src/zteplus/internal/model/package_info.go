package model

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
)

// Version of docs/console-contract that this build serves.
const (
	ContractMajor = 1
	ContractMinor = 2
)

// PackageMarker travels inside the executable, so an update can be checked
// against this router without running it. Keep it in step with the contract
// version above; a test compares the two.
var PackageMarker = `HOMELAB-PACKAGE:{"contract_major":1,"contract_minor":2,"boards":["SR1010","SR1010_P"]}`

const (
	markerPrefixLen = len("HOMELAB-PACKAGE:")
	markerMaxLen    = 1024
)

// PackageInfo is what an update package says about itself.
type PackageInfo struct {
	ContractMajor int      `json:"contract_major"`
	ContractMinor int      `json:"contract_minor"`
	Boards        []string `json:"boards"`

	// From ProductStamp; empty in our builds from before it existed.
	ProductVersion string `json:"-"`
	ProductBuild   string `json:"-"`
	BaseVersion    string `json:"-"`
}

// ReadPackageInfo looks for the markers in an executable. It returns nil for
// packages without one, such as official releases and our earliest builds.
func ReadPackageInfo(r io.Reader) (*PackageInfo, error) {
	prefix, stampPrefix := []byte(PackageMarker)[:markerPrefixLen], []byte(productPrefix)
	var found *PackageInfo
	var stamp [][]byte
	buf := make([]byte, 0, 128<<10)
	for {
		n, err := io.ReadFull(r, buf[len(buf):cap(buf)])
		buf = buf[:len(buf)+n]
		last := errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
		if err != nil && !last {
			return nil, err
		}
		next := max(0, len(buf)-markerMaxLen)
		if last {
			next = len(buf)
		}
		for at := 0; found == nil; {
			i := bytes.Index(buf[at:], prefix)
			if i < 0 || at+i >= next {
				break
			}
			at += i + len(prefix)
			var info PackageInfo
			if json.NewDecoder(bytes.NewReader(buf[at:min(len(buf), at+markerMaxLen)])).Decode(&info) == nil && info.ContractMajor > 0 {
				found = &info
			}
		}
		for at := 0; stamp == nil; {
			i := bytes.Index(buf[at:], stampPrefix)
			if i < 0 || at+i >= next {
				break
			}
			stamp = productStampRE.FindSubmatch(bytes.Clone(buf[at+i : min(len(buf), at+i+markerMaxLen)]))
			at += i + len(stampPrefix)
		}
		if last || found != nil && stamp != nil {
			if found != nil && stamp != nil {
				found.ProductVersion, found.ProductBuild, found.BaseVersion = string(stamp[1]), string(stamp[2]), string(stamp[3])
			}
			return found, nil
		}
		buf = buf[:copy(buf, buf[next:])]
	}
}
