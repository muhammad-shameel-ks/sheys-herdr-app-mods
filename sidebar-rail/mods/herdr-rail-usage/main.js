// Sidebar usage meter, Usage dialog and its options popup.
//
// Footer block (no props): compact summary of pinned windows, or concentric
// usage rings for the main source while the sidebar is folded.
// Overlay `{ view: "usage" }` (or plain `mod.open`): the Usage dialog.
// Overlay `{ view: "options" }`: the dialog's gear popup.

import { View, div, svg, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  checking,
  closeOverlay,
  layout,
  nextCommand,
  openOverlay,
  props,
  run,
  shared,
  theme,
  window,
} from "herdr";
import { SOURCES } from "./providers.js";
import { clampPct, displayPct, resetText } from "./format.js";
import {
  POLL_MS,
  enabledSources,
  isPinned,
  readLoading,
  readSettings,
  readSnapshot,
  refreshMany,
  togglePin,
  updateSettings,
} from "./state.js";

const MOD = "herdr-rail-usage";
const ICON = (name) => `mods/${MOD}/${name}.svg`;
const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;

const EXPANDED_HEIGHT = 33;
const RAIL_HEIGHT = 47;

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

const sidebarPx = () => findNode(layout(), "sidebar")?.size?.px ?? Infinity;
const narrow = () => sidebarPx() < 160;

function toneColor(t, usedPct) {
  if (usedPct == null) return t.dim;
  if (usedPct > 90) return t.ansi1 ?? t.blocked ?? t.foreground;
  if (usedPct >= 70) return t.ansi3 ?? t.working ?? t.foreground;
  return t.ansi2 ?? t.done ?? t.accent;
}

function blockHeight(settings) {
  if (!settings.summaryInSidebar) return 0;
  if (!enabledSources(settings).length) return 0;
  return narrow() ? RAIL_HEIGHT : EXPANDED_HEIGHT;
}

function resizeUsageBlock(height) {
  if (checking() || !window()) return;
  const node = findNode(layout(), "sidebar-usage");
  if (!node) return;
  if (node?.size?.px === height) return;
  run("layout.resize", { id: "sidebar-usage", px: height });
}

function pinnedGroups(settings, snapshot) {
  return enabledSources(settings).map((def) => {
    const source = snapshot.sources?.[def.id];
    const windows = (source?.windows ?? []).filter(
      (w) => w.usedPct != null && isPinned(settings, def.id, w),
    );
    return { def, source, windows };
  });
}

function summaryTooltip(groups, settings, loading) {
  const lines = [];
  for (const group of groups) {
    const { def, source, windows } = group;
    if (!source) {
      lines.push(`${def.name}: ${loading[def.id] ? "checking\u2026" : "not checked"}`);
      continue;
    }
    if (source.status !== "ok") {
      lines.push(`${def.name}: ${source.error || "unavailable"}`);
      continue;
    }
    if (!windows.length) {
      lines.push(`${def.name}: ${source.windows?.length ? "no pinned windows" : "no usage data"}`);
      continue;
    }
    const word = settings.percentages === "remaining" ? "left" : "used";
    lines.push(
      `${def.name}: ` +
        windows
          .map((w) => `${displayPct(w, settings.percentages)}% ${word}${w.short ? ` ${w.short}` : ""}`)
          .join(", "),
    );
  }
  return lines.join("\n");
}

export default class UsageMeter extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.mode = p.view === "options" ? "options" : p.overlay ? "usage" : "summary";
    this.page = p.page === "sources" ? "sources" : "options";
    this.handle = cx.focus_handle();
    this.lastHeight = null;
    this.wasVisible = false;
    this.optionsAt = null;
    if (checking()) return;

    if (this.mode === "summary") {
      this.wasVisible = window()?.visible === true;
      cx.timer.after(0, () => this.autoRefresh());
      cx.timer.every(POLL_MS, () => this.autoRefresh());
      cx.spawn(async (cx) => {
        for (;;) {
          const command = await nextCommand();
          if (command === "open") this.openUsage();
          else if (command === "options") this.openOptions();
          else if (command === "sources") this.openOptions("sources");
          else if (command === "refresh") {
            refreshMany(
              enabledSources(readSettings()).map((d) => d.id),
              { force: true },
            );
          } else continue;
          cx.notify();
        }
      });
    } else if (this.mode === "usage") {
      this.handle.focus();
      cx.timer.after(30, () => this.handle.focus());
      cx.timer.every(30_000, (cx) => cx.notify());
      cx.timer.after(0, () => {
        if (!window()?.visible) return;
        const settings = readSettings();
        if (!settings.checkUsage) return;
        refreshMany(
          enabledSources(settings).map((d) => d.id),
          { force: false },
        );
      });
    } else {
      this.handle.focus();
      cx.timer.after(30, () => this.handle.focus());
    }
  }

  autoRefresh() {
    if (checking() || !window()?.visible) return;
    const settings = readSettings();
    if (!settings.checkUsage) return;
    const ids = enabledSources(settings).map((d) => d.id);
    if (ids.length) refreshMany(ids, { force: false });
  }

  syncHeight(cx, height) {
    if (checking() || !window()) return;
    const node = findNode(layout(), "sidebar-usage");
    if (!node) return;
    if (node?.size?.px === height) {
      this.lastHeight = height;
      return;
    }
    if (this.lastHeight === height) return;
    this.lastHeight = height;
    cx.timer.after(0, () => resizeUsageBlock(height));
  }

  openUsage() {
    openOverlay({
      mod: MOD,
      kind: "dialog",
      width: 560,
      height: 760,
      props: { view: "usage" },
    });
  }

  openOptions(page = "options", point = null) {
    // Anchor the popup under the clicked gear (right edge aligned to it), rather
    // than letting a popup opened from a dialog land at the pointer's stale spot.
    const at =
      point && Number.isFinite(point.x) && Number.isFinite(point.y)
        ? { x: Math.max(8, point.x - 296), y: Math.max(8, point.y + 14) }
        : "pointer";
    openOverlay({
      mod: MOD,
      kind: "popup",
      width: 310,
      at,
      props: { view: "options", page },
    });
  }

  iconButton(t, id, tooltip, child, onClick) {
    return div()
      .id(id)
      .size(28)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(7)
      .text_color(t.muted)
      .cursor_pointer()
      .tooltip(tooltip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(onClick)
      .child(child);
  }

  render(cx) {
    const t = theme();
    if (this.mode === "options") return this.renderOptions(t, cx);
    if (this.mode === "usage") return this.renderDialog(t, cx);

    const visible = window()?.visible === true;
    if (!checking() && visible && !this.wasVisible) {
      cx.timer.after(0, () => this.autoRefresh());
    }
    this.wasVisible = visible;

    const settings = readSettings();
    const snapshot = readSnapshot();
    const loading = readLoading();
    const height = blockHeight(settings);
    this.syncHeight(cx, height);
    if (height === 0) return div().size_full();

    const groups = pinnedGroups(settings, snapshot);
    const loadingAny = enabledSources(settings).some((d) => loading[d.id]);
    const tooltip = `${summaryTooltip(groups, settings, loading)}\nClick to open usage`;

    if (narrow()) return this.renderRailRings(t, groups, settings, tooltip, loadingAny, cx);

    const anyData = groups.some((g) => g.source?.status === "ok");
    const hasPinned = groups.some((g) => g.windows.length > 0);
    if (!anyData && loadingAny && !hasPinned) {
      return this.summaryShell(t).child(
        h_flex()
          .id("usage-summary")
          .h(28)
          .px(8)
          .gap(8)
          .items_center()
          .rounded(8)
          .w_full()
          .cursor_pointer()
          .tooltip(tooltip)
          .hover((s) => s.bg(t.hover))
          .on_click(() => this.openUsage())
          .child(svg(CHROME("spinner")).size(12).flex_none().text_color(t.working ?? t.muted).spin(900))
          .child(div().text_size(11.5).text_color(t.muted).child("Checking usage\u2026")),
      );
    }

    return this.summaryShell(t).child(
      h_flex()
        .id("usage-summary")
        .h(28)
        .px(8)
        .gap(9)
        .items_center()
        .rounded(8)
        .w_full()
        .overflow_hidden()
        .cursor_pointer()
        .tooltip(tooltip)
        .hover((s) => s.bg(t.hover))
        .on_click(() => this.openUsage())
        .children(
          groups.map(({ def, windows }) =>
            h_flex()
              .gap(6)
              .items_center()
              .flex_none()
              .child(svg(def.icon).size(13).flex_none().text_color(t.muted))
              .children(
                windows.map((w) =>
                  h_flex()
                    .gap(4)
                    .items_center()
                    .flex_none()
                    .child(
                      div()
                        .text_size(11.5)
                        .text_color(t.foreground)
                        .child(`${displayPct(w, settings.percentages)}%`),
                    )
                    .when(Boolean(w.short), (el) =>
                      el.child(div().text_size(11).text_color(t.dim).child(w.short)),
                    ),
                ),
              ),
          ),
        ),
    );
  }

  summaryShell(t) {
    return v_flex()
      .size_full()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .px(8)
      .py(2);
  }

  renderRailRings(t, groups, settings, tooltip, loadingAny, _cx) {
    const main = groups.find((g) => g.windows.length > 0) ?? groups[0];
    const def = main?.def;
    const windows = main?.windows ?? [];
    const inner = windows[0];
    const outer = windows[1];
    const size = 38;
    const center = size / 2;

    const arc = (radius, win) => {
      if (!win || win.usedPct == null) return null;
      const frac = clampPct(win.usedPct) / 100;
      if (frac <= 0.001) return null;
      let path;
      if (frac >= 0.999) {
        path = PathBuilder.stroke(2)
          .move_to(center, center - radius)
          .arc_to(radius, radius, 0, true, true, center, center + radius)
          .arc_to(radius, radius, 0, true, true, center, center - radius)
          .build();
      } else {
        const angle = -Math.PI / 2 + Math.PI * 2 * frac;
        const x = center + radius * Math.cos(angle);
        const y = center + radius * Math.sin(angle);
        path = PathBuilder.stroke(2)
          .move_to(center, center - radius)
          .arc_to(radius, radius, 0, frac > 0.5, true, x, y)
          .build();
      }
      return globalThis.window
        .paint_path(path, toneColor(t, win.usedPct))
        .absolute()
        .top(0)
        .left(0)
        .w(size)
        .h(size);
    };

    return v_flex()
      .size_full()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .items_center()
      .justify_center()
      .child(
        h_flex()
          .id("usage-rail")
          .size_full()
          .items_center()
          .justify_center()
          .cursor_pointer()
          .tooltip(tooltip)
          .on_click(() => this.openUsage())
          .child(
            div()
              .relative()
              .size(size)
              .flex()
              .items_center()
              .justify_center()
              .child(
                div()
                  .absolute()
                  .top(1)
                  .left(1)
                  .size(36)
                  .rounded_full()
                  .border(2)
                  .border_color(t.border),
              )
              .child(
                div()
                  .absolute()
                  .top(5)
                  .left(5)
                  .size(28)
                  .rounded_full()
                  .border(2)
                  .border_color(t.border),
              )
              .when(Boolean(arc(13, inner)), (el) => el.child(arc(13, inner)))
              .when(Boolean(arc(17, outer)), (el) => el.child(arc(17, outer)))
              .child(
                div()
                  .absolute()
                  .top(0)
                  .left(0)
                  .size(size)
                  .flex()
                  .items_center()
                  .justify_center()
                  .when(Boolean(def), (el) =>
                    el.child(svg(def.icon).size(12).flex_none().text_color(t.foreground)),
                  )
                  .when(!def && loadingAny, (el) =>
                    el.child(
                      svg(CHROME("spinner"))
                        .size(12)
                        .flex_none()
                        .text_color(t.working ?? t.muted)
                        .spin(900),
                    ),
                  ),
              ),
          ),
      );
  }

  renderDialog(t, cx) {
    const settings = readSettings();
    const snapshot = readSnapshot();
    const loading = readLoading();
    const defs = enabledSources(settings);
    const anyLoading = defs.some((d) => loading[d.id]);
    const now = Date.now();

    const header = h_flex()
      .h(48)
      .flex_none()
      .px(16)
      .items_center()
      .justify_between()
      .border_b(1)
      .border_color(t.border)
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Usage"))
      .child(
        h_flex()
          .gap(2)
          .items_center()
          .child(
            this.iconButton(
              t,
              "usage-refresh-all",
              "Refresh all",
              anyLoading
                ? svg(CHROME("spinner")).size(15).text_color(t.working ?? t.muted).spin(900)
                : svg(ICON("refresh")).size(15),
              () =>
                refreshMany(
                  enabledSources(readSettings()).map((d) => d.id),
                  { force: true },
                ),
            ),
          )
          .child(
            this.iconButton(
              t,
              "usage-options-button",
              "Settings",
              svg(CHROME("settings")).size(15),
              () => this.openOptions("options", this.optionsAt),
            ).on_mouse_down("left", (e, cx) => {
              this.optionsAt = e.position;
              cx.stop_propagation();
            }),
          )
          .child(
            this.iconButton(
              t,
              "usage-close-button",
              "Close",
              svg(CHROME("x")).size(15),
              () => closeOverlay(props()?.overlay),
            ),
          ),
      );

    const body = v_flex()
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .p(16)
      .gap(12)
      .children(
        defs.length === 0
          ? [
              v_flex()
                .flex_1()
                .items_center()
                .justify_center()
                .gap(10)
                .py(40)
                .child(div().text_size(12.5).text_color(t.dim).child("No usage sources shown"))
                .child(
                  h_flex()
                    .id("usage-choose-sources")
                    .h(30)
                    .px(12)
                    .items_center()
                    .rounded(7)
                    .bg(t.raised)
                    .text_size(12)
                    .text_color(t.foreground)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .on_click(() => this.openOptions())
                    .child("Choose sources"),
                ),
            ]
          : defs.map((def) =>
              this.renderSourceCard(t, def, snapshot.sources?.[def.id], loading[def.id], settings, now, cx),
            ),
      );

    return v_flex()
      .id("usage-dialog")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          closeOverlay(props()?.overlay);
        } else if (e.key === "r") {
          cx.stop_propagation();
          refreshMany(
            enabledSources(readSettings()).map((d) => d.id),
            { force: true },
          );
        }
      })
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(header)
      .child(body);
  }

  renderSourceCard(t, def, source, isLoading, settings, now, cx) {
    const loadingIcon = svg(CHROME("spinner"))
      .size(13)
      .flex_none()
      .text_color(t.working ?? t.muted)
      .spin(900);
    const refreshButton = div()
      .id(`usage-refresh-${def.id}`)
      .size(22)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.muted)
      .cursor_pointer()
      .tooltip(`Refresh ${def.name}`)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => refreshMany([def.id], { force: true }))
      .child(isLoading ? loadingIcon : svg(ICON("refresh")).size(13));

    const header = h_flex()
      .items_center()
      .justify_between()
      .gap(8)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(svg(def.icon).size(15).flex_none().text_color(t.muted))
          .child(div().font_semibold().text_size(13.5).child(def.name))
          .when(Boolean(source?.plan), (el) =>
            el.child(
              div()
                .h(18)
                .px(7)
                .flex()
                .items_center()
                .rounded(9)
                .bg(t.raised)
                .text_size(10.5)
                .text_color(t.muted)
                .child(source.plan),
            ),
          ),
      )
      .child(refreshButton);

    const card = v_flex()
      .gap(10)
      .p(14)
      .rounded(10)
      .border_1()
      .border_color(t.border)
      .bg(t.surface)
      .child(header);

    if (!source) {
      card.child(
        div()
          .text_size(12)
          .text_color(t.dim)
          .child(
            isLoading
              ? "Loading usage\u2026"
              : `Not checked yet. ${def.name} usage updates only when you refresh it.`,
          ),
      );
      return card;
    }

    if (source.status !== "ok") {
      card.child(div().text_size(12).text_color(t.muted).child(source.error || "Unavailable"));
      return card;
    }

    const rows = [];
    for (const w of source.windows ?? []) {
      const pct = displayPct(w, settings.percentages);
      const pinned = isPinned(settings, def.id, w);
      const resets = resetText(w.resetsAt, now);
      const disabled = w.disabled === true || pct == null;
      const valueWord = settings.percentages === "remaining" ? "left" : "used";
      const valueText = disabled ? "Disabled" : `${pct}% ${valueWord}`;

      rows.push(
        v_flex()
          .gap(4)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .gap(8)
              .child(
                div()
                  .text_size(12.5)
                  .text_color(disabled ? t.muted : t.foreground)
                  .child(w.label),
              )
              .child(
                h_flex()
                  .gap(7)
                  .items_center()
                  .child(
                    div()
                      .text_size(12.5)
                      .text_color(disabled ? t.dim : t.foreground)
                      .child(valueText),
                  )
                  .when(!disabled, (el) =>
                    el.child(
                      div()
                        .id(`usage-pin-${def.id}-${w.id}`)
                        .size(18)
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .rounded(4)
                        .cursor_pointer()
                        .tooltip(pinned ? "Unpin" : "Pin")
                        .text_color(pinned ? t.foreground : t.muted)
                        .hover((s) => s.bg(t.hover).text_color(t.foreground))
                        .on_click((_e, cx) => {
                          togglePin(def.id, w);
                          cx.notify();
                        })
                        .child(svg(pinned ? ICON("pin") : ICON("pin-outline")).size(12)),
                    ),
                  ),
              ),
          )
          .when(!disabled, (el) =>
            el.child(
              h_flex()
                .w_full()
                .h(5)
                .rounded(3)
                .bg(t.border)
                .overflow_hidden()
                .child(
                  div()
                    .h_full()
                    .w(`${clampPct(w.usedPct) ?? 0}%`)
                    .rounded(3)
                    .bg(toneColor(t, w.usedPct)),
                ),
            ),
          )
          .when(Boolean(resets), (el) =>
            el.child(div().text_size(11.5).text_color(t.muted).child(resets)),
          ),
      );
    }

    if (rows.length) {
      card.child(v_flex().gap(10).children(rows));
    } else {
      card.child(div().text_size(12).text_color(t.muted).child("No usage data"));
    }

    for (const detail of source.details ?? []) {
      card.child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(12).text_color(t.muted).child(detail.label))
          .child(div().text_size(12).text_color(t.foreground).child(detail.value)),
      );
    }
    if (def.id === "claude" && source.account) {
      card.child(div().text_size(11.5).text_color(t.dim).child(source.account));
    }
    return card;
  }

  renderOptions(t, cx) {
    const root = v_flex()
      .id("usage-options")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          closeOverlay(props()?.overlay);
        }
      })
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_color(t.foreground)
      .text_size(12.5)
      .p(6);

    return this.page === "sources" ? root.child(this.renderSourcesPage(t, cx)) : root.child(this.renderOptionsPage(t, cx));
  }

  toggleSwitch(t, id, on, onClick) {
    return div()
      .id(id)
      .w(30)
      .h(17)
      .flex_none()
      .rounded(9)
      .flex()
      .items_center()
      .px(2)
      .bg(on ? t.accent : t.border)
      .when(on, (el) => el.justify_end())
      .when(!on, (el) => el.justify_start())
      .cursor_pointer()
      .on_click(onClick)
      .child(div().size(13).rounded_full().bg(on ? t.accent_foreground : t.muted));
  }

  renderOptionsPage(t, cx) {
    const settings = readSettings();
    const enabled = enabledSources(settings).length;
    const toggleRow = (id, label, hint, on, onToggle) =>
      h_flex()
        .px(10)
        .py(8)
        .gap(12)
        .items_center()
        .justify_between()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(2)
            .child(div().text_color(t.foreground).child(label))
            .child(div().text_size(10.5).text_color(t.dim).child(hint)),
        )
        .child(this.toggleSwitch(t, id, on, onToggle));

    const seg = (value, label) =>
      div()
        .id(`usage-pct-${value}`)
        .h(22)
        .px(8)
        .flex()
        .items_center()
        .rounded(5)
        .text_size(11.5)
        .cursor_pointer()
        .when(settings.percentages === value, (el) =>
          el.bg(t.selected).text_color(t.foreground),
        )
        .when(settings.percentages !== value, (el) =>
          el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
        )
        .on_click(() => {
          updateSettings((s) => ({ ...s, percentages: value }));
          cx.notify();
        })
        .child(label);

    return v_flex()
      .gap(1)
      .child(
        h_flex()
          .id("usage-sources-row")
          .h(36)
          .px(10)
          .gap(8)
          .items_center()
          .justify_between()
          .rounded(7)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            this.page = "sources";
            cx.notify();
          })
          .child(div().text_size(12.5).text_color(t.foreground).child("Sources"))
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(div().text_size(11.5).text_color(t.dim).child(`${enabled} of ${SOURCES.length}`))
              .child(svg(CHROME("chevron-right")).size(11).flex_none().text_color(t.muted)),
          ),
      )
      .child(
        toggleRow(
          "usage-check-toggle",
          "Check usage",
          "Checks every 2 minutes while Herdr is visible",
          settings.checkUsage,
          () => {
            const next = !settings.checkUsage;
            updateSettings((s) => ({ ...s, checkUsage: next }));
            if (next && !checking() && window()?.visible) {
              refreshMany(
                enabledSources(readSettings()).map((d) => d.id),
                { force: false },
              );
            }
            cx.notify();
          },
        ),
      )
      .child(
        toggleRow(
          "usage-summary-toggle",
          "Summary in sidebar",
          "Pinned windows show in the sidebar footer",
          settings.summaryInSidebar,
          () => {
            const nextSettings = updateSettings((s) => ({
              ...s,
              summaryInSidebar: !s.summaryInSidebar,
            }));
            resizeUsageBlock(blockHeight(nextSettings));
            cx.notify();
          },
        ),
      )
      .child(
        h_flex()
          .px(10)
          .h(38)
          .gap(10)
          .items_center()
          .justify_between()
          .child(div().text_size(12.5).text_color(t.foreground).child("Percentages"))
          .child(
            h_flex()
              .gap(2)
              .items_center()
              .rounded(7)
              .bg(t.background)
              .p(2)
              .child(seg("used", "Used"))
              .child(seg("remaining", "Remaining")),
          ),
      );
  }

  renderSourcesPage(t, cx) {
    const settings = readSettings();
    const snapshot = readSnapshot();
    const loading = readLoading();
    const enabled = enabledSources(settings).length;

    return v_flex()
      .gap(1)
      .child(
        h_flex()
          .id("usage-sources-back")
          .h(32)
          .px(8)
          .gap(6)
          .items_center()
          .rounded(7)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            this.page = "options";
            cx.notify();
          })
          .child(svg(CHROME("chevron-left")).size(11).flex_none().text_color(t.muted))
          .child(div().font_medium().text_color(t.foreground).child("Sources"))
          .child(div().flex_1())
          .child(div().text_size(11.5).text_color(t.dim).child(`${enabled} of ${SOURCES.length}`)),
      )
      .children(
        SOURCES.map((def) => {
          const isOn = settings.sources[def.id] === true;
          const source = snapshot.sources?.[def.id];
          let subtitle = "";
          if (source?.status === "ok") {
            subtitle = def.id === "claude" ? source.account || source.plan || "" : "";
          } else if (source) {
            subtitle = "Provider inactive";
          } else if (loading[def.id]) {
            subtitle = "Checking\u2026";
          }
          return h_flex()
            .id(`usage-source-${def.id}`)
            .h(42)
            .px(8)
            .gap(8)
            .items_center()
            .rounded(7)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => {
              const next = !isOn;
              updateSettings((s) => ({
                ...s,
                sources: { ...s.sources, [def.id]: next },
              }));
              if (next && !checking() && window()?.visible) {
                refreshMany([def.id], { force: source?.status !== "ok" });
              }
              cx.notify();
            })
            .child(
              svg(def.icon)
                .size(14)
                .flex_none()
                .text_color(isOn ? t.muted : t.dim),
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(1)
                .child(
                  div()
                    .text_size(12.5)
                    .text_color(isOn ? t.foreground : t.muted)
                    .child(def.name),
                )
                .when(Boolean(subtitle), (el) =>
                  el.child(
                    div()
                      .text_size(10.5)
                      .text_color(t.dim)
                      .truncate()
                      .child(subtitle),
                  ),
                ),
            )
            .when(isOn, (el) =>
              el.child(svg(CHROME("check")).size(14).flex_none().text_color(t.foreground)),
            );
        }),
      );
  }
}
