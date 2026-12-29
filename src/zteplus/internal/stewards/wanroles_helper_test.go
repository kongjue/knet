package stewards

import "zteplus/internal/dualwan"

func dualwanRuntime(main, second string) dualwan.StockRuntime {
	return dualwan.StockRuntime{Main: "DEV.IP.IF4", Second: "DEV.IP.IF3", MainIface: main, SecondIface: second}
}

func dualwanParse(t interface{ Fatal(...any) }) dualwan.StockRuntime {
	rt := dualwan.ParseStockRuntime("MainWanLink      : [1] [DEV.IP.IF4]\nSecWanLink]      : [1] [DEV.IP.IF3]\n",
		"IF_ID: DEV.IP.IF3\nIFName: nbif0\nLOW: DEV.ETH.LINK3\nIF_ID: DEV.IP.IF4\nIFName: ppp0\nLOW: DEV.PPP.IF1\n")
	if rt.MainIface != "ppp0" || rt.SecondIface != "nbif0" {
		t.Fatal(rt)
	}
	return rt
}
