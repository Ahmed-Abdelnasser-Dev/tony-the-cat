# Look

Opens the real app in a hidden display, with made-up projects and stand-ins for `claude` and `codex`, and takes pictures. It uses its own temporary home folder, so your settings are not touched. Needs `kwin_wayland`, `WebKitWebDriver` and `dbus-run-session`.

```bash
scripts/look/look.py steps.py --app target/release/tony-the-cat-desktop --out /tmp/pictures
```

`steps.py` holds `def run(l):` and uses `l.click("corner-shop")`, `l.text("...")`, `l.key("k", ctrlKey=True)`, `l.say("corner-shop", "claude", "blocked approve Bash: ls")`, `l.theme("light")` and `l.shot("name")`. A step that never happens fails the run and leaves `failed.png`.

Options: `--size 960x600`, `--scale 1.25`, `--extra 9` (more projects with long names).
