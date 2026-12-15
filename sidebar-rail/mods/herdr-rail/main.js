// Folds and unfolds the herdr-rail layout's sidebar, animated: the sidebar
// button (and the folded rail's expand button) asks with
// setShared("rail.toggle", Date.now()).
// Folded, the sidebar is a slim rail (76px on macOS for the traffic lights,
// 44px elsewhere): the spaces mod draws its minimal grouped rail and this copy
// hides the Agents list so the rail gets the full height. Expanding returns to
// the width it had, kept in shared "sidebar.width".

import { View, div } from "gpui-kit";
import { shared, setShared, run, layout, window } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const sidebarPx = () => find(layout(), "sidebar")?.size?.px ?? Infinity;
const COMPACT = 160; // Herdr's sidebar mods switch to their narrow rail below this
const railPx = () => (window()?.platform === "macos" ? 76 : 44);
const WIDTH_KEY = "sidebar.width";
const COLLAPSED_KEY = "sidebar.collapsed"; // true while folded
const TOGGLE = "rail.toggle";

// The fold: an ease-out over DURATION ms, a width step per frame.
const DURATION = 220;
const FRAME = 16;
const easeOut = (k) => 1 - (1 - k) ** 3;

const savedWidth = () => {
  const w = Number(shared(WIDTH_KEY));
  return Number.isFinite(w) && w >= COMPACT ? w : 268;
};

export default class Rail extends View {
  init(_props, cx) {
    this.seen = shared(TOGGLE);
    this.anim = null;
    cx.timer.every(250, (cx) => this.watch(cx));
    cx.timer.after(0, (cx) => this.watch(cx));
  }

  // Shared state survives restarts; width alone decides when the flag is unset.
  folded() {
    if (this.anim) return this.anim.folded;
    const flag = shared(COLLAPSED_KEY);
    return typeof flag === "boolean" ? flag : sidebarPx() < COMPACT;
  }

  // The rail has no room for the Agents list: hide it while narrow, show it
  // again when expanded. The spaces block takes the full sidebar height.
  sync() {
    const agents = find(layout(), "agents");
    if (!agents) return;
    if (sidebarPx() < COMPACT) {
      if (!agents.hidden) run("layout.hide", { id: "agents" });
    } else if (agents.hidden) {
      run("layout.show", { id: "agents" });
    }
  }

  watch(cx) {
    const asked = shared(TOGGLE);
    if (asked !== this.seen) {
      this.seen = asked;
      this.toggle(cx);
      return;
    }
    this.sync();
    // A side left wide while flagged folded (from the wider folded list) folds
    // down to the rail.
    if (!this.anim && shared(COLLAPSED_KEY) === true && sidebarPx() >= COMPACT) {
      this.animate(cx, railPx(), true);
    }
  }

  toggle(cx) {
    if (this.folded()) {
      setShared(COLLAPSED_KEY, false);
      this.animate(cx, savedWidth(), false);
      return;
    }
    const width = sidebarPx();
    const expanded = !this.anim && Number.isFinite(width) && width >= COMPACT ? width : savedWidth();
    if (!this.anim && Number.isFinite(width) && width >= COMPACT) setShared(WIDTH_KEY, width);
    setShared(COLLAPSED_KEY, true);
    this.animate(cx, railPx(), true);
  }

  animate(cx, to, folded) {
    const from = sidebarPx();
    if (!Number.isFinite(from) || !Number.isFinite(to)) return;
    this.anim?.task.cancel();
    const start = Date.now();
    const anim = { to, folded };
    anim.task = cx.timer.every(FRAME, () => {
      const k = Math.min(1, (Date.now() - start) / DURATION);
      run("layout.resize", { id: "sidebar", px: Math.round(from + (to - from) * easeOut(k)) });
      this.sync();
      if (k < 1) return;
      anim.task.cancel();
      if (this.anim === anim) this.anim = null;
      this.sync();
    });
    this.anim = anim;
  }

  render(cx) {
    if (shared(TOGGLE) !== this.seen) cx.timer.after(0, (cx) => this.watch(cx));
    return div();
  }
}
