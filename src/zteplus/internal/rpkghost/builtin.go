package rpkghost

import "errors"

// BuiltinPlugin is the stand-alone dual-WAN plugin whose engine is now part of
// the panel. Both drive the same firewall chains, so the host never starts it.
// Its record, including autostart, is kept: a stock panel starts it as before.
const BuiltinPlugin = "dualwan-ipv6"

// ErrBuiltin rejects starting a plugin the panel has replaced.
var ErrBuiltin = errors.New("双 WAN 已内置到面板，独立插件无需启动")
