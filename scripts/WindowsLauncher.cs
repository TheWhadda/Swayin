using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using System.Reflection;
using System.Security.Cryptography;

[assembly: AssemblyTitle("Swayin")]
[assembly: AssemblyProduct("Swayin")]

internal static class WindowsLauncher
{
    // Hold a read-only handle until Windows has opened the verified image.
    internal static bool Apply(string file, string expected, Action<ProcessStartInfo> start)
    {
        using (var stream = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
        using (var sha = SHA256.Create())
        {
            string hash = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
            if (!String.Equals(hash, expected, StringComparison.OrdinalIgnoreCase)) return false;
            start(new ProcessStartInfo(file, "/S --updated --force-run") {
                WorkingDirectory = Path.GetDirectoryName(file),
                UseShellExecute = false
            });
            return true;
        }
    }

    private static bool WaitForExit(int pid)
    {
        try
        {
            using (var app = Process.GetProcessById(pid))
                return app.WaitForExit(30000);
        }
        catch (ArgumentException) { return true; } // Already closed.
    }

    [STAThread]
    static int Main(string[] args)
    {
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        string player = Path.Combine(folder, "Swayin.exe");
        try
        {
            if (args.Length > 0 && args[0] == "--apply-update")
            {
                int pid;
                if (args.Length != 3 || !Int32.TryParse(args[1], out pid) || pid <= 0) return 2;
                try
                {
                    if (!WaitForExit(pid))
                    {
                        MessageBox.Show("Swayin is still running. Check for updates again in Settings.",
                            "Update postponed", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        return 3;
                    }
                    string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "Swayin", "Updates", "pending.exe");
                    if (Apply(file, args[2], info => Process.Start(info))) return 0;
                }
                catch (Exception error)
                {
                    Trace.TraceWarning(error.Message);
                }
                MessageBox.Show("Swayin will reopen with the installed version.",
                    "Could not install update", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            // Only forward Swayin's lyrics switch, never arbitrary Chromium flags.
            bool lyrics = Array.Exists(args, arg => arg == "lyrics" || arg == "--lyrics");
            Process.Start(new ProcessStartInfo(player, lyrics ? "--lyrics" : "") {
                WorkingDirectory = folder,
                UseShellExecute = false
            });
            return 0;
        }
        catch (System.ComponentModel.Win32Exception)
        {
            MessageBox.Show("If an update is still installing, wait for it to finish. Otherwise, reinstall Swayin.",
                "Could not open Swayin", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
