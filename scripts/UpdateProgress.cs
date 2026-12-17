using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Windows.Forms;

internal sealed class UpdateProgress : Form
{
    private readonly Timer timer = new Timer { Interval = 16 };
    private readonly Stopwatch clock = Stopwatch.StartNew();

    private UpdateProgress(Process installer)
    {
        Text = "Обновление Swayin";
        AccessibleName = Text;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(380, 138);
        BackColor = Color.FromArgb(30, 31, 34);
        DoubleBuffered = true;
        using (var shape = new GraphicsPath())
        {
            shape.AddArc(0, 0, 36, 36, 180, 90);
            shape.AddArc(344, 0, 36, 36, 270, 90);
            shape.AddArc(344, 102, 36, 36, 0, 90);
            shape.AddArc(0, 102, 36, 36, 90, 90);
            shape.CloseFigure();
            Region = new Region(shape);
        }
        timer.Tick += delegate {
            if (installer.HasExited || !File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "updating")))
                Close();
            else
                Invalidate(new Rectangle(26, 96, 328, 14));
        };
        timer.Start();
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var title = new Font("Segoe UI", 21, FontStyle.Bold, GraphicsUnit.Pixel))
        using (var subtitle = new Font("Segoe UI", 15, GraphicsUnit.Pixel))
        {
            g.DrawString("Обновляем Swayin", title, Brushes.White, 25, 21);
            g.DrawString("Плеер откроется автоматически", subtitle, Brushes.LightGray, 26, 56);
        }
        // NSIS does not expose a byte count during silent extraction.
        double phase = clock.Elapsed.TotalSeconds * Math.PI;
        float x = 32 + (float)(109 * (1 - Math.Cos(phase)));
        using (var track = new Pen(Color.FromArgb(65, 66, 70), 6))
        using (var fill = new Pen(Color.FromArgb(48, 203, 128), 6))
        {
            track.StartCap = track.EndCap = fill.StartCap = fill.EndCap = LineCap.Round;
            g.DrawLine(track, 32, 103, 348, 103);
            g.DrawLine(fill, x, 103, x + 98, 103);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) timer.Dispose();
        base.Dispose(disposing);
    }

    [STAThread]
    static void Main(string[] args)
    {
        int pid;
        if (args.Length != 1 || !Int32.TryParse(args[0], out pid)) return;
        try
        {
            using (var installer = Process.GetProcessById(pid))
            using (var window = new UpdateProgress(installer))
                Application.Run(window);
        }
        catch (ArgumentException) { } // Installer already finished.
    }
}
