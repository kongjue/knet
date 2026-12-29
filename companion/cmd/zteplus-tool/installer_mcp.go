package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"os/exec"
)

// A separate bootstrap service works before a router or token exists.
// It cannot call the router, supply credentials, or accept installation flags.
func openInstaller() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exe, "assist")
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func serveInstaller(in io.Reader, out io.Writer, open func() error) error {
	type obj = map[string]any
	const name = "knet_open_installer"
	enc := json.NewEncoder(out)
	s := bufio.NewScanner(in)
	opened := false
	for s.Scan() {
		var req struct {
			JSONRPC string
			ID      json.RawMessage
			Method  string
			Params  json.RawMessage
		}
		resp := obj{"jsonrpc": "2.0", "id": nil}
		fail := func(code int, msg string) { resp["error"] = obj{"code": code, "message": msg} }
		if !json.Valid(s.Bytes()) {
			fail(-32700, "Parse error")
		} else if json.Unmarshal(s.Bytes(), &req) != nil || req.JSONRPC != "2.0" || req.Method == "" {
			fail(-32600, "Invalid request")
		} else {
			if len(req.ID) == 0 {
				continue
			}
			var id any
			_ = json.Unmarshal(req.ID, &id)
			switch id.(type) {
			case string, float64:
				resp["id"] = req.ID
			default:
				fail(-32600, "Invalid request ID")
				if err := enc.Encode(resp); err != nil {
					return err
				}
				continue
			}
			switch req.Method {
			case "initialize":
				var p struct{ ProtocolVersion string }
				_ = json.Unmarshal(req.Params, &p)
				switch p.ProtocolVersion {
				case "2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25":
				default:
					p.ProtocolVersion = "2025-06-18"
				}
				resp["result"] = obj{"protocolVersion": p.ProtocolVersion, "capabilities": obj{"tools": obj{}}, "serverInfo": obj{"name": "knet-installer", "version": effectiveVersion()}}
			case "ping":
				resp["result"] = obj{}
			case "tools/list":
				resp["result"] = obj{"tools": []obj{{"name": name, "description": "打开本机 KNet 安装向导。由用户输入密码、核对备份和确认写入。打开窗口不代表安装成功。", "inputSchema": obj{"type": "object", "properties": obj{}, "additionalProperties": false}}}}
			case "tools/call":
				var p struct {
					Name      string
					Arguments obj
					Meta      obj `json:"_meta"`
				}
				dec := json.NewDecoder(bytes.NewReader(req.Params))
				dec.DisallowUnknownFields()
				if dec.Decode(&p) != nil || p.Name != name || len(p.Arguments) != 0 {
					fail(-32602, "仅支持无参数的 knet_open_installer")
					break
				}
				msg := "本次会话已请求打开向导，请在本机查看进度。"
				if !opened {
					if open() != nil {
						msg = "启动失败，请在本机打开 KNet 工具箱。"
					} else {
						opened = true
						msg = "已启动 KNet 安装向导。请在本机窗口确认设备、输入密码并核对安装计划。尚未确认安装结果。"
					}
				}
				resp["result"] = obj{"isError": !opened, "content": []obj{{"type": "text", "text": msg}}}
			default:
				fail(-32601, "Method not found")
			}
		}
		if err := enc.Encode(resp); err != nil {
			return err
		}
	}
	return s.Err()
}
