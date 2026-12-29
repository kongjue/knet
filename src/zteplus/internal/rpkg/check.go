package rpkg

// Check is one line of a pre-install report. Status is "ok", "warn" (the
// install may go on), "blocked" (the install would be refused) or "unknown".
type Check struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	Message   string `json:"message"`
	HaveBytes int64  `json:"have_bytes,omitempty"`
	NeedBytes int64  `json:"need_bytes,omitempty"`
}
