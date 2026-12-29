package app

import (
	"os"
	"testing"

	"zteplus/internal/model"
)

// The upstream tests cover official builds; asHomelabBuild switches to ours.
func TestMain(m *testing.M) {
	model.ProductVersion = ""
	os.Exit(m.Run())
}
