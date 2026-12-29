package stewards

import "time"

// meshSwitchMaxAge bounds how long a last good read outlives failing ones.
const meshSwitchMaxAge = 5 * time.Minute

// meshSwitch remembers the stock EasyMesh switch, which the topology alone
// cannot tell apart from a failed read or a router without sub-routers.
type meshSwitch struct {
	on     bool
	readAt time.Time
}

func (s *meshSwitch) record(r MeshSnapshotResult, now time.Time) {
	if r.ConfigRead {
		s.on, s.readAt = !r.MeshDisabled, now
	}
}

// PeekMesh returns what earlier reads learned without starting a new one:
// whether any read finished, and the switch if it was read recently.
func (o *MeshObserver) PeekMesh() (checked, known, on bool) {
	if o == nil {
		return false, false, false
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	known = !o.meshSwitch.readAt.IsZero() && o.now().Sub(o.meshSwitch.readAt) < meshSwitchMaxAge
	return !o.checkedAt.IsZero(), known, known && o.meshSwitch.on
}
