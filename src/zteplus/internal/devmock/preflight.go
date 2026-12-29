package devmock

import (
	"cmp"

	"zteplus/internal/model"
	"zteplus/internal/rpkg"
)

func mockUpdateChecks(version string, need, have int64) []rpkg.Check {
	return []rpkg.Check{
		{ID: "arch", Status: "ok", Message: "arm64 程序，与本机一致"},
		{ID: "model", Status: "unknown", Message: "安装包没有写明适用机型"},
		{ID: "space", Status: "ok", Message: "空间足够", HaveBytes: have, NeedBytes: need},
		{ID: "contract", Status: "warn", Message: "这个安装包不带界面约定，可能是官方版或很早的版本：装上后现在的界面不能使用"},
		{ID: "version", Status: "ok", Message: cmp.Or(model.ProductVersion, model.Version) + " → " + version},
	}
}

// RPKGPreflight reports how an install would go on the mock router.
func (b *SignedRouter) RPKGPreflight(rep *rpkg.Report, size int64, storage string) []rpkg.Check {
	return b.Host.Preflight(rep, size, storage)
}
