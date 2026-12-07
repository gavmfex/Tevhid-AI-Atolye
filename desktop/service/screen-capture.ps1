# Canlı Ekranlar yardımcı süreci: pencere listesi ve pencere görüntüsü yakalama.
# stdin: satır başına bir JSON komut. stdout: satır başına bir JSON yanıt.
#   {"id":1,"cmd":"list"}
#   {"id":2,"cmd":"grab","hwnd":123,"maxWidth":1280,"quality":70}
#   {"id":3,"cmd":"png","hwnd":123}            (tam çözünürlük, AI'a göstermek için)
#   {"id":4,"cmd":"focus","hwnd":123}
#   {"id":5,"cmd":"clipboard-swap","text":"…"} (emülatöre Türkçe yazı: panoyu yedekle, metni koy)
#   {"id":6,"cmd":"clipboard-restore"}         (yedeklenen pano içeriğini geri koy)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class AtolyeCapture {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);

  static string Esc(string s) {
    var b = new StringBuilder();
    foreach (var c in s) {
      if (c == '"' || c == '\\') { b.Append('\\'); b.Append(c); }
      else if (c < 32) b.AppendFormat("\\u{0:x4}", (int)c);
      else b.Append(c);
    }
    return b.ToString();
  }

  public static string List() {
    var items = new List<string>();
    var self = Process.GetCurrentProcess().Id;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;          // GW_OWNER: skip owned popups
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;                           // WS_EX_TOOLWINDOW
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      int len = GetWindowTextLength(h); if (len == 0) return true;
      var sb = new StringBuilder(len + 1); GetWindowText(h, sb, sb.Capacity);
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == self) return true;
      string name = ""; try { name = Process.GetProcessById((int)pid).ProcessName; } catch { }
      RECT r; GetClientRect(h, out r);
      items.Add(String.Format("{{\"hwnd\":{0},\"title\":\"{1}\",\"process\":\"{2}\",\"pid\":{3},\"width\":{4},\"height\":{5},\"minimized\":{6}}}",
        h.ToInt64(), Esc(sb.ToString()), Esc(name), pid, r.Right, r.Bottom, IsIconic(h) ? "true" : "false"));
      return true;
    }, IntPtr.Zero);
    return "[" + String.Join(",", items) + "]";
  }

  static Bitmap Capture(IntPtr h) {
    if (!IsWindow(h)) throw new Exception("window-gone");
    if (IsIconic(h)) throw new Exception("minimized");
    RECT r; GetClientRect(h, out r);
    int w = r.Right, ht = r.Bottom;
    if (w < 2 || ht < 2) throw new Exception("empty");
    var bmp = new Bitmap(w, ht, PixelFormat.Format32bppRgb);
    using (var g = Graphics.FromImage(bmp)) {
      var hdc = g.GetHdc();
      try { PrintWindow(h, hdc, 3); } finally { g.ReleaseHdc(hdc); }      // PW_CLIENTONLY | PW_RENDERFULLCONTENT
    }
    return bmp;
  }

  static ImageCodecInfo jpeg;
  public static string Grab(long hwnd, int maxWidth, long quality) {
    using (var bmp = Capture(new IntPtr(hwnd))) {
      Bitmap output = bmp;
      if (maxWidth > 0 && bmp.Width > maxWidth) {
        int nh = (int)Math.Round(bmp.Height * (double)maxWidth / bmp.Width);
        output = new Bitmap(maxWidth, nh, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(output)) {
          g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
          g.DrawImage(bmp, 0, 0, maxWidth, nh);
        }
      }
      try {
        if (jpeg == null) foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
        var ps = new EncoderParameters(1); ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
        using (var ms = new MemoryStream()) {
          output.Save(ms, jpeg, ps);
          return String.Format("\"width\":{0},\"height\":{1},\"sourceWidth\":{2},\"sourceHeight\":{3},\"data\":\"{4}\"", output.Width, output.Height, bmp.Width, bmp.Height, Convert.ToBase64String(ms.ToArray()));
        }
      } finally { if (output != bmp) output.Dispose(); }
    }
  }

  public static string Png(long hwnd) {
    using (var bmp = Capture(new IntPtr(hwnd))) using (var ms = new MemoryStream()) {
      bmp.Save(ms, ImageFormat.Png);
      return String.Format("\"width\":{0},\"height\":{1},\"data\":\"{2}\"", bmp.Width, bmp.Height, Convert.ToBase64String(ms.ToArray()));
    }
  }

  public static void Focus(long hwnd) {
    var h = new IntPtr(hwnd);
    if (IsIconic(h)) ShowWindow(h, 9);   // SW_RESTORE
    SetForegroundWindow(h);
  }
}
'@

Add-Type -AssemblyName System.Windows.Forms
$script:savedClipboard = $null
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $id = 0
  try {
    $req = $line | ConvertFrom-Json
    $id = [int]$req.id
    switch ($req.cmd) {
      'list' { $body = '"windows":' + [AtolyeCapture]::List() }
      'grab' { $body = [AtolyeCapture]::Grab([long]$req.hwnd, [int]$req.maxWidth, [long]$req.quality) }
      'png' { $body = [AtolyeCapture]::Png([long]$req.hwnd) }
      'focus' { [AtolyeCapture]::Focus([long]$req.hwnd); $body = '"ok":true' }
      'clipboard-swap' {
        # Görsel ve dosya listesi dahil tüm biçimleri kopyala; metin yazıldıktan sonra geri konur.
        $old = [System.Windows.Forms.Clipboard]::GetDataObject()
        $copy = New-Object System.Windows.Forms.DataObject
        if ($old) { foreach ($format in $old.GetFormats($false)) { try { $data = $old.GetData($format); if ($null -ne $data) { $copy.SetData($format, $data) } } catch { } } }
        $script:savedClipboard = $copy
        [System.Windows.Forms.Clipboard]::SetText([string]$req.text)
        $body = '"ok":true'
      }
      'clipboard-restore' {
        if ($script:savedClipboard -and $script:savedClipboard.GetFormats().Count -gt 0) { [System.Windows.Forms.Clipboard]::SetDataObject($script:savedClipboard, $true) }
        $script:savedClipboard = $null
        $body = '"ok":true'
      }
      default { throw "unknown command" }
    }
    [Console]::Out.WriteLine('{"id":' + $id + ',' + $body + '}')
  } catch {
    $message = $_.Exception.InnerException.Message; if (-not $message) { $message = $_.Exception.Message }
    [Console]::Out.WriteLine('{"id":' + $id + ',"error":' + (ConvertTo-Json ([string]$message) -Compress) + '}')
  }
  [Console]::Out.Flush()
}
