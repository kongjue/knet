//go:build !linux || !arm64

package stewards

func nativeSwitchReader() portReader { return nil }
