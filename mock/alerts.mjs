// Local-only notification fixture. Credentials are never stored or sent.
const state = {
  cooldown_minutes: 10,
  hourly_limit: 6,
  quiet_hours: { enabled: true, start: "23:00", end: "08:00" },
  preferences: { wan: true, mesh: true, new_device: true, wan_ip: false, high_temp: false,
    core_crash: true, safe_mode: true, plugin_low_space: true, pcdn_ratio: true },
  channels: ["pushplus", "serverchan", "wecom", "bark", "telegram", "webhook"].map((id) => ({ id, enabled: false })),
  history: [],
};

export async function alertsMock(path, req, input, send, data) {
  req.setEncoding("utf8");
  const body = req.method === "GET" ? {} : await input();
  if (path === "notifications/test") {
    const channel = state.channels.find((c) => c.id === body.channel && c.enabled);
    if (!channel) return send(400, { message: "请先启用渠道" });
    state.history.push({ time: new Date(), event: "test", channel: channel.id, ok: true });
    state.history = state.history.slice(-50);
    return send(200, { ok: true });
  }
  if (req.method === "PATCH") {
    for (const key of ["cooldown_minutes", "hourly_limit", "quiet_hours"]) if (key in body) state[key] = body[key];
    Object.assign(state.preferences, body.preferences);
    for (const ch of state.channels) {
      const change = body.channels?.[ch.id];
      if (!change) continue;
      for (const key of ["enabled", "topic", "group", "chat_id"]) if (key in change) ch[key] = change[key];
      if (change.token || change.url) ch.target = "configured";
      if (ch.enabled && !state.history.length) {
        const d = data().devices?.devices?.find((x) => x.online && !x.internal && !x.is_mesh_node && x.mac);
        const base = { channel: ch.id, ok: true };
        state.history.push({ ...base, time: new Date(Date.now() - 7200000), event: "wan", message: "宽带已恢复，中断 3 分 10 秒" });
        if (d) state.history.push({ ...base, time: new Date(Date.now() - 600000), event: "new_device",
          message: "新设备首次接入", devices: [{ mac: d.mac, name: d.alias || d.hostname || "新设备" }] });
      }
    }
  }
  return send(200, state);
}
