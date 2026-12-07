# Ekran görüntüsü yardımcısı: Atölye dışında da çalışan kısayol (Ctrl+Alt+S) ve panoya gelen görüntüler.
# stdout: satır başına bir JSON. {"type":"ready","hotkey":true} · {"type":"hotkey"} · {"type":"clipboard","seq":n}
#         {"type":"saved","id":"…","path":"…"} veya {"type":"saved","id":"…","error":"…"}
# stdin:  {"id":"…","save":"<png yolu>"} panodaki görüntüyü PNG olarak kaydeder.
#         {"id":"…","hotkey":"on|off"} kısayolu açar ya da bırakır ({"type":"ready",…} yeniden yazılır). stdin kapanınca çıkar.
#         {"id":"…","phone":"<MOD_* bayrakları>,<sanal tuş>|off"} Telefon Ekranı kısayolunu alır ya da bırakır → {"type":"phone-hotkey"}.
# Tuş içerikleri okunmaz; yalnızca bu iki kısayol kaydedilir. Pano yalnızca "görüntü var mı" diye bakılır.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms -TypeDefinition @'
using System;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public class AtolyeScreenKeys : Form {
  [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint key);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hWnd, int id);
  [DllImport("user32.dll", SetLastError = true)] static extern bool AddClipboardFormatListener(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool RemoveClipboardFormatListener(IntPtr hWnd);
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  const int WM_HOTKEY = 0x0312, WM_CLIPBOARDUPDATE = 0x031D, HOTKEY = 1, PHONE = 2;
  const uint MOD_ALT = 1, MOD_CONTROL = 2, MOD_NOREPEAT = 0x4000;

  static readonly object writeLock = new object();
  static void Say(string json) { lock (writeLock) { Console.Out.WriteLine(json); Console.Out.Flush(); } }
  static string Quote(string text) { return "\"" + (text ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ") + "\""; }

  AtolyeScreenKeys() { ShowInTaskbar = false; FormBorderStyle = FormBorderStyle.None; Opacity = 0; Width = 0; Height = 0; }
  protected override void SetVisibleCore(bool value) { if (!IsHandleCreated) CreateHandle(); base.SetVisibleCore(false); }
  bool hotkey, clipboard, phone;
  void Report() { Say("{\"type\":\"ready\",\"hotkey\":" + (hotkey ? "true" : "false") + ",\"clipboard\":" + (clipboard ? "true" : "false") + ",\"phone\":" + (phone ? "true" : "false") + "}"); }
  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    hotkey = RegisterHotKey(Handle, HOTKEY, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.S);
    clipboard = AddClipboardFormatListener(Handle);
    Report();
  }
  void Hotkey(bool on) {
    if (on && !hotkey) hotkey = RegisterHotKey(Handle, HOTKEY, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.S);
    else if (!on && hotkey) { UnregisterHotKey(Handle, HOTKEY); hotkey = false; }
    Report();
  }
  void Phone(string spec) {
    if (phone) { UnregisterHotKey(Handle, PHONE); phone = false; }
    var parts = spec.Split(',');
    uint modifiers, key;
    if (spec != "off" && parts.Length == 2 && uint.TryParse(parts[0], out modifiers) && uint.TryParse(parts[1], out key))
      phone = RegisterHotKey(Handle, PHONE, (modifiers & 15) | MOD_NOREPEAT, key);
    Report();
  }
  protected override void WndProc(ref Message m) {
    if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == HOTKEY) Say("{\"type\":\"hotkey\"}");
    else if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == PHONE) Say("{\"type\":\"phone-hotkey\"}");
    else if (m.Msg == WM_CLIPBOARDUPDATE) {
      // Another program may hold the clipboard for a moment; a missed check only skips one offer.
      try { if (Clipboard.ContainsImage()) Say("{\"type\":\"clipboard\",\"seq\":" + GetClipboardSequenceNumber() + "}"); } catch { }
    }
    base.WndProc(ref m);
  }
  protected override void OnFormClosed(FormClosedEventArgs e) { UnregisterHotKey(Handle, HOTKEY); UnregisterHotKey(Handle, PHONE); RemoveClipboardFormatListener(Handle); base.OnFormClosed(e); }

  void Save(string id, string file) {
    try {
      var image = Clipboard.GetImage();
      if (image == null) { Say("{\"type\":\"saved\",\"id\":" + Quote(id) + ",\"error\":\"empty\"}"); return; }
      using (image) image.Save(file, ImageFormat.Png);
      Say("{\"type\":\"saved\",\"id\":" + Quote(id) + ",\"path\":" + Quote(file) + "}");
    } catch (Exception error) { Say("{\"type\":\"saved\",\"id\":" + Quote(id) + ",\"error\":" + Quote(error.Message) + "}"); }
  }

  public static void Run() {
    var form = new AtolyeScreenKeys();
    form.CreateControl();
    var handle = form.Handle;
    var reader = new Thread(() => {
      string line;
      while ((line = Console.In.ReadLine()) != null) {
        // {"id":"…","save":"…"}: a tiny fixed shape written by screen-keys.mjs.
        var id = Field(line, "id"); var file = Field(line, "save"); var hotkey = Field(line, "hotkey"); var phone = Field(line, "phone");
        if (id != null && file != null) form.BeginInvoke(new Action(() => form.Save(id, file)));
        else if (hotkey != null) form.BeginInvoke(new Action(() => form.Hotkey(hotkey == "on")));
        else if (phone != null) form.BeginInvoke(new Action(() => form.Phone(phone)));
      }
      form.BeginInvoke(new Action(() => form.Close()));
    });
    reader.IsBackground = true; reader.Start();
    Application.Run(form);
  }
  static string Field(string json, string name) {
    var key = "\"" + name + "\":\"";
    var start = json.IndexOf(key);
    if (start < 0) return null;
    start += key.Length;
    var text = new System.Text.StringBuilder();
    for (var i = start; i < json.Length; i++) {
      var c = json[i];
      if (c == '\\' && i + 1 < json.Length) { text.Append(json[++i]); continue; }
      if (c == '"') return text.ToString();
      text.Append(c);
    }
    return null;
  }
}
'@

[AtolyeScreenKeys]::Run()
