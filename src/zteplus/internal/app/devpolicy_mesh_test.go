package app

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/server"
	"zteplus/internal/stewards"
)

// Only the stock mesh view knows which devices are sub-routers.
func TestDevicePolicyProtectsSubRouters(t *testing.T) {
	a, _ := newDecoupleApp(t)
	const mac = "02:00:00:00:00:07"
	known := true
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Known: &known}); err != nil {
		t.Fatal(err)
	}
	a.mesh = stewards.NewMeshDataObserver(func(context.Context) stewards.MeshSnapshotResult {
		return stewards.MeshSnapshotResult{
			Topology:    &model.MeshTopology{},
			ClientLinks: map[string]stewards.DeviceLinkMeta{mac: {IsMeshNode: true}},
		}
	}, time.Now)
	if st := a.DevicePolicyStatus(""); !slices.Contains(st.Protected, mac) {
		t.Fatalf("protected=%v", st.Protected)
	}
	quota := 1.0
	_, err := a.SaveDevicePolicy(t.Context(), mac, server.DevicePolicyRequest{QuotaGB: &quota}, "")
	var pe *server.DevicePolicyError
	if !errors.As(err, &pe) || pe.Code != "protected" {
		t.Fatalf("want protected, got %v", err)
	}
}
