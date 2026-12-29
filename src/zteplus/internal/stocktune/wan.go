package stocktune

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"net"
	"net/netip"
	"slices"
	"strconv"
	"strings"
)

// Registration and projection share one policy. No field is inherited from
// another table, including fields that happen to be harmless on that table.
var projectedCSPFields = map[string][]string{
	"ZlinkUpgradeCfg": {"AutoUpgrade"},
	"WanDetectStatus": {
		"Enable", "InternetStatus", "OnDetecting", "DetectMode", "DetectMethod",
		"DetectV6", "SuccContinueDetectMode", "DetectFirstPtry", "DetectFailPtry",
		"DetectSuccessPtry", "DnsDetectGateWay",
	},
	"WANCIP": {
		"WANCName", "WANCType", "ConnType", "AddressingType", "IPMode", "Enable",
		"IPInterface", "DHCPClient", "EthVlan", "VLANID", "MTU",
	},
	"WANCPPP": {
		"WANCName", "WANCType", "ConnType", "IPMode", "Enable", "IPInterface",
		"EthVlan", "VLANID", "MTU", "ConnectionTrigger", "ConnStatus",
	},
	"FWLevel": {
		"Enable", "Level", "Ipv4Enable", "Ipv4Level", "Ipv6Enable", "Ipv6Level",
		"AntiAttackEnable", "AntiPortScan", "AntiDoSEnable", "SPIEnable",
	},
	"FWDMZ":     {"Enable", "InternalHost", "InternalMacHost", "MacEnable"},
	"FWLEVELSC": {"Enable", "Name", "Protocol", "GuaAddr", "Prefix", "Mac", "PortScope"},
}

// IsProjectedCSPTable reports whether the canonical table uses an explicit
// field projection instead of retaining names of redacted fields.
func IsProjectedCSPTable(table string) bool {
	_, ok := projectedCSPFields[table]
	return ok
}

// Match one exact, unqualified attribute. Substrings such as altname,
// namespaces and ambiguous duplicate attributes must not select a field.
func wanAttr(tag xml.StartElement, key string) (string, bool) {
	var value string
	found := false
	for i := range tag.Attr {
		a := &tag.Attr[i]
		if a.Name.Local != key {
			continue
		}
		if found || a.Name.Space != "" {
			return "", false
		}
		found = true
		value = a.Value
	}
	return value, found
}

// A firmware may put an address literal in an otherwise permitted label.
func addressLiteral(value string) bool {
	value = strings.TrimSpace(value)
	if !strings.ContainsAny(value, ".:-/") {
		return false
	}
	if _, err := netip.ParseAddr(value); err == nil {
		return true
	}
	if _, err := netip.ParsePrefix(value); err == nil {
		return true
	}
	if _, err := netip.ParseAddrPort(value); err == nil {
		return true
	}
	_, err := net.ParseMAC(value)
	return err == nil
}

func projectCSPField(row *CSPRow, tag xml.StartElement, table string) error {
	name, ok := wanAttr(tag, "name")
	if !ok || !slices.Contains(projectedCSPFields[table], name) {
		return nil
	}
	value, ok := wanAttr(tag, "val")
	if table == "ZlinkUpgradeCfg" && (!ok || (value != "0" && value != "1") || row.Fields[name] != "") {
		return errProjectedXML
	}
	if ok && !addressLiteral(value) {
		row.Fields[name] = value
	}
	return nil
}

var errProjectedXML = errors.New("无法解析原厂状态表")

// parseProjectedCSPRows consumes just Tbl/Row/DM or bare Row fragments. Never build
// a raw row, collect rejected names, or return XML/decoder errors to callers.
func parseProjectedCSPRows(raw []byte, table string) ([]CSPRow, error) {
	fields := projectedCSPFields[table]
	if len(fields) == 0 {
		return nil, errProjectedXML
	}
	d := xml.NewDecoder(bytes.NewReader(raw))
	var rows []CSPRow
	var inTable, inRow bool
	for {
		tok, err := d.Token()
		if err == io.EOF {
			if table == "ZlinkUpgradeCfg" && (len(rows) != 1 || rows[0].Fields["AutoUpgrade"] == "") {
				return nil, errProjectedXML
			}
			return rows, nil
		}
		if err != nil {
			return nil, errProjectedXML
		}
		switch tag := tok.(type) {
		case xml.StartElement:
			if tag.Name.Space != "" {
				return nil, errProjectedXML
			}
			switch tag.Name.Local {
			case "Tbl":
				if inTable || inRow {
					return nil, errProjectedXML
				}
				if name, ok := wanAttr(tag, "name"); !ok || name != table {
					return nil, errProjectedXML
				}
				inTable = true
			case "Row":
				if inRow {
					return nil, errProjectedXML
				}
				n := len(rows)
				s, ok := wanAttr(tag, "No")
				if table == "ZlinkUpgradeCfg" && (!inTable || !ok || s != "0" || n != 0) {
					return nil, errProjectedXML
				}
				if ok {
					i, err := strconv.Atoi(s)
					if err != nil || i < 0 {
						return nil, errProjectedXML
					}
					n = i
				}
				rows = append(rows, CSPRow{No: n, Fields: map[string]string{}})
				inRow = true
			default:
				if inRow && tag.Name.Local == "DM" {
					if err := projectCSPField(&rows[len(rows)-1], tag, table); err != nil {
						return nil, err
					}
				}
				if d.Skip() != nil {
					return nil, errProjectedXML
				}
			}
		case xml.EndElement:
			switch tag.Name.Local {
			case "Tbl":
				inTable = false
			case "Row":
				inRow = false
			}
		}
	}
}
