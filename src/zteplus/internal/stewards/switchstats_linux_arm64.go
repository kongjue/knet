package stewards

import (
	"syscall"
	"unsafe"

	"zteplus/internal/util"
)

// The vendor ioctl multiplexes unrelated commands. Never try a command ID on
// an unknown ABI. Match the stock client that defines this read-only request
// once at startup. Other builds can still use their own switchtst.
func nativeSwitchReader() portReader {
	var dev syscall.Stat_t
	if syscall.Lstat("/dev/switch_dev", &dev) != nil || dev.Mode&syscall.S_IFMT != syscall.S_IFCHR || dev.Rdev != 104<<8 {
		return nil
	}
	sum, err := util.SHA256File("/bin/switchtst")
	if err != nil || !isVerifiedSwitchtstSHA256(sum) {
		return nil
	}
	return readSwitchPort
}

// switchtst -gpstatics, Statistics1 only. The stock request is 0x4a8 bytes
// on this ABI. inbytes and outbytes are 64-bit fields at offsets 16 and 112.
type switchPortStats struct {
	Command uint32
	_       uint32
	Port    uint32
	_       uint32
	In      uint64
	_       [11]uint64
	Out     uint64
	_       [134]uint64
}

func readSwitchPort(port byte) (netCounters, bool) {
	fd, err := syscall.Open("/dev/switch_dev", syscall.O_RDONLY|syscall.O_CLOEXEC|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return netCounters{}, false
	}
	defer syscall.Close(fd)
	q := switchPortStats{Command: 56, Port: uint32(port)}
	rc, _, errno := syscall.Syscall(syscall.SYS_IOCTL, uintptr(fd), 0, uintptr(unsafe.Pointer(&q)))
	if errno != 0 || rc != 0 || q.Port != uint32(port) {
		return netCounters{}, false
	}
	return netCounters{Rx: q.In, Tx: q.Out}, true
}
