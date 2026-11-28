#!/usr/bin/env python3
import subprocess, json, re

try:
    out = subprocess.check_output(["pactl", "list", "sink-inputs"], text=True, stderr=subprocess.DEVNULL)
except Exception:
    print("{}")
    exit(0)

res = {}
for block in out.split("Sink Input #")[1:]:
    lines = block.splitlines()
    if not lines:
        continue
    sid = lines[0].strip()
    muted = "Mute: yes" in block
    m_vol = re.search(r"Volume:.*?(\d+)%", block)
    vol = min(1.0, int(m_vol.group(1)) / 100.0) if m_vol else 1.0
    m_app = re.search(r'application\.name = "([^"]+)"', block)
    m_media = re.search(r'media\.name = "([^"]+)"', block)
    app = m_app.group(1) if m_app else f"Stream #{sid}"
    media = m_media.group(1) if m_media else ""
    if app == "speech-dispatcher-dummy":
        continue
    title = f"{app}: {media}" if (media and media != app) else app
    res[sid] = {"name": title[:34], "vol": vol, "muted": muted}

print(json.dumps(res))
