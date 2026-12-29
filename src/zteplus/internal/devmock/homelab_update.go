package devmock

import (
	"cmp"
	"errors"
	"strings"

	"zteplus/internal/config"
	"zteplus/internal/model"
)

var errNoUpdateSource = errors.New("未设置更新源，只支持手动上传安装包")

// noUpdateSourceLocked mirrors app: our builds do not know the official source.
func (b *Backend) noUpdateSourceLocked(asked string) bool {
	source := strings.TrimSpace(cmp.Or(asked, b.cfg.Update.ManifestURL))
	return model.OwnBuild() && (source == "" || config.IsOfficialUpdateURL(source))
}
