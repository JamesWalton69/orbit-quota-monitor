// orbit-tray.cs — Orbit Quota Monitor tray host (raw Win32, no WinForms / no GDI+).
// GUI-subsystem exe: no console window. It starts orbit-core.cjs fully detached
// (DETACHED_PROCESS + stdout/stderr to orbit-server.log), so no terminal / conhost
// is ever created for it either.
//
// Build with build-orbit-tray.ps1 (uses the built-in .NET Framework csc.exe, C# 5).

using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class OrbitTray
{
    const string MutexName = "Local\\OrbitLocalQuotaTrayApp";
    const string WindowClassName = "OrbitQuotaTrayWnd";
    const string DashboardUrl = "http://127.0.0.1:3456";
    const int ServerPort = 3456;
    const string ServerScriptName = "orbit-core.cjs";
    const string LogFileName = "orbit-server.log";
    const uint TrayIconId = 1;
    const uint TimerId = 1;

    // Node flags keep V8's heap and young generation small; the server only does light JSON/HTTP work.
    const string NodeFlags = "--max-old-space-size=48 --max-semi-space-size=1 --optimize-for-size";

    // Window / tray messages
    const uint WM_DESTROY = 0x0002;
    const uint WM_COMMAND = 0x0111;
    const uint WM_TIMER = 0x0113;
    const uint WM_TRAYICON = 0x8000 + 1; // WM_APP + 1
    const int WM_LBUTTONUP = 0x0202;
    const int WM_RBUTTONUP = 0x0205;
    const int WM_CONTEXTMENU = 0x007B;

    // Menu commands
    const int CMD_OPEN = 1;
    const int CMD_START = 2;
    const int CMD_STOP = 3;
    const int CMD_RESTART = 4;
    const int CMD_QUIT = 5;

    // Menu flags
    const uint MF_STRING = 0x0000;
    const uint MF_GRAYED = 0x0001;
    const uint MF_SEPARATOR = 0x0800;
    const uint TPM_RIGHTBUTTON = 0x0002;
    const uint TPM_NONOTIFY = 0x0080;
    const uint TPM_RETURNCMD = 0x0100;

    // Shell_NotifyIcon
    const uint NIM_ADD = 0;
    const uint NIM_MODIFY = 1;
    const uint NIM_DELETE = 2;
    const uint NIF_MESSAGE = 0x01;
    const uint NIF_ICON = 0x02;
    const uint NIF_TIP = 0x04;

    // Icons
    const uint IMAGE_ICON = 1;
    const uint LR_LOADFROMFILE = 0x0010;

    // CreateProcess
    const uint DETACHED_PROCESS = 0x00000008;
    const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;
    const uint STARTF_USESTDHANDLES = 0x00000100;
    const uint FILE_APPEND_DATA = 0x00000004;
    const uint FILE_SHARE_READ = 0x00000001;
    const uint FILE_SHARE_WRITE = 0x00000002;
    const uint OPEN_ALWAYS = 4;
    const uint FILE_ATTRIBUTE_NORMAL = 0x80;

    static string projectDir;
    static string serverScript;
    static string nodeExe;
    static string logFile;
    static int serverPid = 0;

    static IntPtr hwnd = IntPtr.Zero;
    static IntPtr hIconOn = IntPtr.Zero;
    static IntPtr hIconOff = IntPtr.Zero;
    static uint taskbarCreatedMsg = 0;
    static WndProcDelegate wndProcDelegate;
    static Mutex mutex;

    delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WNDCLASSEXW
    {
        public uint cbSize;
        public uint style;
        public IntPtr lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public IntPtr hInstance;
        public IntPtr hIcon;
        public IntPtr hCursor;
        public IntPtr hbrBackground;
        public string lpszMenuName;
        public string lpszClassName;
        public IntPtr hIconSm;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int ptX;
        public int ptY;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NOTIFYICONDATAW
    {
        public int cbSize;
        public IntPtr hWnd;
        public uint uID;
        public uint uFlags;
        public uint uCallbackMessage;
        public IntPtr hIcon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string szTip;
        public uint dwState;
        public uint dwStateMask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
        public string szInfo;
        public uint uVersion;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
        public string szInfoTitle;
        public uint dwInfoFlags;
        public Guid guidItem;
        public IntPtr hBalloonIcon;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SECURITY_ATTRIBUTES
    {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public bool bInheritHandle;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr GetModuleHandleW(string lpModuleName);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(
        string lpApplicationName,
        StringBuilder lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        string lpCurrentDirectory,
        ref STARTUPINFO lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFile(
        string lpFileName,
        uint dwDesiredAccess,
        uint dwShareMode,
        ref SECURITY_ATTRIBUTES lpSecurityAttributes,
        uint dwCreationDisposition,
        uint dwFlagsAndAttributes,
        IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern ushort RegisterClassExW(ref WNDCLASSEXW lpwcx);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowExW(
        uint dwExStyle,
        string lpClassName,
        string lpWindowName,
        uint dwStyle,
        int x,
        int y,
        int nWidth,
        int nHeight,
        IntPtr hWndParent,
        IntPtr hMenu,
        IntPtr hInstance,
        IntPtr lpParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern bool DestroyWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    static extern void PostQuitMessage(int nExitCode);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    static extern bool TranslateMessage(ref MSG lpMsg);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr DispatchMessageW(ref MSG lpMsg);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern uint RegisterWindowMessageW(string lpString);

    [DllImport("user32.dll")]
    static extern UIntPtr SetTimer(IntPtr hWnd, UIntPtr nIDEvent, uint uElapse, IntPtr lpTimerFunc);

    [DllImport("user32.dll")]
    static extern bool KillTimer(IntPtr hWnd, UIntPtr uIDEvent);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    static extern IntPtr CreatePopupMenu();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool AppendMenuW(IntPtr hMenu, uint uFlags, UIntPtr uIDNewItem, string lpNewItem);

    [DllImport("user32.dll")]
    static extern int TrackPopupMenuEx(IntPtr hMenu, uint uFlags, int x, int y, IntPtr hwnd, IntPtr lptpm);

    [DllImport("user32.dll")]
    static extern bool DestroyMenu(IntPtr hMenu);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern bool Shell_NotifyIconW(uint dwMessage, ref NOTIFYICONDATAW lpData);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr LoadImageW(IntPtr hInst, string name, uint type, int cx, int cy, uint fuLoad);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool DestroyIcon(IntPtr hIcon);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr LoadIconW(IntPtr hInstance, IntPtr lpIconName);

    [DllImport("iphlpapi.dll", SetLastError = true)]
    static extern uint GetExtendedTcpTable(IntPtr pTcpTable, ref int dwOutBufLen, bool sort, int ipVersion, int tblClass, int reserved);

    [STAThread]
    static int Main()
    {
        bool createdNew;
        mutex = new Mutex(true, MutexName, out createdNew);
        if (!createdNew)
        {
            // Already running: a second click on the Start Menu icon just opens the dashboard.
            OpenDashboard();
            return 0;
        }

        try
        {
            projectDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            serverScript = Path.Combine(projectDir, ServerScriptName);
            logFile = Path.Combine(projectDir, LogFileName);
            nodeExe = FindNode();

            if (nodeExe == null || !File.Exists(serverScript))
            {
                MessageBoxW(
                    IntPtr.Zero,
                    "Could not find node.exe on PATH or " + ServerScriptName + " next to orbit-monitor.exe.\n\nProject folder: " + projectDir,
                    "Orbit Quota Monitor",
                    0x10);
                return 1;
            }

            hIconOn = LoadTrayIcon("orbit-on.ico");
            hIconOff = LoadTrayIcon("orbit-off.ico");

            IntPtr hInstance = GetModuleHandleW(null);
            wndProcDelegate = WndProc;

            WNDCLASSEXW wc = new WNDCLASSEXW();
            wc.cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEXW));
            wc.lpfnWndProc = Marshal.GetFunctionPointerForDelegate(wndProcDelegate);
            wc.hInstance = hInstance;
            wc.lpszClassName = WindowClassName;
            if (RegisterClassExW(ref wc) == 0)
            {
                MessageBoxW(IntPtr.Zero, "Could not register the tray window class.", "Orbit Quota Monitor", 0x10);
                return 1;
            }

            // Hidden top-level window (never shown): receives tray callbacks, timer ticks and TaskbarCreated.
            hwnd = CreateWindowExW(0, WindowClassName, "OrbitQuotaTray", 0, 0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, hInstance, IntPtr.Zero);
            if (hwnd == IntPtr.Zero)
            {
                MessageBoxW(IntPtr.Zero, "Could not create the tray window.", "Orbit Quota Monitor", 0x10);
                return 1;
            }

            taskbarCreatedMsg = RegisterWindowMessageW("TaskbarCreated");
            AddTrayIcon();
            SetTimer(hwnd, new UIntPtr(TimerId), 3000, IntPtr.Zero);

            // Auto-start polling when the app icon is opened
            StartServer();

            MSG msg;
            while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
            {
                TranslateMessage(ref msg);
                DispatchMessageW(ref msg);
            }
            return 0;
        }
        finally
        {
            if (hIconOn != IntPtr.Zero) DestroyIcon(hIconOn);
            if (hIconOff != IntPtr.Zero) DestroyIcon(hIconOff);
            ReleaseMutexQuietly();
        }
    }

    static IntPtr WndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam)
    {
        try
        {
            if (msg == WM_TRAYICON)
            {
                int mouseMsg = (int)(lParam.ToInt64() & 0xFFFF);
                if (mouseMsg == WM_LBUTTONUP)
                {
                    OpenDashboard();
                }
                else if (mouseMsg == WM_RBUTTONUP || mouseMsg == WM_CONTEXTMENU)
                {
                    ShowContextMenu();
                }
                return IntPtr.Zero;
            }
            if (msg == WM_COMMAND)
            {
                int cmd = (int)(wParam.ToInt64() & 0xFFFF);
                HandleCommand(cmd);
                return IntPtr.Zero;
            }
            if (msg == WM_TIMER)
            {
                UpdateTrayUI();
                return IntPtr.Zero;
            }
            if (msg == WM_DESTROY)
            {
                PostQuitMessage(0);
                return IntPtr.Zero;
            }
            if (taskbarCreatedMsg != 0 && msg == taskbarCreatedMsg)
            {
                // Explorer restarted: re-add the tray icon
                AddTrayIcon();
                UpdateTrayUI();
                return IntPtr.Zero;
            }
        }
        catch
        {
            // Never let an exception escape the window procedure
        }
        return DefWindowProcW(hWnd, msg, wParam, lParam);
    }

    static void HandleCommand(int cmd)
    {
        switch (cmd)
        {
            case CMD_OPEN:
                OpenDashboard();
                break;
            case CMD_START:
                StartServer();
                break;
            case CMD_STOP:
                StopServer();
                break;
            case CMD_RESTART:
                StopServer();
                StartServer();
                break;
            case CMD_QUIT:
                Quit();
                break;
        }
    }

    static void Quit()
    {
        if (hwnd == IntPtr.Zero) return;
        KillTimer(hwnd, new UIntPtr(TimerId));
        StopServer();
        NOTIFYICONDATAW nid = NewNotifyIconData();
        Shell_NotifyIconW(NIM_DELETE, ref nid);
        IntPtr h = hwnd;
        hwnd = IntPtr.Zero;
        DestroyWindow(h);
    }

    static void ReleaseMutexQuietly()
    {
        if (mutex == null) return;
        try { mutex.ReleaseMutex(); } catch { }
        try { mutex.Dispose(); } catch { }
        mutex = null;
    }

    static string FindNode()
    {
        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        string[] dirs = pathEnv.Split(';');
        for (int i = 0; i < dirs.Length; i++)
        {
            string dir = dirs[i].Trim().Trim('"');
            if (dir.Length == 0) continue;
            try
            {
                string candidate = Path.Combine(dir, "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            catch { }
        }

        string[] fallbacks = new string[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), @".local\bin\node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"nodejs\node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\nodejs\node.exe")
        };
        for (int i = 0; i < fallbacks.Length; i++)
        {
            if (File.Exists(fallbacks[i])) return fallbacks[i];
        }
        return null;
    }

    static IntPtr LoadTrayIcon(string fileName)
    {
        string path = Path.Combine(projectDir, fileName);
        IntPtr h = IntPtr.Zero;
        try
        {
            if (File.Exists(path)) h = LoadImageW(IntPtr.Zero, path, IMAGE_ICON, 0, 0, LR_LOADFROMFILE);
        }
        catch { }
        if (h == IntPtr.Zero) h = LoadIconW(IntPtr.Zero, new IntPtr(32512)); // IDI_APPLICATION fallback
        return h;
    }

    static NOTIFYICONDATAW NewNotifyIconData()
    {
        NOTIFYICONDATAW nid = new NOTIFYICONDATAW();
        nid.cbSize = Marshal.SizeOf(typeof(NOTIFYICONDATAW));
        nid.hWnd = hwnd;
        nid.uID = TrayIconId;
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        nid.uCallbackMessage = WM_TRAYICON;
        nid.hIcon = hIconOff;
        nid.szTip = "Orbit Quota";
        return nid;
    }

    static void AddTrayIcon()
    {
        if (hwnd == IntPtr.Zero) return;
        NOTIFYICONDATAW nid = NewNotifyIconData();
        Shell_NotifyIconW(NIM_ADD, ref nid);
        UpdateTrayUI();
    }

    static bool IsPortListening(int port)
    {
        // Reuse the IP helper table instead of System.Net.NetworkInformation:
        // keeps the tray from loading the whole System.Net stack (~5-8 MB private).
        return GetListeningPid(port) > 0;
    }

    static bool IsServerRunning()
    {
        return IsPortListening(ServerPort);
    }

    // Returns the PID of the process listening on the given TCP port (IPv4), or 0.
    static int GetListeningPid(int port)
    {
        int bufferSize = 0;
        GetExtendedTcpTable(IntPtr.Zero, ref bufferSize, false, 2, 3, 0); // AF_INET, TCP_TABLE_OWNER_PID_LISTENER
        if (bufferSize <= 0) return 0;
        IntPtr buffer = Marshal.AllocHGlobal(bufferSize);
        try
        {
            uint ret = GetExtendedTcpTable(buffer, ref bufferSize, false, 2, 3, 0);
            if (ret != 0) return 0;
            int count = Marshal.ReadInt32(buffer);
            IntPtr row = new IntPtr(buffer.ToInt64() + 4);
            for (int i = 0; i < count; i++)
            {
                int rawPort = Marshal.ReadInt32(row, 8);
                int localPort = ((rawPort & 0xFF) << 8) | ((rawPort >> 8) & 0xFF);
                int pid = Marshal.ReadInt32(row, 20);
                if (localPort == port) return pid;
                row = new IntPtr(row.ToInt64() + 24); // sizeof(MIB_TCPROW_OWNER_PID)
            }
        }
        catch { }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
        return 0;
    }

    static void StartServer()
    {
        if (IsServerRunning())
        {
            UpdateTrayUI();
            return;
        }
        if (nodeExe == null || !File.Exists(serverScript)) return;

        try
        {
            // Keep the log small: rotate once it passes 1 MB
            try
            {
                if (File.Exists(logFile) && new FileInfo(logFile).Length > 1024 * 1024) File.Delete(logFile);
            }
            catch { }

            SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
            sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
            sa.lpSecurityDescriptor = IntPtr.Zero;
            sa.bInheritHandle = true;

            IntPtr hLog = CreateFile(logFile, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, ref sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
            bool haveLog = hLog != IntPtr.Zero && hLog != new IntPtr(-1);

            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            if (haveLog)
            {
                si.dwFlags = (int)STARTF_USESTDHANDLES;
                si.hStdInput = IntPtr.Zero;
                si.hStdOutput = hLog;
                si.hStdError = hLog;
            }

            StringBuilder cmd = new StringBuilder();
            cmd.Append('"').Append(nodeExe).Append('"');
            cmd.Append(' ').Append(NodeFlags);
            cmd.Append(" \"").Append(serverScript).Append('"');

            PROCESS_INFORMATION pi;
            // DETACHED_PROCESS: no console window and no hidden conhost.exe either.
            bool ok = CreateProcess(
                null,
                cmd,
                IntPtr.Zero,
                IntPtr.Zero,
                haveLog,
                DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
                IntPtr.Zero,
                projectDir,
                ref si,
                out pi);

            if (ok)
            {
                serverPid = pi.dwProcessId;
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
            }
            if (haveLog) CloseHandle(hLog);
        }
        catch { }

        // Wait briefly for the local HTTP server to come up (keeps the tray status snappy)
        for (int i = 0; i < 25; i++)
        {
            Thread.Sleep(100);
            if (IsServerRunning()) break;
        }
        UpdateTrayUI();
    }

    static void StopServer()
    {
        if (serverPid != 0)
        {
            try
            {
                Process tracked = Process.GetProcessById(serverPid);
                if (!tracked.HasExited) tracked.Kill();
            }
            catch { }
            serverPid = 0;
        }

        // Fallback for an orphaned server (e.g. left over from an older launch): kill the
        // node.exe that owns port 3456. Never touches any other node process.
        int ownerPid = GetListeningPid(ServerPort);
        if (ownerPid > 0)
        {
            try
            {
                Process owner = Process.GetProcessById(ownerPid);
                if (string.Equals(owner.ProcessName, "node", StringComparison.OrdinalIgnoreCase)) owner.Kill();
            }
            catch { }
        }

        Thread.Sleep(250);
        UpdateTrayUI();
    }

    static void OpenDashboard()
    {
        if (!IsServerRunning()) StartServer();
        try
        {
            Process.Start(new ProcessStartInfo(DashboardUrl) { UseShellExecute = true });
        }
        catch { }
    }

    static void UpdateTrayUI()
    {
        if (hwnd == IntPtr.Zero) return;
        bool running = IsServerRunning();
        NOTIFYICONDATAW nid = NewNotifyIconData();
        if (running)
        {
            nid.hIcon = hIconOn;
            nid.szTip = "Orbit Quota: ON (Click to open)";
        }
        else
        {
            nid.hIcon = hIconOff;
            nid.szTip = "Orbit Quota: OFF (Right-click to start)";
        }
        if (!Shell_NotifyIconW(NIM_MODIFY, ref nid))
        {
            Shell_NotifyIconW(NIM_ADD, ref nid);
        }
    }

    static void ShowContextMenu()
    {
        if (hwnd == IntPtr.Zero) return;
        bool running = IsServerRunning();

        IntPtr menu = CreatePopupMenu();
        if (menu == IntPtr.Zero) return;
        try
        {
            AppendMenuW(menu, MF_STRING | MF_GRAYED, UIntPtr.Zero, running ? "Status: Running (Port 3456)" : "Status: Stopped");
            AppendMenuW(menu, MF_SEPARATOR, UIntPtr.Zero, null);
            AppendMenuW(menu, MF_STRING, new UIntPtr(CMD_OPEN), "Open Dashboard (127.0.0.1:3456)");
            AppendMenuW(menu, MF_STRING | (running ? MF_GRAYED : 0), new UIntPtr(CMD_START), "Start Polling");
            AppendMenuW(menu, MF_STRING | (running ? 0 : MF_GRAYED), new UIntPtr(CMD_STOP), "Stop Polling");
            AppendMenuW(menu, MF_STRING, new UIntPtr(CMD_RESTART), "Restart Polling");
            AppendMenuW(menu, MF_SEPARATOR, UIntPtr.Zero, null);
            AppendMenuW(menu, MF_STRING, new UIntPtr(CMD_QUIT), "Quit (Stop & Close Icon)");

            POINT pt;
            GetCursorPos(out pt);
            SetForegroundWindow(hwnd);
            int cmd = TrackPopupMenuEx(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY, pt.X, pt.Y, hwnd, IntPtr.Zero);
            PostMessageW(hwnd, 0x0000, IntPtr.Zero, IntPtr.Zero); // WM_NULL: required by the tray menu KB article
            if (cmd != 0) HandleCommand(cmd);
        }
        finally
        {
            DestroyMenu(menu);
        }
    }
}
