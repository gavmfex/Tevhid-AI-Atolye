# Ekran alanı yakalama: tüm ekranları dondurur, kullanıcı fareyle bir alan seçer.
# stdout: tek satır JSON. {"width":…,"height":…,"data":"<png base64>"} veya {"cancelled":true}
# Sürükle: alan seç · Esc veya sağ tık: vazgeç.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class AtolyeRegion : Form {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

  readonly Bitmap screen;
  readonly Rectangle bounds;
  Point start, end;
  bool dragging, chosen;

  AtolyeRegion(Bitmap screen, Rectangle bounds) {
    this.screen = screen; this.bounds = bounds;
    AutoScaleMode = AutoScaleMode.None;
    FormBorderStyle = FormBorderStyle.None;
    StartPosition = FormStartPosition.Manual;
    Bounds = bounds;
    TopMost = true; ShowInTaskbar = false; KeyPreview = true;
    DoubleBuffered = true;
    Cursor = Cursors.Cross;
    Text = "At\u00f6lye ekran alan\u0131";
  }

  Rectangle Selection() {
    return Rectangle.FromLTRB(Math.Min(start.X, end.X), Math.Min(start.Y, end.Y), Math.Max(start.X, end.X), Math.Max(start.Y, end.Y));
  }

  protected override void OnShown(EventArgs e) {
    base.OnShown(e);
    // A background process may not take the foreground; a synthetic Alt press lifts that lock so Esc works.
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(Handle); Activate();
  }
  protected override void OnKeyDown(KeyEventArgs e) { if (e.KeyCode == Keys.Escape) Close(); }
  protected override void OnMouseDown(MouseEventArgs e) {
    if (e.Button == MouseButtons.Right) { Close(); return; }
    if (e.Button != MouseButtons.Left) return;
    start = end = e.Location; dragging = true; Invalidate();
  }
  protected override void OnMouseMove(MouseEventArgs e) { if (dragging) { end = e.Location; Invalidate(); } }
  protected override void OnMouseUp(MouseEventArgs e) {
    if (!dragging || e.Button != MouseButtons.Left) return;
    dragging = false; end = e.Location;
    var area = Selection();
    if (area.Width >= 4 && area.Height >= 4) { chosen = true; Close(); } else Invalidate();
  }
  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics;
    g.DrawImageUnscaled(screen, 0, 0);
    var area = Selection();
    using (var shade = new Region(ClientRectangle)) using (var dim = new SolidBrush(Color.FromArgb(110, 0, 0, 0))) {
      if (dragging && area.Width > 0 && area.Height > 0) shade.Exclude(area);
      g.FillRegion(dim, shade);
    }
    if (dragging && area.Width > 0 && area.Height > 0) {
      using (var pen = new Pen(Color.FromArgb(255, 255, 196, 64), 1)) g.DrawRectangle(pen, area.X, area.Y, area.Width - 1, area.Height - 1);
      var label = area.Width + " \u00d7 " + area.Height;
      using (var font = new Font("Segoe UI", 9f)) {
        var size = g.MeasureString(label, font);
        float y = area.Y - size.Height - 4; if (y < 0) y = area.Bottom + 4;
        using (var back = new SolidBrush(Color.FromArgb(200, 20, 20, 20))) g.FillRectangle(back, area.X, y, size.Width + 8, size.Height);
        g.DrawString(label, font, Brushes.White, area.X + 4, y);
      }
    } else {
      var hint = "Yakalamak i\u00e7in bir alan s\u00fcr\u00fckleyin \u00b7 Esc veya sa\u011f t\u0131k: vazge\u00e7";
      using (var font = new Font("Segoe UI", 11f)) {
        var size = g.MeasureString(hint, font);
        var primary = Screen.PrimaryScreen.Bounds;
        float x = primary.X - bounds.X + (primary.Width - size.Width) / 2, y = primary.Y - bounds.Y + 24;
        using (var back = new SolidBrush(Color.FromArgb(210, 20, 20, 20))) g.FillRectangle(back, x - 12, y - 6, size.Width + 24, size.Height + 12);
        g.DrawString(hint, font, Brushes.White, x, y);
      }
    }
  }

  public static string Run() {
    // Physical pixels on every monitor, whatever its scaling (per-monitor v2, else system aware).
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { SetProcessDPIAware(); }
    var bounds = new Rectangle(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));
    using (var screen = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(screen)) g.CopyFromScreen(bounds.X, bounds.Y, 0, 0, bounds.Size, CopyPixelOperation.SourceCopy);
      using (var form = new AtolyeRegion(screen, bounds)) {
        Application.Run(form);
        if (!form.chosen) return "{\"cancelled\":true}";
        var area = Rectangle.Intersect(form.Selection(), new Rectangle(0, 0, bounds.Width, bounds.Height));
        using (var part = screen.Clone(area, PixelFormat.Format24bppRgb)) using (var ms = new MemoryStream()) {
          part.Save(ms, ImageFormat.Png);
          return String.Format("{{\"width\":{0},\"height\":{1},\"data\":\"{2}\"}}", area.Width, area.Height, Convert.ToBase64String(ms.ToArray()));
        }
      }
    }
  }
}
'@

try {
  [Console]::Out.WriteLine([AtolyeRegion]::Run())
} catch {
  $message = $_.Exception.InnerException.Message; if (-not $message) { $message = $_.Exception.Message }
  [Console]::Out.WriteLine('{"error":' + (ConvertTo-Json ([string]$message) -Compress) + '}')
}
