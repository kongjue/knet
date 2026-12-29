package stockweb

// QoSKnown reports whether the dynamic QoS master switch was read
// successfully, so QoSEnabled=false can be told apart from "unknown".
func (s MACRateLimitsState) QoSKnown() bool { return s.qosKnown }

// UnlimitedMbps is the largest per-direction value the stock limiter accepts.
// The device policy page writes it for a direction the user left unlimited,
// because the firmware rule always carries both directions.
const UnlimitedMbps = 10000
