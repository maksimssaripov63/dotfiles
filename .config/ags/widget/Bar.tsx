import app from "ags/gtk4/app";
import { Astal, Gtk, Gdk } from "ags/gtk4";
import { execAsync } from "ags/process";
import { createPoll } from "ags/time";
// import Tray from "gi://AstalTray"
import { createBinding, createState, For } from "gnim";
import Tray from "gi://AstalTray"

const [showDate, setShowDate] = createState(false);
const date = createPoll("", 5000, "date '+ %d-%m-%Y (%A)'");
const timeText = createPoll("", 1000, "date '+ %H:%M:%S'");
const calTooltip = createPoll("", 60000, "cal");

const btData = createPoll(
  { text: "\u{f00af}", tooltip: "Bluetooth" },
  2000,
  [
    "sh",
    "-c",
    'if ! bluetoothctl show 2>/dev/null | grep -q \'Powered: yes\'; then echo \'{"text": "\\udb80\\udcb2", "tooltip": "Bluetooth выключен"}\'; exit 0; fi; devs=$(bluetoothctl devices Connected 2>/dev/null | cut -d \' \' -f 3-); count=$(echo "$devs" | sed \'/^$/d\' | wc -l); if [ "$count" -gt 0 ]; then list=$(echo "$devs" | sed \':a;N;$!ba;s/\\n/\\\\n/g\'); echo "{\\"text\\": \\"\\udb80\\udcb1 $count\\", \\"tooltip\\": \\"Подключено:\\\\n$list\\"}"; else echo \'{"text": "\\udb80\\udcaf", "tooltip": "Bluetooth включен (нет подключений)"}\'; fi',
  ],
  (out) => {
    try {
      return JSON.parse(out);
    } catch {
      return { text: "\u{f00af}", tooltip: "Bluetooth" };
    }
  },
);

const mprisDetail = createPoll(
  { title: "", pos: 0, len: 100, timeStr: "00:00 / 00:00", players: [] as { idx: number; name: string; title: string; active: boolean }[] },
  500,
  [
    "sh", "-c",
    'players=($(playerctl --list-all 2>/dev/null)); count=${#players[@]}; if [ $count -eq 0 ]; then echo \'{"title":"","pos":0,"len":100,"timeStr":"00:00 / 00:00","players":[]}\'; exit 0; fi; idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); [ $idx -ge $count ] && idx=0; ap=${players[$idx]}; title=$(playerctl -p "$ap" metadata --format "{{title}} - {{artist}}" 2>/dev/null | sed \'s/"/\\\\"/g\'); pos=$(playerctl -p "$ap" position 2>/dev/null | awk \'{print int($1)}\'); len=$(playerctl -p "$ap" metadata mpris:length 2>/dev/null | awk \'{print int($1/1000000)}\'); [ -z "$pos" ] && pos=0; [ -z "$len" ] || [ "$len" -le 0 ] && len=100; tstr=$(printf "%02d:%02d / %02d:%02d" $((pos/60)) $((pos%60)) $((len/60)) $((len%60))); plist=""; for i in "${!players[@]}"; do p=${players[$i]}; pt=$(playerctl -p "$p" metadata --format "{{title}}" 2>/dev/null | cut -c1-28 | sed \'s/"/\\\\"/g\'); act=$([ "$i" -eq "$idx" ] && echo true || echo false); [ -n "$plist" ] && plist="$plist,"; plist="$plist{\\"idx\\":$i,\\"name\\":\\"$p\\",\\"title\\":\\"$pt\\",\\"active\\":$act}"; done; echo "{\\"title\\":\\"$title\\",\\"pos\\":$pos,\\"len\\":$len,\\"timeStr\\":\\"$tstr\\",\\"players\\":[$plist]}"',
  ],
  (o) => {
    try { return JSON.parse(o); } catch { return { title: "", pos: 0, len: 100, timeStr: "00:00 / 00:00", players: [] }; }
  },
);

const playerNames = createPoll([] as string[], 2000, [
  "sh", "-c", "playerctl --list-all 2>/dev/null || true",
], (o) => o.trim().split("\n").filter(Boolean));

// --- Вспомогательный запуск команд с обработкой ошибок ---
const run = (cmd: string) => execAsync(["sh", "-c", cmd]).catch(() => { });

// --- 1. Часы ---
const time = createPoll("", 500, "date '+ %H:%M:%S'");

// --- 2. Uptime (время работы системы) ---
const uptime = createPoll("00:00:00", 1000, [
  "sh",
  "-c",
  'awk \'{print int($1/3600)":"int(($1%3600)/60)":"int($1%60)}\' /proc/uptime | awk -F: \'{printf "%02d:%02d:%02d", $1, $2, $3}\'',
]);

// --- 3. Батарея (статус + процент) ---
const battery = createPoll("100%", 3000, [
  "sh",
  "-c",
  'cap=$(cat /sys/class/power_supply/BAT*/capacity 2>/dev/null | head -n1); status=$(cat /sys/class/power_supply/BAT*/status 2>/dev/null | head -n1); if [ "$status" = "Full" ] || [ "$status" = "Not charging" ]; then echo "PLUG ${cap}%"; else echo "${cap}%"; fi',
]);

// --- 4. Раскладка клавиатуры ---
const lang = createPoll("EN", 200, [
  "sh",
  "-c",
  "hyprctl devices -j | jq -r '.keyboards[] | select(.main == true) | .active_keymap' | cut -c1-2 | tr '[:lower:]' '[:upper:]'",
]);

// --- 5. CPU, GPU (nvidia-smi) и RAM ---
const cpu = createPoll("CPU:0%", 2000, [
  "sh",
  "-c",
  "top -bn1 | grep 'Cpu(s)' | awk '{printf \"CPU:%.0f%%\", 100 - $8}'",
]);

const gpu = createPoll("GPU:0%", 2000, [
  "sh",
  "-c",
  "if grep -q suspended /sys/class/drm/card*/device/power/runtime_status 2>/dev/null && ! nvidia-smi -L >/dev/null 2>&1; then echo 'GPU:0%'; else nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits 2>/dev/null | head -n1 | awk '/^[0-9]+$/ {printf \"GPU:%s%%\", $1} !/^[0-9]+$/ {print \"GPU:0%\"}'; fi"
])


const ram = createPoll("RAM:0G", 2000, [
  "sh",
  "-c",
  "free -m | awk '/^Mem:/ {printf \"RAM:%.1fG/%.1fG\", $3/1024, $2/1024}'",
]);

// --- 6. Вывод звука (OUT) и Микрофон (INP) ---
const audioOut = createPoll("OUT: 0%", 100, [
  "sh",
  "-c",
  'wpctl get-volume @DEFAULT_AUDIO_SINK@ | awk \'{if ($3 == "[MUTED]") print "OUT: Выкл"; else printf "OUT: %.0f%%", $2 * 100}\'',
]);

const audioIn = createPoll("INP: Вкл", 100, [
  "sh",
  "-c",
  'wpctl get-volume @DEFAULT_AUDIO_SOURCE@ | awk \'{if ($3 == "[MUTED]") print "INP: Выкл"; else print "INP: Вкл"}\'',
]);

// --- 7. Подсветка (LIGHT) ---
const backlight = createPoll("LIGHT:100%", 100, [
  "sh",
  "-c",
  'cur=$(cat /sys/class/backlight/intel_backlight/brightness 2>/dev/null | head -n1); max=$(cat /sys/class/backlight/intel_backlight/max_brightness 2>/dev/null | head -n1); if [ -n "$cur" ] && [ -n "$max" ]; then awk -v c=$cur -v m=$max \'BEGIN {printf "LIGHT:%.0f%%", (c/m)*100}\'; fi',
]);
const nightTemp = createPoll(4500, 1000, [
  "sh", "-c", "cat /tmp/night_temp 2>/dev/null || echo 4500",
], (o) => parseInt(o.trim(), 10) || 4500);

// --- Состояния для рабочих ползунков в поповерах ---
const volVal = createPoll(0.5, 300, [
  "sh", "-c",
  "wpctl get-volume @DEFAULT_AUDIO_SINK@ | awk '{print ($2 > 1 ? 1 : $2)}'",
], (o) => parseFloat(o) || 0);

// --- Потоки приложений (микшер громкости как в pavucontrol -> Playback) ---
const sinkInputIds = createPoll([] as string[], 1500, [
  "sh", "-c",
  "pactl list sink-inputs short 2>/dev/null | awk '{print $1}'",
], (o) => o.trim().split("\n").filter(Boolean));

const sinkInputDetails = createPoll(
  {} as Record<string, { name: string; vol: number; muted: boolean }>,
  500,
  ["sh", "-c", "python3 ~/.config/ags/scripts/audio_streams.py"],
  (o) => {
    try { return JSON.parse(o); } catch { return {}; }
  },
);


const micVal = createPoll(0.5, 500, [
  "sh", "-c",
  "wpctl get-volume @DEFAULT_AUDIO_SOURCE@ | awk '{print ($2 > 1 ? 1 : $2)}'",
], (o) => parseFloat(o) || 0);

const lightVal = createPoll(0.8, 300, [
  "sh", "-c",
  "awk -v c=$(cat /sys/class/backlight/intel_backlight/brightness) -v m=$(cat /sys/class/backlight/intel_backlight/max_brightness) 'BEGIN {print c/m}'",
], (o) => parseFloat(o) || 0.5);

const nightLight = createPoll(false, 1000, [
  "sh", "-c", "pgrep -x hyprsunset >/dev/null && echo 1 || echo 0",
], (o) => o.trim() === "1");

const btDevices = createPoll([], 3000, [
  "sh", "-c",
  "bluetoothctl devices Paired 2>/dev/null | while read -r _ mac name; do conn=$(bluetoothctl info \"$mac\" 2>/dev/null | grep -q 'Connected: yes' && echo 1 || echo 0); echo \"$mac|$conn|$name\"; done",
], (o) => o.trim().split("\n").filter(Boolean).map((l) => {
    const [mac, conn, ...rest] = l.split("|");
    return { mac, connected: conn === "1", name: rest.join("|") };
  }));


// --- 8. Ваш кастомный USB-виджет ---
const usbData = createPoll(
  { text: "", tooltip: "" },
  1000,
  [
    "sh",
    "-c",
    'paths=($(findmnt -ln -o TARGET | grep \'^/run/media/rdf-2041/\')); count=${#paths[@]}; if [ $count -eq 0 ]; then echo \'{"text": "", "tooltip": ""}\'; exit 0; fi; idx=$(cat /tmp/active_usb_idx 2>/dev/null || echo 0); if [ $idx -ge $count ] || [ $idx -lt 0 ]; then idx=0; echo 0 > /tmp/active_usb_idx; fi; active_path=${paths[$idx]}; active_name=$(basename "$active_path"); echo "{\\"text\\": \\"  $active_name ($((idx+1))/$count)\\", \\"tooltip\\": \\"Путь: $active_path\\"}"',
  ],
  (out) => {
    try {
      return JSON.parse(out);
    } catch {
      return { text: "", tooltip: "" };
    }
  },
);

// --- 9. Ваш кастомный MPRIS-плеер ---
const mprisData = createPoll(
  { text: "", tooltip: "" },
  100,
  [
    "sh",
    "-c",
    'players=($(playerctl --list-all 2>/dev/null)); count=${#players[@]}; if [ $count -eq 0 ]; then echo \'{"text": "", "tooltip": ""}\'; exit 0; fi; idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); if [ $idx -ge $count ] || [ $idx -lt 0 ]; then idx=0; echo 0 > /tmp/active_player_idx; fi; active_player=${players[$idx]}; status=$(playerctl -p "$active_player" status 2>/dev/null); name_lower=$(echo "$active_player" | tr \'[:upper:]\' \'[:lower:]\'); text=$(playerctl -p "$active_player" metadata --format \'{{title}} - {{artist}}\' 2>/dev/null | sed \'s/"/\\\\"/g\'); if [ -z "$text" ] || [ "$text" = " - " ]; then text=$(playerctl -p "$active_player" metadata --format \'{{xesam:title}}\' 2>/dev/null | sed \'s/"/\\\\"/g\'); fi; if [ ${#text} -gt 40 ]; then text_short=$(echo "$text" | cut -c1-37)"..."; else text_short="$text"; fi; if [ "$status" = "Paused" ]; then icon="▶ "; else if [[ "$name_lower" == *spotify* ]]; then icon=" "; elif [[ "$name_lower" == *firefox* ]] || [[ "$name_lower" == *mozilla* ]]; then icon=" "; elif [[ "$name_lower" == *vlc* ]]; then icon=" 󰕼 "; else icon="🎵 "; fi; fi; pos_raw=$(playerctl -p "$active_player" position 2>/dev/null || echo 0); pos_sec=${pos_raw%%.*}; len_raw=$(playerctl -p "$active_player" metadata mpris:length 2>/dev/null || echo 0); len_sec=$((len_raw / 1000000)); if [ $len_sec -gt 0 ]; then time_str=$(printf "[%02d:%02d / %02d:%02d]" $((pos_sec / 60)) $((pos_sec % 60)) $((len_sec / 60)) $((len_sec % 60))); else time_str=$(printf "[%02d:%02d]" $((pos_sec / 60)) $((pos_sec % 60))); fi; echo "{\\"text\\": \\"$icon $text_short $time_str ($((idx+1))/$count)\\", \\"tooltip\\": \\"Плеер: $active_player\\\\nНазвание: $text\\\\nВремя: $time_str\\"}"',
  ],
  (out) => {
    try {
      return JSON.parse(out);
    } catch {
      return { text: "", tooltip: "" };
    }
  },
);

// --- 10. Рабочие столы Hyprland (под вашу Lua-сборку) ---
const wsState = createPoll(
  { active: 1, list: [1] },
  100,
  [
    "sh",
    "-c",
    'active=$(hyprctl activeworkspace -j | jq -r \'.id\'); list=$(hyprctl workspaces -j | jq -c \'[.[].id | select(. > 0)] | sort\'); echo "{\\"active\\": $active, \\"list\\": $list}"',
  ],
  (out) => {
    try {
      return JSON.parse(out);
    } catch {
      return { active: 1, list: [1] };
    }
  },
);

const btopTooltip = createPoll("Загрузка...", 2000, [
  "sh",
  "-c",
  "python3 ~/.config/ags/scripts/sysinfo_btop.py"
]);

const memTooltip = createPoll("Загрузка...", 2000, [
  "sh",
  "-c",
  "python3 ~/.config/ags/scripts/meminfo_btop.py"
]);

// --- Компонент системного трея (GTK4) ---
function SysTray() {
  const tray = Tray.get_default();
  const items = createBinding(tray, "items");

  return (
    <box cssClasses={["tray"]} spacing={0}>
      <For each={items}>
        {(item) => (
          <menubutton
            cssClasses={["tray-item"]}
            tooltipMarkup={createBinding(item, "tooltipMarkup")}
            menuModel={createBinding(item, "menuModel")}
            $={(self) => {
              self.insert_action_group("dbusmenu", item.actionGroup);
              const id = item.connect("notify::action-group", () => {
                self.insert_action_group("dbusmenu", item.actionGroup);
              });
              self.connect("destroy", () => item.disconnect(id));

              const lclick = new Gtk.GestureClick({
                button: 1,
                propagationPhase: Gtk.PropagationPhase.CAPTURE,
              });
              lclick.connect("pressed", () => {
                if (item.isMenu) self.popup();
                  else item.activate(0, 0);
              });
              self.add_controller(lclick);
            }}
          >
            <image gicon={createBinding(item, "gicon")} pixelSize={14} />
          </menubutton>
        )}
      </For>
    </box>
  );
}

function SmoothSlider({
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  width = 180,
}: {
    value: any;
    onChange: (val: number) => void;
    min?: number;
    max?: number;
    step?: number;
    width?: number;
  }) {
  let draggingUntil = 0;

  return (
    <slider
      hexpand
      widthRequest={width}
      min={min}
      max={max}
      step={step}
      $={(self) => {
        // Инициализация стартового значения
        const initVal = typeof value === "function" ? value.get() : value;
        if (typeof initVal === "number" && !Number.isNaN(initVal)) {
          self.set_value(initVal);
        }

        // Обновляем ползунок от опроса ТОЛЬКО когда пользователь его не тянет
        if (typeof value === "function" && value.subscribe) {
          const unsub = value.subscribe(() => {
            if (Date.now() < draggingUntil) return;
            const v = value.get();
            if (typeof v === "number" && !Number.isNaN(v) && Math.abs(self.get_value() - v) > 0.005) {
              self.set_value(v);
            }
          });
          self.connect("destroy", unsub);
        }

        // Запоминаем момент перетаскивания мышью или скроллом
        self.connect("change-value", (_, _scroll, val) => {
          draggingUntil = Date.now() + 1200;
          const clamped = Math.max(min, Math.min(max, val));
          self.set_value(clamped);
          onChange(clamped);
          return true;
        });
      }}
    />
  );
}

// --- Главная верхняя панель ---
export default function Bar(gdkmonitor: Gdk.Monitor) {
  const { TOP, LEFT, RIGHT } = Astal.WindowAnchor;

  return (
    <window
      visible
      name="bar"
      cssClasses={["Bar"]}
      gdkmonitor={gdkmonitor}
      exclusivity={Astal.Exclusivity.EXCLUSIVE}
      anchor={TOP | LEFT | RIGHT}
      application={app}
    >
      <centerbox cssClasses={["bar-container"]}>
        {/* === ЛЕВАЯ ЧАСТЬ === */}
        <box $type="start" spacing={6}>
          {/* Launcher */}
          <button
            cssClasses={["launcher"]}
            onClicked={() =>
              run(
                "rofi -show drun -theme-str 'window { location: center; anchor: center; y-offset: 0px; }'",
              )
            }
          >
            <label label=" 󰣇 " />
          </button>

          {/* Диспетчер процессов */}
          <button
            cssClasses={["procs"]}
            tooltipText="Диспетчер процессов"
            $={(self) => {
              const click = new Gtk.GestureClick({ button: 3 });
              click.connect("pressed", () => run("kitty sudo btop"));
              self.add_controller(click);
            }}
            onClicked={() => run("rofi -show 'Процессы'")}
          >
            <label label="" />
          </button>

          {/* Системный трей */}
          <SysTray />

          {/* Рабочие столы Hyprland (без пересоздания кнопок) */}
          <box cssClasses={["workspaces"]} spacing={2}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((id) => (
              <button
                visible={wsState((s) => s.list.includes(id) || s.active === id)}
                cssClasses={wsState((s) =>
                  s.active === id ? ["focused"] : [],
                )}
                onClicked={() =>
                  run(`hyprctl dispatch 'hl.dsp.focus({ workspace = ${id} })'`)
                }
              >
                <label label={String(id)} />
              </button>
            ))}
            <button
              cssClasses={["add-ws"]}
              onClicked={() =>
                run("hyprctl dispatch 'hl.dsp.focus({ workspace = \"+1\" })'")
              }
            >
              <label label="+" />
            </button>
          </box>

          {/* Кастомный USB-модуль */}
          <button
            cssClasses={["usb"]}
            visible={usbData((u) => u.text !== "")}
            tooltipText={usbData((u) => u.tooltip)}
            onClicked={() =>
              run(
                'paths=($(findmnt -ln -o TARGET | grep \'^/run/media/rdf-2041/\')); idx=$(cat /tmp/active_usb_idx 2>/dev/null || echo 0); active_path=${paths[$idx]}; [ -d "$active_path" ] && dolphin "$active_path"',
              )
            }
            $={(self) => {
              const rclick = new Gtk.GestureClick({ button: 3 });
              rclick.connect("pressed", () =>
                run(
                  'paths=($(findmnt -ln -o TARGET | grep \'^/run/media/rdf-2041/\')); idx=$(cat /tmp/active_usb_idx 2>/dev/null || echo 0); active_path=${paths[$idx]}; active_name=$(basename "$active_path"); if [ -n "$active_path" ]; then pkill -f "dolphin $active_path"; udiskie-umount "$active_path" && notify-send "USB-накопитель" "Диск $active_name успешно извлечен!"; echo 0 > /tmp/active_usb_idx; fi',
                ),
              );
              self.add_controller(rclick);

              const scroll = new Gtk.EventControllerScroll({
                flags: Gtk.EventControllerScrollFlags.VERTICAL,
              });
              scroll.connect("scroll", (_, _dx, dy) => {
                const dir = dy < 0 ? "+ 1" : "- 1 + count";
                run(
                  `paths=($(findmnt -ln -o TARGET | grep '^/run/media/rdf-2041/')); count=\${#paths[@]}; if [ $count -gt 1 ]; then idx=$(cat /tmp/active_usb_idx 2>/dev/null || echo 0); idx=$(( (idx ${dir}) % count )); echo $idx > /tmp/active_usb_idx; fi`,
                );
              });
              self.add_controller(scroll);
            }}
          >
            <label label={usbData((u) => u.text)} />
          </button>
        </box>

        <box $type="center" spacing={10}>
          {(() => {
            const mprisPopover = (
              <popover>
                <box orientation={Gtk.Orientation.VERTICAL} spacing={8} cssClasses={["popup-box"]}>
                  <label label={mprisDetail((d) => d.title)} wrap maxWidthChars={36} />

                  {/* Ползунок перемотки */}
                  <box spacing={8}>
                    <slider
                      hexpand
                      widthRequest={200}
                      min={0}
                      max={mprisDetail((d) => d.len)}
                      step={1}
                      value={mprisDetail((d) => d.pos)}
                      $={(self) => {
                        self.connect("change-value", (_, _scroll, val) => {
                          const sec = Math.max(0, Math.round(val));
                          run(`players=($(playerctl --list-all 2>/dev/null)); idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); playerctl -p "\${players[$idx]}" position ${sec}`);
                          return false;
                        });
                      }}
                    />
                    <label label={mprisDetail((d) => d.timeStr)} />
                  </box>

                  {/* Кнопки управления */}
                  <box spacing={12} halign={Gtk.Align.CENTER}>
                    <button onClicked={() => run('players=($(playerctl --list-all 2>/dev/null)); idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); playerctl -p "${players[$idx]}" previous')}>
                      <label label="  " />
                    </button>
                    <button onClicked={() => run('players=($(playerctl --list-all 2>/dev/null)); idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); playerctl -p "${players[$idx]}" play-pause')}>
                      <label label="  " />
                    </button>
                    <button onClicked={() => run('players=($(playerctl --list-all 2>/dev/null)); idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); playerctl -p "${players[$idx]}" next')}>
                      <label label="  " />
                    </button>
                  </box>

                  {/* Стабильный список плееров */}
                  <box orientation={Gtk.Orientation.VERTICAL} spacing={4}>
                    <For each={playerNames}>
                      {(pname, idx) => (
                        <button
                          cssClasses={mprisDetail((d) => (d.activeIdx === idx.get() ? ["focused"] : []))}
                          onClicked={() => run(`echo ${idx.get()} > /tmp/active_player_idx`)}
                        >
                          <label label={mprisDetail((d) => `${d.activeIdx === idx.get() ? "▶ " : ""}${pname.split('.')[2] || pname}`)} />
                        </button>
                      )}
                    </For>
                  </box>
                </box>
              </popover>
            ) as Gtk.Popover;

            return (
              <button
                cssClasses={["mpris"]}
                visible={mprisData((m) => m.text !== "")}
                tooltipText={mprisData((m) => m.tooltip)}
                onClicked={() =>
                  run(
                    'players=($(playerctl --list-all 2>/dev/null)); idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); active_player=${players[$idx]}; [ -n "$active_player" ] && playerctl -p "$active_player" play-pause',
                  )
                }
                $={(self) => {
                  mprisPopover.set_parent(self);
                  self.connect("destroy", () => mprisPopover.unparent());

                  const rclick = new Gtk.GestureClick({ button: 3 });
                  rclick.connect("pressed", () =>
                    run(
                      'players=($(playerctl --list-all 2>/dev/null)); idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); active_player=${players[$idx]}; [ -n "$active_player" ] && playerctl -p "$active_player" next',
                    ),
                  );
                  self.add_controller(rclick);

                  const mclick = new Gtk.GestureClick({ button: 2 });
                  mclick.connect("pressed", () =>
                    run(
                      'players=($(playerctl --list-all 2>/dev/null)); idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); active_player=${players[$idx]}; [ -n "$active_player" ] && playerctl -p "$active_player" previous',
                    ),
                  );
                  self.add_controller(mclick);

                  const sideClick = new Gtk.GestureClick({ button: 8 });
                  sideClick.connect("pressed", () => {
                    mprisPopover.popup();
                  });
                  self.add_controller(sideClick);

                  const scroll = new Gtk.EventControllerScroll({
                    flags: Gtk.EventControllerScrollFlags.VERTICAL,
                    propagationPhase: Gtk.PropagationPhase.CAPTURE,
                  });
                  scroll.connect("scroll", (_, _dx, dy) => {
                    const dir = dy < 0 ? "+ 1" : "- 1 + count";
                    run(
                      `players=($(playerctl --list-all 2>/dev/null)); count=\${#players[@]}; if [ $count -gt 1 ]; then idx=$(cat /tmp/active_player_idx 2>/dev/null || echo 0); idx=$(( (idx ${dir}) % count )); echo $idx > /tmp/active_player_idx; fi`,
                    );
                  });
                  self.add_controller(scroll);
                }}
              >
                <label label={mprisData((m) => m.text)} />
              </button>
            );
          })()}

          <label cssClasses={["uptime"]} label={uptime} />
          <label cssClasses={["battery"]} label={battery} />
          <button
            cssClasses={["clock"]}
            tooltipText={calTooltip}
            onClicked={() => setShowDate(!showDate.get())}
            $={(self) => {
              const rclick = new Gtk.GestureClick({
                button: 3,
                propagationPhase: Gtk.PropagationPhase.CAPTURE,
              });
              rclick.connect("pressed", () =>
                run(
                  "pkill yad || yad --calendar --width=250 --height=200 --undecorated --fixed --posx=830 --posy=45",
                ),
              );
              self.add_controller(rclick);

              const mclick = new Gtk.GestureClick({
                button: 2,
                propagationPhase: Gtk.PropagationPhase.CAPTURE,
              });
              mclick.connect("pressed", () => run("gnome-calendar"));
              self.add_controller(mclick);
            }}
          >
            <box>
              <label visible={showDate((d) => !d)} label={timeText} />
              <label visible={showDate} label={date} />
            </box>
          </button>

          <button
            cssClasses={["language"]}
            onClicked={() => run("hyprctl switchxkblayout all next")}
          >
            <label label={lang} />
          </button>
        </box>

        <box $type="end" spacing={8}>
          <button
            cssClasses={["cpu"]}
            tooltipMarkup={btopTooltip}
            onClicked={() => execAsync("kitty -e btop")}
          >
            <label label={cpu} />
          </button>
          <button
            cssClasses={["gpu"]}
            tooltipMarkup={btopTooltip}
            onClicked={() => execAsync("kitty -e btop")}
          >
            <label label={gpu} />
          </button>

          <button
            cssClasses={["memory"]}
            tooltipMarkup={memTooltip}
            onClicked={() => execAsync("kitty -e btop")}
          >
            <label label={ram} />
          </button>


          {/* ЗВУК */}
          <menubutton
            cssClasses={["volume"]}
            $={(self) => {
              const scroll = new Gtk.EventControllerScroll({ flags: Gtk.EventControllerScrollFlags.VERTICAL, propagationPhase: Gtk.PropagationPhase.CAPTURE });
              scroll.connect("scroll", (_, _dx, dy) => {
                if (dy < 0) run("V=$(wpctl get-volume @DEFAULT_AUDIO_SINK@ | awk '{print int($2*100)}'); NEW=$(( ((V + 4) / 5) * 5 + 5 )); [ $NEW -le 100 ] && wpctl set-volume @DEFAULT_AUDIO_SINK@ ${NEW}%");
                  else run("V=$(wpctl get-volume @DEFAULT_AUDIO_SINK@ | awk '{print int($2*100)}'); NEW=$(( ((V - 1) / 5) * 5 )); [ $NEW -ge 0 ] && wpctl set-volume @DEFAULT_AUDIO_SINK@ ${NEW}% || wpctl set-volume @DEFAULT_AUDIO_SINK@ 0%");
              });
              self.add_controller(scroll);
            }}
          >
            <label label={audioOut} />
            <popover>
              <box orientation={Gtk.Orientation.VERTICAL} spacing={8} cssClasses={["popup-box"]}>
                <box spacing={8}>
                  <button onClicked={() => run("wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle")}>
                    <label label="♪" />
                  </button>
                  <SmoothSlider
                    width={160}
                    value={volVal}
                    onChange={(val) => run(`wpctl set-volume @DEFAULT_AUDIO_SINK@ ${Math.round(val * 100)}%`)}
                  />
                </box>
                {/* Громкость отдельных программ (Playback) */}
                <box orientation={Gtk.Orientation.VERTICAL} spacing={6}>
                  <For each={sinkInputIds}>
                    {(sid) => (
                      <box
                        orientation={Gtk.Orientation.VERTICAL}
                        spacing={2}
                        visible={sinkInputDetails((d) => Boolean(d[sid]))}
                      >
                        <box spacing={6}>
                          <button
                            onClicked={() => run(`pactl set-sink-input-mute ${sid} toggle`)}
                          >
                            <label
                              label={sinkInputDetails((d) => (d[String(sid)]?.muted ? "✕" : "♪"))}
                            />
                          </button>
                          <label
                            hexpand
                            halign={Gtk.Align.START}
                            label={sinkInputDetails((d) => d[sid]?.name || "")}
                          />
                          <label
                            label={sinkInputDetails((d) => `${Math.round((d[sid]?.vol ?? 0) * 100)}%`)}
                          />
                        </box>
                        <SmoothSlider
                          width={180}
                          value={sinkInputDetails((d) => d[String(sid)]?.vol ?? 0.5)}
                          onChange={(val) => run(`pactl set-sink-input-volume ${sid} ${Math.round(val * 100)}%`)}
                        />
                      </box>
                    )}
                  </For>
                </box>

                <button onClicked={() => execAsync("pavucontrol")}>
                  <label label="Открыть Pavucontrol" />
                </button>
              </box>
            </popover>
          </menubutton>

          {/* МИКРОФОН */}
          <menubutton cssClasses={["mic"]}>
            <label label={audioIn} />
            <popover>
              <box orientation={Gtk.Orientation.VERTICAL} spacing={8} cssClasses={["popup-box"]}>
                <box spacing={8}>
                  <button onClicked={() => run("wpctl set-mute @DEFAULT_AUDIO_SOURCE@ toggle")}>
                    <label label="  " />
                  </button>
                  <SmoothSlider
                    width={160}
                    value={micVal}
                    onChange={(val) => run(`wpctl set-volume @DEFAULT_AUDIO_SOURCE@ ${Math.round(val * 100)}%`)}
                  />



                </box>
              </box>
            </popover>
          </menubutton>

          {/* ЯРКОСТЬ ЭКРАНА */}
          <menubutton
            cssClasses={["backlight"]}
            $={(self) => {
              const scroll = new Gtk.EventControllerScroll({ flags: Gtk.EventControllerScrollFlags.BOTH_AXES, propagationPhase: Gtk.PropagationPhase.CAPTURE });
              scroll.connect("scroll", (_, _dx, dy) => {
                if (dy !== 0) run(dy < 0 ? "brightnessctl -d intel_backlight set +5%" : "brightnessctl -d intel_backlight set 5%-");
                return true;
              });
              self.add_controller(scroll);
            }}
          >
            <label label={backlight} />
            <popover>
              <box orientation={Gtk.Orientation.VERTICAL} spacing={8} cssClasses={["popup-box"]}>
                {/* Ползунок яркости экрана */}
                <box spacing={8}>
                  <label label="☀" />
                  <SmoothSlider
                    width={160}
                    min={0.02}
                    value={lightVal}
                    onChange={(val) =>
                      run(`brightnessctl -d intel_backlight set ${Math.round(val * 100)}%`)
                    }
                  />
                </box>

                {/* Кнопка Вкл/Выкл ночного света */}
                <button
                  cssClasses={nightLight((on) => (on ? ["focused"] : []))}
                  onClicked={() =>
                    run(
                      'if pgrep -x hyprsunset >/dev/null; then pkill -x hyprsunset; else T=$(cat /tmp/night_temp 2>/dev/null || echo 4500); hyprsunset -t "$T" >/dev/null 2>&1 & fi',
                    )
                  }
                >
                  <label
                    label={nightLight((on) =>
                      on ? "☾ Ночной свет: Вкл" : "☾ Ночной свет: Выкл",
                    )}
                  />
                </button>

                {/* Ползунок цветовой температуры (2500K — 6500K) */}
                <box orientation={Gtk.Orientation.VERTICAL} spacing={2}>
                  <box spacing={6}>
                    <label label="Теплота:" hexpand halign={Gtk.Align.START} />
                    <label label={nightTemp((t) => `${t}K`)} />
                  </box>
                  <SmoothSlider
                    width={180}
                    min={2500}
                    max={6500}
                    step={100}
                    value={nightTemp}
                    onChange={(val) => {
                      const k = Math.round(val / 100) * 100;
                      run(
                        `echo ${k} > /tmp/night_temp; if pgrep -x hyprsunset >/dev/null; then hyprctl hyprsunset temperature ${k}; else hyprsunset -t ${k} >/dev/null 2>&1 & fi`,
                      );
                    }}
                  />
                </box>
              </box>
            </popover>
          </menubutton>

          {/* BLUETOOTH */}
          <menubutton cssClasses={["bluetooth"]} tooltipText={btData((b) => b.tooltip)}>
            <label label={btData((b) => b.text)} />
            <popover>
              <box orientation={Gtk.Orientation.VERTICAL} spacing={6} cssClasses={["popup-box"]}>
                <button onClicked={() => run("bluetoothctl show | grep -q 'Powered: yes' && bluetoothctl power off || bluetoothctl power on")}>
                  <label label="   Вкл / Выкл адаптер" />
                </button>
                <For each={btDevices}>
                  {(dev) => (
                    <button onClicked={() => run(`bluetoothctl ${dev.connected ? "disconnect" : "connect"} ${dev.mac}`)}>
                      <label label={`${dev.connected ? "  " : "  "} ${dev.name}`} />
                    </button>
                  )}
                </For>
                <button onClicked={() => execAsync("blueman-manager")}>
                  <label label="Blueman Manager..." />
                </button>
              </box>
            </popover>
          </menubutton>

          <button
            cssClasses={["power"]}
            onClicked={() => run("~/.config/ags/scripts/powermenu.sh")}
          >
            <label label="⏻" />
          </button>
        </box>
      </centerbox>
    </window>
  );
}
