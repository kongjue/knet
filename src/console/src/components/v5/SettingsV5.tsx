import { PRODUCT_NAME } from "../../config/product";
import { tr } from "../../i18n";
import { Notifications } from "../../features/settings/Notifications";
import { AddressPanel } from "../../features/settings/AddressPanel";
import { WanPanel } from "../../features/settings/WanPanel";
import { UpdatePanel } from "../../features/settings/update/UpdatePanel";
import DiagnosePage from "../../features/diagnose/DiagnosePage";
import { StorageMaintenanceSections } from "../../features/zteplus/ZteplusToolsV5";
import { AIPanel } from "../../features/plugins/builtin/AIPanel";
import { isUnsupported } from "../../features/plugins/builtin/api";
import { DoctorPanel, VendorsPanel } from "../../features/plugins/builtin/InfoPanels";
import { useAIStatus, useDoctorCheck, useVendorsStatus } from "../../features/plugins/builtin/useBuiltins";
import { useCallback, useEffect, useRef, useState } from "react";
import { LanguageSetting } from "../../features/settings/LanguageSetting";
import { Banner, Section, SettingRow, useAction } from "../../features/zte/ui";
import { ZteError, zte } from "../../engine/zteApi.ts";
import { baseDisplayVersion, baseUpstreamVersion, isSupported, isTabSupported, useCapabilities } from "../../engine/capabilities";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import type { ThemePreference } from "../../utils/theme";
import { Button } from "../ui/Primitives";
import { IconActivity, IconBell, IconChevronDown, IconChevronLeft, IconChevronRight, IconGlobe, IconLock, IconMessages, IconNetwork, IconSearch, IconServer, IconSettings } from "./KubaiIcons";
import { KNetMark } from "./KNetMark";
import type { V5Module } from "./ConsoleShell";
import { CapsuleSeg, ConfirmDialog, MobileGlassHeader, OutlineSeg, fmtUptimeZh } from "./ConsolePrimitives";

function ScrollableSectionTabs({
  sections,
  activeSection,
  onSelect,
}: {
  sections: ReadonlyArray<{ id: string; label: string }>;
  activeSection: string;
  onSelect: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const [fade, setFade] = useState({ left: false, right: false });

  const updateFade = useCallback(() => {
    const scroller = wrapRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    if (!scroller) return;
    const maxScroll = scroller.scrollWidth - scroller.clientWidth;
    setFade({
      left: scroller.scrollLeft > 4,
      right: maxScroll - scroller.scrollLeft > 4,
    });
  }, []);

  useEffect(() => {
    const scroller = wrapRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    if (!scroller) return;
    const activeTab = scroller.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeTab) {
      const targetLeft = Math.max(
        0,
        activeTab.offsetLeft - Math.max(24, (scroller.clientWidth - activeTab.offsetWidth) / 2),
      );
      scroller.scrollTo({
        left: targetLeft,
        behavior: mountedRef.current ? "smooth" : "instant",
      });
    }
    mountedRef.current = true;
    const raf = window.requestAnimationFrame(updateFade);
    return () => window.cancelAnimationFrame(raf);
  }, [activeSection, sections.length, updateFade]);

  useEffect(() => {
    const scroller = wrapRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    if (!scroller) return;
    const onScroll = () => updateFade();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateFade) : null;
    ro?.observe(scroller);
    updateFade();
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
  }, [updateFade]);

  return (
    <div ref={wrapRef} className="relative w-full shrink-0">
      <CapsuleSeg
        className="w-full overflow-x-auto scroll-px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>button]:shrink-0 [&>button]:whitespace-nowrap"
        ariaLabel={tr("设置分类")}
        value={activeSection}
        onChange={onSelect}
        options={sections.map((s) => ({ id: s.id, label: s.label }))}
      />
      {fade.left && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-[1px] left-[1px] flex w-7 items-center justify-start rounded-l-[var(--u5-r-ctrl)] pl-1 text-[var(--u5-ink-3)]"
          style={{ background: "linear-gradient(to right, var(--u5-pill-track) 55%, transparent)" }}
        >
          <IconChevronLeft size={13} />
        </span>
      )}
      {fade.right && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-[1px] right-[1px] flex w-7 items-center justify-end rounded-r-[var(--u5-r-ctrl)] pr-1 text-[var(--u5-ink-3)]"
          style={{ background: "linear-gradient(to left, var(--u5-pill-track) 55%, transparent)" }}
        >
          <IconChevronRight size={13} />
        </span>
      )}
    </div>
  );
}

const selectRouter = (s: TelemetryState) => s.snap.router;

function AISettingsSection() {
  const ai = useAIStatus();
  return (
    <Section flatFrom="md" title={tr("AI 助手接口")}>
      <AIPanel b={{ ai }} showMasterToggle />
    </Section>
  );
}

function MaintenanceSettingsSection({
  diagnoseMac,
  onSelectModule,
  onOpenClient,
}: {
  diagnoseMac: string;
  onSelectModule: (mod: V5Module, tab?: string) => void;
  onOpenClient: (id: string) => void;
}) {
  const caps = useCapabilities();
  const diagnoseSupported = isSupported(caps, "diagnose");
  const doctor = useDoctorCheck();
  const vendors = useVendorsStatus();
  return (
    <>
      {diagnoseSupported && (
        <Section flatFrom="md" title={tr("网络诊断")}>
          <DiagnosePage key={diagnoseMac} mac={diagnoseMac} select={onSelectModule} open={onOpenClient} embedded />
        </Section>
      )}
      <Section flatFrom="md" title={tr("系统体检")}>
        <DoctorPanel b={{ doctor }} />
      </Section>
      <StorageMaintenanceSections flatFrom="md" />
      {!isUnsupported(vendors.data) && (
        <Section flatFrom="md" title={tr("游戏加速共存")}>
          {vendors.error && !vendors.data ? (
            <Banner tone="bad">{tr("读取失败：{0}", vendors.error)}</Banner>
          ) : !vendors.data ? (
            <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取…")}</p>
          ) : (
            <VendorsPanel b={{ vendors }} open={(m) => onSelectModule(m)} />
          )}
        </Section>
      )}
    </>
  );
}

export function SettingsV5({
  section,
  setSection,
  themePref,
  onChangeThemePref,
  onOpenClient,
  onOpenTimeline,
  onSelectModule,
  diagnoseMac = "",
}: {
  onOpenClient: (id: string) => void;
  onOpenTimeline: (mac: string) => void;
  onSelectModule: (mod: V5Module, tab?: string) => void;
  diagnoseMac?: string;
  section: string;
  setSection: (id: string) => void;
  themePref: ThemePreference;
  onChangeThemePref: (pref: ThemePreference) => void;
}) {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const [query, setQuery] = useState("");
  const [licensesOpen, setLicensesOpen] = useState(false);
  const sections = [
    { id: "wan", label: tr("外网"), words: tr("宽带 断线 运营商 公网地址"), icon: IconGlobe },
    { id: "lan", label: tr("内网"), words: tr("DHCP 固定 IP 地址 租约"), icon: IconNetwork },
    { id: "general", label: tr("外观与语言"), words: tr("主题 深色 浅色 语言"), icon: IconSettings },
    { id: "login", label: tr("密码与登录"), words: tr("修改密码 退出登录"), icon: IconLock },
    { id: "ai", label: tr("AI 助手"), words: tr("ai mcp 助手 claude codex cursor 密钥 token"), icon: IconMessages },
    { id: "notifications", label: tr("通知"), words: tr("推送 告警 渠道"), icon: IconBell },
    { id: "maintenance", label: tr("诊断与维护"), words: tr("网络诊断 排查 系统体检 存储 闪存 内存 快照 备份 游戏加速 uu 共存"), icon: IconActivity },
    { id: "about", label: tr("关于"), words: tr("版本 升级 更新 渠道 测试版 基座 界面 备份 退回 许可 开源 固件 内核 型号 重启 维护"), icon: IconServer },
  ].filter((s) => isTabSupported(caps, "settings", s.id));
  const normalizedSection = section === "update" ? "about" : section;
  const activeSection = sections.some((s) => s.id === normalizedSection) ? normalizedSection : sections[0].id;
  const q = query.trim().toLowerCase();
  const shown = sections.filter((s) => !q || `${s.label} ${s.words}`.toLowerCase().includes(q));
  const router = useTelemetrySlice(selectRouter);
  const baseVersion = baseDisplayVersion(caps);
  const baseVersionLabel = baseVersion ? `${tr("基座")} ${baseVersion}` : router.osVersion;
  const upstreamVersion = baseUpstreamVersion(caps);
  const { busy, run, notice } = useAction();
  const [form, setForm] = useState({ current: "", next: "", again: "" });
  const [powerCaps, setPowerCaps] = useState<{ service_restart?: boolean; system_reboot?: boolean }>({});
  const [powerConfirm, setPowerConfirm] = useState<"restart" | "reboot" | null>(null);
  useEffect(() => {
    if (activeSection !== "about") return;
    const ctrl = new AbortController();
    void zte<{ features?: { service_restart?: boolean; system_reboot?: boolean } }>("system/info", "GET", undefined, ctrl.signal)
      .then((info) => {
        if (!ctrl.signal.aborted && info?.features) {
          setPowerCaps({
            service_restart: Boolean(info.features.service_restart),
            system_reboot: Boolean(info.features.system_reboot),
          });
        }
      })
      .catch(() => {
        // Older bases or offline states omit power feature flags; keep buttons hidden.
      });
    return () => ctrl.abort();
  }, [activeSection]);
  const triggerPower = async (action: "restart" | "reboot") => {
    setPowerConfirm(null);
    const label =
      action === "restart"
        ? tr("面板服务正在重启，预计几秒后自动恢复")
        : tr("路由器正在安全保存数据并重启，预计 1–2 分钟后恢复");
    await run(`power-${action}`, async () => {
      await zte<{ ok?: boolean }>(`system/${action}`, "POST", { confirm: true });
    }, label);
  };
  const mismatch = form.again !== "" && form.next !== form.again;
  const changePassword = async () => {
    try {
      await zte("auth/password", "POST", { current_password: form.current, new_password: form.next });
    } catch (err) {
      if (err instanceof ZteError && err.status === 401) throw new Error(tr("当前密码不对"));
      if (err instanceof ZteError && err.status === 400) throw new Error(tr("新密码不符合要求，请换一个更长的密码"));
      throw err;
    }
  };
  const reload = () => window.location.reload();
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
      <aside className="u5-sticky-rail u5-pane-scroll hidden w-[228px] shrink-0 flex-col gap-3 border-r border-[var(--u5-border)] bg-[var(--u5-surface)] p-4 md:flex">
        <div className="u5-search">
          <IconSearch size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索设置项")} aria-label={tr("搜索设置项")} />
        </div>
        <nav aria-label={tr("设置分类")} className="flex flex-col gap-0.5">
          {shown.map(({ icon: Icon, ...s }) => (
            <button type="button" key={s.id} aria-pressed={activeSection === s.id} className={`u5-side-item ${activeSection === s.id ? "active" : ""}`} onClick={() => setSection(s.id)}>
              <Icon size={15} />
              <span className="truncate">{s.label}</span>
            </button>
          ))}
          {!shown.length && <p className="px-3 py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("没有匹配的设置")}</p>}
        </nav>
        <div className="mt-auto border-t border-[var(--u5-border)] px-2 pt-3 pb-3 text-[length:var(--u5-fs-xs)] leading-relaxed text-[var(--u5-ink-3)]">
          <div className="font-medium text-[var(--u5-ink-2)]">{baseVersionLabel}</div>
          <div className="u5-mono">{router.model}</div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 md:min-h-0 md:overflow-y-auto md:bg-[var(--u5-surface)]">
        {/* On the wide page the sections lie flat on the surface, divided by hairlines. */}
        <div className="flex w-full max-w-[904px] flex-col gap-4 px-4 pt-2 pb-28 md:gap-5 md:px-8 md:py-6 md:[&>section:first-of-type]:!border-t-0 md:[&>section:first-of-type]:!pt-0">
        <MobileGlassHeader title={tr("面板设置")} />
        {compact && <ScrollableSectionTabs sections={sections} activeSection={activeSection} onSelect={setSection} />}
        {notice}
        {activeSection === "general" && (
          <Section flatFrom="md" title={tr("外观")}>
            <div className="flex flex-col">
              <SettingRow label={tr("主题")} note={tr("跟随系统时，会随手机或电脑的深浅色自动切换")}>
                {compact ? null : (
                  <CapsuleSeg value={themePref} onChange={onChangeThemePref} ariaLabel={tr("主题")}
                    options={[{ id: "system", label: tr("跟随系统") }, { id: "light", label: tr("浅色") }, { id: "dark", label: tr("深色") }]} />
                )}
              </SettingRow>
              {compact && (
                <OutlineSeg value={themePref} onChange={onChangeThemePref} ariaLabel={tr("主题")}
                  options={[{ id: "system", label: tr("跟随系统") }, { id: "light", label: tr("浅色") }, { id: "dark", label: tr("深色") }]} />
              )}
              <div className="mt-1 border-t border-[var(--u5-hairline)] py-3"><LanguageSetting compact={compact} /></div>
            </div>
          </Section>
        )}
        {activeSection === "about" && (
          <>
            <section className="rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)]/45 p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-surface)] shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none">
                    <KNetMark size={22} decorative />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[length:var(--u5-fs-md)] font-semibold tracking-[-0.015em] text-[var(--u5-ink)]">
                        {PRODUCT_NAME}
                      </span>
                      {baseVersion && (
                        <span className="u5-mono u5-badge bg-[var(--u5-surface)] text-[var(--u5-ink-2)]">
                          {baseVersion.startsWith("v") ? baseVersion : `v${baseVersion}`}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {router.model || tr("KNet 路由器")}
                    </div>
                  </div>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-[var(--u5-hairline)] pt-3.5 sm:grid-cols-4">
                <div className="min-w-0">
                  <dt className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("路由器")}</dt>
                  <dd className="mt-0.5 truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                    {router.model || "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("当前版本")}</dt>
                  <dd className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                    {baseVersion || router.osVersion || "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("连续运行")}</dt>
                  <dd className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                    {router.uptimeSec ? fmtUptimeZh(router.uptimeSec) : "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("系统内核")}</dt>
                  <dd className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]" title={router.kernelVersion || undefined}>
                    {router.kernelVersion || "—"}
                  </dd>
                </div>
              </dl>
            </section>
            <UpdatePanel showSnapshots={false} />
            {(powerCaps.service_restart || powerCaps.system_reboot) && (
              <Section flatFrom="md" title={tr("重启与电源")} note={tr("重启前会自动保存当前状态与流量数据，避免异常断电导致丢数。")}>
                <div className="flex flex-col">
                  {powerCaps.service_restart && (
                    <SettingRow label={tr("重启面板服务")} note={tr("仅重载 KNet 后台服务，普通上网不断，约 2–5 秒恢复")}>
                      <Button disabled={!!busy} onClick={() => setPowerConfirm("restart")}>{tr("重启服务")}</Button>
                    </SettingRow>
                  )}
                  {powerCaps.system_reboot && (
                    <SettingRow label={tr("重启路由器")} note={tr("安全落盘后重启整机，全屋网络会短暂中断约 1–2 分钟")}>
                      <Button variant="danger" disabled={!!busy} onClick={() => setPowerConfirm("reboot")}>{tr("重启路由器")}</Button>
                    </SettingRow>
                  )}
                </div>
              </Section>
            )}
            <ConfirmDialog
              open={powerConfirm !== null}
              title={powerConfirm === "reboot" ? tr("确认重启路由器？") : tr("确认重启面板服务？")}
              description={
                powerConfirm === "reboot"
                  ? tr("路由器将先安全保存数据再重启，期间全屋网络会中断约 1–2 分钟，恢复后刷新页面即可。")
                  : tr("仅重启 KNet 后台控制服务，路由器普通上网不断，面板与代理会短暂中断后自动恢复。")
              }
              confirmLabel={powerConfirm === "reboot" ? tr("确认重启路由器") : tr("确认重启服务")}
              danger={powerConfirm === "reboot"}
              onCancel={() => setPowerConfirm(null)}
              onConfirm={() => {
                if (powerConfirm) void triggerPower(powerConfirm);
              }}
            />
            <Section flatFrom="md" title={tr("许可与来源")}>
              <SettingRow
                label={tr("开源许可与来源声明")}
                note={tr("查看本项目所使用的开源组件、协议与版权致谢")}
              >
                <Button
                  type="button"
                  aria-expanded={licensesOpen}
                  aria-controls="knet-license-details"
                  onClick={() => setLicensesOpen((v) => !v)}
                >
                  <span>{licensesOpen ? tr("收起") : tr("查看详情")}</span>
                  <IconChevronDown size={14} className={`transition-transform ${licensesOpen ? "rotate-180" : ""}`} />
                </Button>
              </SettingRow>
              {licensesOpen && (
                <div id="knet-license-details" className="mt-2 flex flex-col gap-3 border-t border-[var(--u5-hairline)] pt-2">
                  <div className="flex flex-col">
                    {([
                      ["HomeLab OS", tr("界面，MIT")],
                      ["ZTEPlus", upstreamVersion ? tr("基座（基于 ZTEPlus {0}），GPL-3.0", upstreamVersion) : tr("基座，GPL-3.0")],
                      ["ZTEClash", tr("代理插件，GPL-3.0")],
                      ["React / React DOM", tr("前端框架，MIT")],
                      ["Kubai Icons", tr("线性界面图标，MIT")],
                      ["Liquid Glass UI", tr("玻璃拟态组件，MIT")],
                      ["Natural Earth", tr("简化世界地图矢量轮廓，Public Domain")],
                      [tr("品牌、运营商与设备配图"), tr("名称与商标归各自权利人所有，仅作识别用途")],
                    ] as const).map(([name, detail]) => (
                      <SettingRow key={name} label={name}>
                        <span className="text-right text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{detail}</span>
                      </SettingRow>
                    ))}
                  </div>
                  <p className="rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)] px-3.5 py-3 text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
                    {tr("界面布局风格受 UniFi OS 启发。本项目与 Ubiquiti 没有任何关联，也未获其授权或认可。")}
                  </p>
                </div>
              )}
            </Section>
          </>
        )}
        {activeSection === "login" && <>
          <Section flatFrom="md" title={tr("修改面板密码")} note={tr("改完后，其他已登录的浏览器需要重新输入密码")}>
            <form
              className="flex w-full max-w-[400px] flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run("password", changePassword, tr("密码已修改")).then((ok) => ok && setForm({ current: "", next: "", again: "" }));
              }}
            >
              {([
                ["current", tr("当前密码"), "current-password"],
                ["next", tr("新密码"), "new-password"],
                ["again", tr("再输一次新密码"), "new-password"],
              ] as const).map(([key, text, auto]) => (
                <label key={key} className="flex flex-col gap-1.5">
                  <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{text}</span>
                  <input className="u5-input" type="password" autoComplete={auto} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                </label>
              ))}
              {mismatch && <span role="alert" className="text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">{tr("两次输入的新密码不一致")}</span>}
              <Button type="submit" variant="primary" disabled={!!busy || !form.current || !form.next || form.next !== form.again} className="self-start">{busy === "password" ? tr("正在修改…") : tr("修改密码")}</Button>
            </form>
          </Section>
          <Section flatFrom="md" title={tr("登录")}>
            <div className="flex flex-col">
              <SettingRow label={tr("退出当前浏览器")}>
                <Button disabled={!!busy} onClick={() => void run("logout", () => zte("auth/logout", "POST"), tr("已退出")).then((ok) => ok && reload())}>{tr("退出登录")}</Button>
              </SettingRow>
              <SettingRow label={tr("退出所有设备")} note={tr("所有浏览器都需要重新输入密码")}>
                <Button variant="danger" disabled={!!busy} onClick={() => void run("logout", () => zte("auth/logout-all", "POST"), tr("已全部退出")).then((ok) => ok && reload())}>{tr("全部退出")}</Button>
              </SettingRow>
            </div>
          </Section>
        </>}
        {activeSection === "wan" && <WanPanel />}
        {activeSection === "lan" && <AddressPanel />}
        {activeSection === "ai" && <AISettingsSection />}
        {activeSection === "notifications" && <Notifications onOpenClient={onOpenClient} onOpenTimeline={onOpenTimeline} />}
        {activeSection === "maintenance" && (
          <MaintenanceSettingsSection
            diagnoseMac={diagnoseMac}
            onSelectModule={onSelectModule}
            onOpenClient={onOpenClient}
          />
        )}
        </div>
      </main>
    </div>
  );
}
