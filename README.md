# sheys-herdr-app-mods

Mods for the [Herdr](https://herdr.dev) desktop app.

## omp-icon

Shows [omp](https://omp.sh/)'s colored icon for omp agents in the sidebar, tab pills and pane headers (overriding Herdr's monochrome built-in glyph), and ensures omp is in the tab bar's + menu under "Start an agent".

```sh
curl -fsSL https://raw.githubusercontent.com/muhammad-shameel-ks/sheys-herdr-app-mods/main/omp-icon/install.sh | sh
```

It copies `omp.svg` to `~/.config/herdr-app/program-icons/` and merges an `omp` entry into `~/.config/herdr-app/programs.json`, keeping your other entries. Herdr applies it live. Needs `jq` and `curl`; `HERDR_APP_HOME` selects another Herdr home.

From a checkout: `./omp-icon/install.sh`.

## sidebar-rail

A `herdr-rail` layout: Herdr's main layout, except the folded sidebar is a sleek minimal rail instead of number tiles. Spaces show as small colored letter avatars with their names (icons only where the rail is 44px, macOS keeps 76px for the traffic lights) in their group order; groups are muted folder headers that fold on click, right-click for the menu and show a small status dot. A tiny dot on a space's avatar shows its most urgent status (working, needs-you or done); there are no agent tiles, glows or meter, and the Agents list is hidden while folded. A small button at the bottom unfolds the sidebar.

The sidebar button folds and unfolds the sidebar with the width sliding there in about 220ms, returning to the width it had. The brand row and footer are a copy of Herdr's `workspace-chrome` mod (Apache-2.0, `LICENSE-herdr.txt`) whose button asks for that slide; it doesn't follow Herdr's updates to the original.

Above Settings in the sidebar footer, a usage meter shows the pinned windows of Claude, OpenCode Go and Antigravity (Claude's Session and Weekly, OpenCode Go's Rolling, Antigravity's 5h by default). Clicking it opens the Usage dialog: source cards with plan, percentages, bars, reset countdowns, extra usage and pin buttons, plus refresh, a gear options popup and close. The gear popup has Sources (toggle which of the three are shown), Check usage (background refresh every 2 minutes while Herdr is visible; manual refresh always works), Summary in sidebar (show the pinned windows in the footer) and Percentages (Used or Remaining). The Usage dialog is also in the command palette. Each account shows once: credentials come from Claude Code's Keychain/credentials, OpenCode's login, and the `agy` CLI; `omp usage --json` is used only as a fallback for the same source when a primary login is unavailable. Antigravity is cached for 5 minutes since `agy` refreshes its quota on Google's side, and Claude is cached for 15 minutes to stay clear of its rate limit. While the sidebar is folded, the first enabled source shows as two concentric usage rings around its icon (5h inside, weekly outside).

In the uncollapsed Spaces list, the folder-plus button makes a named group. Drag a space onto a group's header to move it in, or right-click the space and pick a group; worktrees move with their checkout. Click a header to fold the group, drag it between spaces or groups to reorder the sidebar, right-click it to rename or delete it, and "Remove from group" puts a space back above the groups. Hovering a group's header shows a `+` that opens a new space on that group's machine and adds it to the group (also on the folded rail when it has room for names). Groups live in shared state (`space.groups`). The list is a copy of Herdr's `spaces` mod (Apache-2.0, `LICENSE-herdr.txt`), so it doesn't follow Herdr's updates to the original.

Each row in the Spaces list shows that space's agents right after its name as a stack of round program icons, most urgent first. Up to four fit; past that, three show plus a `+N` chip. One dot on the stack shows the most urgent status (working and needs-you breathe), and hovering the stack lists each agent and its status.

The tab bar opens the `+` menu from the empty middle of the bar: middle-click or right-click anywhere between tabs. Drag a pane by its title and hover a tab in the tab bar: the tab lights up and dropping there moves the pane into it. The outlines follow the live window size, zoom and sidebar width. Moving or swapping panes inside a tab is Herdr's own grip, not this mod. The move uses park and keep so the terminal survives. The tab bar and pane header are copies of Herdr's `tabs` and `pane` mods, so they don't follow Herdr's updates to the originals.

```sh
curl -fsSL https://raw.githubusercontent.com/muhammad-shameel-ks/sheys-herdr-app-mods/main/sidebar-rail/install.sh | sh
```

It copies the `herdr-rail*` mods and the layout into `~/.config/herdr-app/` and switches to the layout; `ctrl-shift-l` or Settings → Look switches back. The usage meter reads local logins (Claude Code, OpenCode, `agy`), with `omp` as fallback. Needs `curl`; `HERDR_APP_HOME` selects another Herdr home.

From a checkout: `./sidebar-rail/install.sh`.
