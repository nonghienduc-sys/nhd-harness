// 0.42.0: bộ điều khiển ứng dụng Windows chạy thường trực cho code_run (openApp, useApp).
// Đọc cả cửa sổ trong một lượt UI Automation (30 đến 250 ms, kể cả trang Chrome hơn 1.000 nút), bấm và điền bằng lệnh của chính
// điều khiển đó hoặc bằng thông điệp cửa sổ. Không dùng chuột, bàn phím thật, không đưa cửa sổ ra trước mặt người đang làm việc.
// Mỗi dòng stdin là một yêu cầu {id,payload}, mỗi dòng stdout là một trả lời, cùng kiểu với PersistentJsonWorker.
// Windows PowerShell 5.1 biên dịch tệp này lúc khởi động (khoảng 0,25 giây), nên chỉ dùng cú pháp C# 5.
using System;
using System.CodeDom.Compiler;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace NhdPc
{
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MONITOR { public int size; public RECT all, work; public uint flags; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }
    // Khai báo sinh từ type library của UIAutomationCore.dll. Tên sN giữ chỗ cho hàm không dùng: thứ tự trong bảng hàm phải đúng.
    [ComImport, Guid("34723AFF-0C9D-49D0-9896-7AB52DF8CD8A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUia
    {
        void s0(); void s1(); void s2();
        IElem ElementFromHandle(IntPtr hwnd);
        void s4(); void s5(); void s6();
        IElem ElementFromHandleBuildCache(IntPtr hwnd, ICache cacheRequest);
        void s8();
        IElem GetFocusedElementBuildCache(ICache cacheRequest);
        IWalker CreateTreeWalker(ICond pCondition);
        void s11(); void s12(); void s13();
        ICond get_RawViewCondition();
        ICond get_ControlViewCondition();
        void s16();
        ICache CreateCacheRequest();
        ICond CreateTrueCondition();
        void s19();
        ICond CreatePropertyCondition(int propertyId, [MarshalAs(UnmanagedType.Struct)] object value);
        ICond CreatePropertyConditionEx(int propertyId, [MarshalAs(UnmanagedType.Struct)] object value, int flags);
        ICond CreateAndCondition(ICond condition1, ICond condition2);
        void s23(); void s24();
        ICond CreateOrCondition(ICond condition1, ICond condition2);
        void s26(); void s27();
        ICond CreateNotCondition(ICond condition);
        void s29(); void s30(); void s31(); void s32(); void s33(); void s34(); void s35(); void s36(); void s37(); void s38(); void s39(); void s40(); void s41(); void s42(); void s43(); void s44(); void s45(); void s46(); void s47(); void s48(); void s49(); void s50(); void s51(); void s52(); void s53(); void s54(); void s55();
        void set_AutoSetFocus(int AutoSetFocus);
        void s57();
        void set_ConnectionTimeout(uint timeout);
        void s59();
        void set_TransactionTimeout(uint timeout);
    }
    [ComImport, Guid("8471DF34-AEE0-4A01-A7DE-7DB9AF12C296"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IElem
    {
        void SetFocus();
        [return: MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_I4)] int[] GetRuntimeId();
        void s2(); void s3();
        IElem FindFirstBuildCache(int scope, ICond condition, ICache cacheRequest);
        IElems FindAllBuildCache(int scope, ICond condition, ICache cacheRequest);
        IElem BuildUpdatedCache(ICache cacheRequest);
        [return: MarshalAs(UnmanagedType.Struct)] object GetCurrentPropertyValue(int propertyId);
        void s8();
        [return: MarshalAs(UnmanagedType.Struct)] object GetCachedPropertyValue(int propertyId);
        void s10(); void s11(); void s12();
        [return: MarshalAs(UnmanagedType.IUnknown)] object GetCurrentPattern(int patternId);
        void s14(); void s15();
        IElems GetCachedChildren();
        void s17(); void s18(); void s19(); void s20(); void s21(); void s22(); void s23(); void s24(); void s25(); void s26(); void s27(); void s28(); void s29(); void s30(); void s31(); void s32(); void s33(); void s34(); void s35(); void s36(); void s37(); void s38(); void s39(); void s40(); void s41(); void s42(); void s43(); void s44(); void s45(); void s46(); void s47(); void s48(); void s49();
        int get_CachedControlType();
        void s51();
        [return: MarshalAs(UnmanagedType.BStr)] string get_CachedName();
        void s53(); void s54(); void s55(); void s56(); void s57(); void s58(); void s59(); void s60(); void s61(); void s62(); void s63(); void s64();
        IntPtr get_CachedNativeWindowHandle();
        void s66(); void s67(); void s68(); void s69(); void s70(); void s71();
        RECT get_CachedBoundingRectangle();
        void s73(); void s74(); void s75(); void s76(); void s77(); void s78(); void s79(); void s80(); void s81(); void s82(); void s83(); void s84(); void s85(); void s86(); void s87();
        void ShowContextMenu();
    }
    [ComImport, Guid("14314595-B4BC-4055-95F2-58F2E42C9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IElems
    {
        int get_Length();
        IElem GetElement(int index);
    }
    [ComImport, Guid("352FFBA8-0973-437C-A61F-F64CAFD81DF9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICond
    {
    }
    [ComImport, Guid("B32A92B5-BC25-4078-9C08-D7EE95C48E03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICache
    {
        void AddProperty(int propertyId);
        void s1(); void s2(); void s3();
        void set_TreeScope(int scope);
        void s5();
        void set_TreeFilter(ICond filter);
        void s7();
        void set_AutomationElementMode(int mode);
    }
    [ComImport, Guid("4042C624-389C-4AFC-A630-9DF854A541FC"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWalker
    {
        void s0(); void s1(); void s2(); void s3(); void s4(); void s5();
        IElem GetParentElementBuildCache(IElem element, ICache cacheRequest);
        IElem GetFirstChildElementBuildCache(IElem element, ICache cacheRequest);
        void s8();
        IElem GetNextSiblingElementBuildCache(IElem element, ICache cacheRequest);
    }
    [ComImport, Guid("FB377FBE-8EA6-46D5-9C73-6499642D3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IInvoke
    {
        void Invoke();
    }
    [ComImport, Guid("A94CD8B1-0844-4CD6-9D2D-640537AB39E9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IValue
    {
        void SetValue([MarshalAs(UnmanagedType.BStr)] string val);
        [return: MarshalAs(UnmanagedType.BStr)] string get_CurrentValue();
        int get_CurrentIsReadOnly();
    }
    [ComImport, Guid("94CF8058-9B8D-4AB9-8BFD-4CD0A33C8C70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IToggle
    {
        void Toggle();
        int get_CurrentToggleState();
    }
    [ComImport, Guid("A8EFA66A-0FDA-421A-9194-38021F3578EA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISelItem
    {
        void Select();
        void AddToSelection();
        void RemoveFromSelection();
        int get_CurrentIsSelected();
    }
    [ComImport, Guid("619BE086-1F4E-4EE4-BAFA-210128738730"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IExpand
    {
        void Expand();
        void Collapse();
        int get_CurrentExpandCollapseState();
    }
    [ComImport, Guid("59213F4F-7346-49E5-B120-80555987A148"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IRange
    {
        void SetValue(double val);
        double get_CurrentValue();
        void s2();
        double get_CurrentMaximum();
        double get_CurrentMinimum();
    }
    [ComImport, Guid("88F4D42A-E881-459D-A77C-73BBBB7E02DC"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IScroll
    {
        void Scroll(int horizontalAmount, int verticalAmount);
        void SetScrollPercent(double horizontalPercent, double verticalPercent);
        double get_CurrentHorizontalScrollPercent();
        double get_CurrentVerticalScrollPercent();
        double get_CurrentHorizontalViewSize();
        double get_CurrentVerticalViewSize();
        int get_CurrentHorizontallyScrollable();
        int get_CurrentVerticallyScrollable();
    }
    [ComImport, Guid("B488300F-D015-4F19-9C29-BB595E3645EF"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IScrollItem
    {
        void ScrollIntoView();
    }
    [ComImport, Guid("828055AD-355B-4435-86D5-3B51C14A9B1B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ILegacy
    {
        void Select(int flagsSelect);
        void DoDefaultAction();
        void SetValue([MarshalAs(UnmanagedType.LPWStr)] string szValue);
        void s3(); void s4();
        [return: MarshalAs(UnmanagedType.BStr)] string get_CurrentValue();
        void s6(); void s7();
        uint get_CurrentState();
        void s9(); void s10(); void s11();
        [return: MarshalAs(UnmanagedType.BStr)] string get_CurrentDefaultAction();
    }
    [ComImport, Guid("0FAEF453-9208-43EF-BBB2-3B485177864F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWindow
    {
        void Close();
        void s1();
        void SetWindowVisualState(int state);
    }
    [ComImport, Guid("414C3CDC-856B-4F5B-8538-3131C6302550"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IGrid
    {
        IElem GetItem(int row, int column);
        int get_CurrentRowCount();
        int get_CurrentColumnCount();
    }
    [ComImport, Guid("32EBA289-3583-42C9-9C59-3B6D9A1E9B6A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IText
    {
        void s0();
        IRangeText RangeFromChild(IElem child);
        IRangeTexts GetSelection();
        void s3();
        IRangeText get_DocumentRange();
    }
    [ComImport, Guid("CE4AE76A-E717-4C98-81EA-47371D028EB6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IRangeTexts
    {
        int get_Length();
        IRangeText GetElement(int index);
    }
    [ComImport, Guid("A543CC6A-F4AE-494B-8239-C814481187A8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IRangeText
    {
        void s0(); void s1(); void s2(); void s3(); void s4(); void s5();
        [return: MarshalAs(UnmanagedType.Struct)] object GetAttributeValue(int attr);
        void s7();
        IElem GetEnclosingElement();
        [return: MarshalAs(UnmanagedType.BStr)] string GetText(int maxLength);
        void s10(); void s11(); void s12();
        void Select();
        void s14(); void s15();
        void ScrollIntoView(int alignToTop);
    }
    [ComImport, Guid("6BA3D7A6-04CF-4F11-8793-A8D1CDE9969F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IVirtual
    {
        void Realize();
    }
    [ComImport, Guid("C690FDB2-27A8-423C-812D-429773C9084E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IContainer
    {
        IElem FindItemByProperty(IElem pStartAfter, int propertyId, [MarshalAs(UnmanagedType.Struct)] object value);
    }

    static class Win
    {
        public delegate bool EnumProc(IntPtr h, IntPtr l);
        public delegate void EventProc(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time);
        [StructLayout(LayoutKind.Sequential)] public struct LASTINPUT { public uint size, time; }
        [StructLayout(LayoutKind.Sequential)] public struct GUITHREAD { public int size, flags; public IntPtr active, focus, capture, menu, move, caret; public RECT caretRect; }
        [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public POINT p; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct SHELLEXEC { public int size; public uint mask; public IntPtr hwnd; public string verb, file, args, dir; public int show; public IntPtr inst, idList; public string cls; public IntPtr key; public uint hotKey; public IntPtr icon, process; }
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
        [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
        [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref POINT p);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUT i);
        [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
        [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GUITHREAD g);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "SendMessageTimeoutW")] public static extern IntPtr SendText(IntPtr h, uint m, IntPtr w, string l, uint flags, uint ms, out IntPtr result);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "SendMessageTimeoutW")] public static extern IntPtr GetText(IntPtr h, uint m, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr result);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] public static extern bool GetKeyboardState(byte[] s);
        [DllImport("user32.dll")] public static extern bool SetKeyboardState(byte[] s);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SetPropW(IntPtr h, string name, IntPtr v);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetPropW(IntPtr h, string name);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr RemovePropW(IntPtr h, string name);
        [DllImport("user32.dll")] public static extern short GetKeyState(int vk);
        [DllImport("user32.dll")] public static extern uint MapVirtualKeyW(uint code, uint type);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern short VkKeyScanW(char c);
        [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr SetActiveWindow(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(int ex, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
        [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr h, int i);
        [DllImport("user32.dll")] public static extern int SetWindowLongW(IntPtr h, int i, int v);
        [DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
        [DllImport("user32.dll")] public static extern bool GetLayeredWindowAttributes(IntPtr h, out uint key, out byte alpha, out uint flags);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT p, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
        [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h); [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int kind, out uint x, out uint y);
        [DllImport("user32.dll")] public static extern bool GetMonitorInfoW(IntPtr m, ref MONITOR i);
        [DllImport("user32.dll")] public static extern bool RedrawWindow(IntPtr h, IntPtr r, IntPtr rgn, uint flags);
        [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
        [DllImport("user32.dll")] public static extern IntPtr ChildWindowFromPointEx(IntPtr h, POINT p, uint flags);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
        [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr GetSubMenu(IntPtr m, int i);
        [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr m);
        [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr m, int i);
        [DllImport("user32.dll")] public static extern uint GetMenuState(IntPtr m, uint i, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr m, uint i, StringBuilder s, int n, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint lo, uint hi, IntPtr mod, EventProc p, uint pid, uint thread, uint flags);
        [DllImport("user32.dll")] public static extern bool UnhookWinEvent(IntPtr hook);
        [DllImport("user32.dll")] public static extern int GetMessageW(out MSG m, IntPtr h, uint lo, uint hi);
        [DllImport("user32.dll")] public static extern bool PeekMessageW(out MSG m, IntPtr h, uint lo, uint hi, uint rm);
        [DllImport("user32.dll")] public static extern bool PostThreadMessageW(uint thread, uint m, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool ShellExecuteExW(ref SHELLEXEC x);
        [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr process, int what, uint[] value, int size);
        /** Windows 11 giảm xung nhịp cho tiến trình không có cửa sổ. Bộ điều khiển trả lời từng lệnh trong vài chục ms nên xin chạy đủ tốc độ. */
        public static void Awake() { try { using (var me = Process.GetCurrentProcess()) { SetProcessInformation(me.Handle, 4, new uint[] { 1, 5, 0 }, 12); me.PriorityClass = ProcessPriorityClass.AboveNormal; } } catch (Exception) { } }
        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] public static extern int AssocQueryStringW(uint flags, uint what, string assoc, string extra, StringBuilder o, ref uint n);
        [DllImport("kernel32.dll")] public static extern uint GetProcessId(IntPtr p);
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll")] public static extern bool GetExitCodeProcess(IntPtr p, out uint code);

        public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowTextW(h, s, 512); return s.ToString(); }
        public static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassNameW(h, s, 256); return s.ToString(); }
        public static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }
        [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access); [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
        /** Máy đang khóa, hay Windows đang hỏi quyền quản trị: trình duyệt thôi vẽ trang, hình chụp được lúc ấy là hình cũ. */
        public static bool Locked() { IntPtr d = OpenInputDesktop(0, false, 1); if (d == IntPtr.Zero) return true; CloseDesktop(d); return false; }
        public static int IdleMs() { var i = new LASTINPUT(); i.size = 8; return GetLastInputInfo(ref i) ? unchecked((int)((uint)Environment.TickCount - i.time)) : int.MaxValue; }
        public static long Send(IntPtr h, uint m, int w, int l) { IntPtr r; SendMessageTimeoutW(h, m, (IntPtr)w, (IntPtr)l, 2, 2000, out r); return r.ToInt64(); }
        public static bool Post(IntPtr h, uint m, int w, int l) { return PostMessageW(h, m, (IntPtr)w, (IntPtr)l); }
        /** Chờ luồng của cửa sổ xử lý xong chừng ấy thông điệp vừa gửi: mỗi lần nó rảnh tay để trả lời là đã xong thêm một thông điệp. */
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct ENTRY { public uint size, usage, pid; public IntPtr heap; public uint module, threads, parent; public int priority; public uint flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string file; }
        [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr h, ref ENTRY e);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr h, ref ENTRY e);
        [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr p, uint flags, StringBuilder name, ref int size);
        /** Đường dẫn tệp chạy của tiến trình. Rỗng khi Windows không cho hỏi. */
        public static string ExeOf(uint pid) { IntPtr p = OpenProcess(0x1000, false, pid); if (p == IntPtr.Zero) return ""; try { var s = new StringBuilder(1024); int n = s.Capacity; return QueryFullProcessImageNameW(p, 0, s, ref n) ? s.ToString() : ""; } finally { CloseHandle(p); } }
        /** Tiến trình nào do tiến trình nào sinh ra, kèm tên tệp chạy. */
        public static Dictionary<uint, KeyValuePair<uint, string>> Processes()
        {
            var all = new Dictionary<uint, KeyValuePair<uint, string>>(); IntPtr h = CreateToolhelp32Snapshot(2, 0); if (h == (IntPtr)(-1)) return all;
            try { var e = new ENTRY(); e.size = (uint)Marshal.SizeOf(typeof(ENTRY)); for (bool on = Process32FirstW(h, ref e); on; on = Process32NextW(h, ref e)) all[e.pid] = new KeyValuePair<uint, string>(e.parent, e.file.ToLowerInvariant()); } finally { CloseHandle(h); }
            return all;
        }
        /** Cửa sổ là trang web, hay có trang web bên trong. */
        public static bool Web(IntPtr h)
        {
            bool web = Class(h).StartsWith("Chrome_"); if (!web) EnumChildWindows(h, delegate(IntPtr c, IntPtr l) { web = Class(c).StartsWith("Chrome_"); return !web; }, IntPtr.Zero); return web;
        }
        /** Số dòng của một danh sách Win32, WinForms: hỏi thẳng nó nên không phải đọc dòng nào. 0: trống, hoặc không phải danh sách như vậy. */
        public static long Count(IntPtr c)
        {
            string k = Class(c).ToLowerInvariant(); uint ask = k.IndexOf("syslistview32") >= 0 ? 0x1004u : k.IndexOf("systreeview32") >= 0 ? 0x1105u : k == "listbox" || k.IndexOf(".listbox.") >= 0 ? 0x18Bu : 0;
            return ask == 0 ? 0 : Send(c, ask, 0, 0);
        }
        /** Số dòng của danh sách dài nhất đang hiện trong cửa sổ. */
        public static long Rows(IntPtr main) { long most = 0; EnumChildWindows(main, delegate(IntPtr c, IntPtr l) { if (IsWindowVisible(c)) most = Math.Max(most, Count(c)); return true; }, IntPtr.Zero); return most; }
        /** Chờ ứng dụng làm xong những thông điệp vừa gửi. Mỗi lần nó hỏi hàng đợi là một lượt gửi này đi qua, mà WinForms và MFC hỏi hai lần cho một thông điệp. */
        public static void Flush(IntPtr h, int posted = 1) { IntPtr r; for (int i = 0; i < Math.Min(posted, 400) * 2 + 2; i++) if (SendMessageTimeoutW(h, 0, IntPtr.Zero, IntPtr.Zero, 2, 1500, out r) == IntPtr.Zero) return; }
        /**
         * Cho luồng giao diện của ứng dụng thôi giữ một cửa sổ đang hoạt động, đúng như khi người dùng chuyển sang ứng dụng khác. Trả false khi không làm được.
         * Gõ vào một cửa sổ nền làm luồng của nó coi cửa sổ ấy là đang hoạt động. Còn để vậy mà cửa sổ bị thu nhỏ thì lần mở ra sau, dù là lệnh mở không kích hoạt, nó vẫn nhảy lên trước mặt người dùng.
         * SetActiveWindow(NULL) không có tác dụng, nên trao cho một cửa sổ ẩn của chính bộ điều khiển rồi tách hai luồng ra.
         */
        public static bool Calm(IntPtr h)
        {
            uint pid, them = GetWindowThreadProcessId(h, out pid), me = GetCurrentThreadId(); var g = new GUITHREAD(); g.size = Marshal.SizeOf(typeof(GUITHREAD)); IntPtr r;
            if (!GetGUIThreadInfo(them, ref g) || GetWindowThreadProcessId(GetForegroundWindow(), out pid) == them) return false; if (g.active == IntPtr.Zero) return true;
            if (SendMessageTimeoutW(h, 0, IntPtr.Zero, IntPtr.Zero, 2, 1000, out r) == IntPtr.Zero) return false; // đang kẹt: nối hai luồng vào thì kẹt theo
            IntPtr spare = CreateWindowExW(0x80, "Static", "", 0x80000000, 0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero); if (spare == IntPtr.Zero) return false;
            try { if (!AttachThreadInput(me, them, true)) return false; try { SetActiveWindow(spare); } finally { AttachThreadInput(me, them, false); } } finally { DestroyWindow(spare); }
            return GetGUIThreadInfo(them, ref g) && g.active == IntPtr.Zero;
        }
        /** Lớp cửa sổ có giữ cờ UISF_ACTIVE không: WinForms, Win32, Office có; WPF tự xử lý nên không. */
        static readonly Dictionary<string, bool> echoes = new Dictionary<string, bool>();
        static long Cue(IntPtr h) { IntPtr r; return SendMessageTimeoutW(h, 0x129, IntPtr.Zero, IntPtr.Zero, 2, 1500, out r) == IntPtr.Zero ? -1 : r.ToInt64() & 4; }
        /**
         * Chờ ứng dụng lấy hết những thông điệp đã xếp hàng, bằng một dấu mốc xếp sau cùng mà hỏi lại được từ ngoài: cờ UISF_ACTIVE, không vẽ gì khác đi, gọi hai lần thì trở về như cũ.
         * Đếm lượt như Flush không đủ với Excel, Word: lúc bận chúng ngó hàng đợi nhiều lần rồi mới lấy phím ra. null: cửa sổ không giữ dấu mốc; false: quá hạn mà ứng dụng chưa lấy tới.
         */
        public static bool? Drain(IntPtr h, int ms)
        {
            string cls = Class(h).Split(';')[0]; if (cls.StartsWith("HwndWrapper[")) return null; bool known, echo; lock (echoes) known = echoes.TryGetValue(cls, out echo); if (known && !echo) return null;
            long was = Cue(h); if (was < 0) return false; if (!Post(h, 0x128, (was == 0 ? 1 : 2) | 4 << 16, 0)) return false; int asks = 0;
            for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < ms; asks++)
            {
                long now = Cue(h); if (now >= 0 && now != was) { if (!known) lock (echoes) echoes[cls] = true; return true; }
                if (!known && asks > 2000 && sw.ElapsedMilliseconds > 500) { lock (echoes) echoes[cls] = false; return null; }
                if (known && asks > 50 || now < 0) Thread.Sleep(1);
            }
            return false;
        }
    }

    /** Một cửa sổ cấp cao nhất. */
    class Top
    {
        public IntPtr h, owner; public string title, cls; public uint pid, thread; public bool enabled, iconic, tool; public RECT r;
        public Top(IntPtr w)
        {
            h = w; title = Win.Title(w); cls = Win.Class(w); thread = Win.GetWindowThreadProcessId(w, out pid); owner = Win.GetWindow(w, 4);
            enabled = Win.IsWindowEnabled(w); iconic = Win.IsIconic(w); tool = (Win.GetWindowLongW(w, -20) & 0x80) != 0; Win.GetWindowRect(w, out r);
        }
        /** Mọi cửa sổ đang hiện, từ trên xuống dưới. */
        public static List<Top> All()
        {
            var list = new List<Top>();
            Win.EnumWindows(delegate(IntPtr h, IntPtr l) { if (Win.IsWindowVisible(h) && !Win.Cloaked(h)) list.Add(new Top(h)); return true; }, IntPtr.Zero);
            return list;
        }
        public static readonly HashSet<string> Shell = new HashSet<string> { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "NotifyIconOverflowWindow", "TopLevelWindowForOverflowXamlIsland", "XamlExplorerHostIslandWindow", "ForegroundStaging", "MultitaskingViewFrame", "tooltips_class32" };
        public bool IsApp { get { return title != "" && !Shell.Contains(cls) && !(tool && owner == IntPtr.Zero && r.right - r.left < 40) && (iconic || (r.right > r.left && r.bottom > r.top)); } }

        /** Ứng dụng viết bằng Delphi, VB6: cửa sổ chính thuộc về một cửa sổ chủ vô hình hay cỡ 0. */
        public bool Main { get { RECT o; return owner == IntPtr.Zero || !Win.IsWindowVisible(owner) || Win.GetWindowRect(owner, out o) && (o.right - o.left < 8 || o.bottom - o.top < 8); } }

        static readonly Dictionary<uint, string> names = new Dictionary<uint, string>();
        /** Tiến trình thật của ứng dụng: cửa sổ của ứng dụng Microsoft Store nằm trong khung của ApplicationFrameHost, tiến trình chung cho mọi ứng dụng loại ấy. */
        public uint Own { get { uint inner = 0; if (cls == "ApplicationFrameWindow") ChildOf(h, "Windows.UI.Core.CoreWindow", out inner); return inner != 0 ? inner : pid; } }
        public string App
        {
            get
            {
                uint id = Own;
                lock (names)
                {
                    string n; if (names.TryGetValue(id, out n)) return n;
                    try { using (var p = Process.GetProcessById((int)id)) n = p.ProcessName; } catch { n = ""; }
                    if (names.Count > 500) names.Clear(); names[id] = n; return n;
                }
            }
        }
        public static IntPtr ChildOf(IntPtr h, string cls, out uint pid)
        {
            IntPtr found = IntPtr.Zero; uint id = 0;
            Win.EnumChildWindows(h, delegate(IntPtr c, IntPtr l) { if (Win.Class(c) != cls) return true; found = c; Win.GetWindowThreadProcessId(c, out id); return false; }, IntPtr.Zero);
            pid = id; return found;
        }

        /** Cửa sổ chính cùng hộp thoại, danh sách thả xuống, menu của nó, từ trên xuống dưới. */
        public static List<Top> Group(IntPtr main)
        {
            uint pid, thread = Win.GetWindowThreadProcessId(main, out pid); IntPtr root = Win.GetAncestor(main, 3); var list = new List<Top>(); var all = All();
            foreach (var t in all)
            {
                if (t.h == main) { list.Add(t); continue; }
                if (t.pid != pid && Win.GetAncestor(t.h, 3) != root || t.cls == "tooltips_class32" || t.cls == "IME" || t.cls == "SysShadow" || t.r.right <= t.r.left || t.r.bottom <= t.r.top) continue;
                bool popup = t.thread == thread && t.title == "" && (Win.GetWindowLongW(t.h, -16) & unchecked((int)0x80000000)) != 0;
                if (Win.GetAncestor(t.h, 3) == root || t.cls == "#32768" || t.cls == "ComboLBox" || popup || t.cls == "#32770" && t.owner == IntPtr.Zero && (t.thread == thread || Worker.Raised(main, t) || Alone(all, main, pid))) list.Add(t);
            }
            return list;
        }
        /** Tiến trình chỉ có một cửa sổ chính: hộp hỏi nào của nó cũng là của cửa sổ ấy. */
        static bool Alone(List<Top> all, IntPtr main, uint pid) { foreach (var t in all) if (t.pid == pid && t.h != main && t.cls != "#32770" && t.IsApp && t.Main) return false; return Win.Class(main) != "CabinetWClass"; }
        /** Cửa sổ trên cùng của ứng dụng ở điểm này: danh sách thả xuống, menu nằm đè lên cửa sổ chính là cửa sổ riêng. */
        public static Top At(IntPtr main, int x, int y)
        {
            foreach (var t in Group(main)) if (x >= t.r.left && x < t.r.right && y >= t.r.top && y < t.r.bottom) { if (t.enabled) return t; break; }
            throw new Exception("POINT: điểm này nằm ngoài cửa sổ hoặc cửa sổ đang bị hộp thoại khóa.");
        }
    }

    /** Đếm sự kiện giao diện của một tiến trình, để biết lúc nào ứng dụng đã vẽ xong. */
    static class Pulse
    {
        static readonly Dictionary<uint, long> last = new Dictionary<uint, long>(); static readonly Dictionary<uint, IntPtr> hooks = new Dictionary<uint, IntPtr>();
        static readonly Queue<uint> ask = new Queue<uint>(); static uint thread; static Win.EventProc proc; static readonly ManualResetEvent up = new ManualResetEvent(false);
        static readonly Dictionary<IntPtr, uint> pidOf = new Dictionary<IntPtr, uint>();
        static void Loop()
        {
            Worker.Dpi(); Win.MSG m; Win.PeekMessageW(out m, IntPtr.Zero, 0, 0, 0); thread = Win.GetCurrentThreadId();
            Win.EventProc front = delegate(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint th, uint time) { Hold.Changed(h); if (Win.GetForegroundWindow() == h) { Stage.Taken(h); Lift.Drop(h); } }; Win.SetWinEventHook(3, 3, IntPtr.Zero, front, 0, 0, 2); up.Set();
            proc = delegate(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint th, uint time)
            {
                if (obj == -9 || obj == -8) return; // con trỏ chuột và dấu nhắc nhấp nháy
                lock (last) { uint pid; if (pidOf.TryGetValue(hook, out pid)) last[pid] = Stopwatch.GetTimestamp(); }
            };
            while (Win.GetMessageW(out m, IntPtr.Zero, 0, 0) > 0)
            {
                GC.KeepAlive(front);
                for (; ; )
                {
                    uint pid; lock (last) { if (ask.Count == 0) break; pid = ask.Dequeue(); if (hooks.ContainsKey(pid)) continue; }
                    IntPtr hook = Win.SetWinEventHook(0x8000, 0x80FF, IntPtr.Zero, proc, pid, 0, 0);
                    lock (last)
                    {
                        hooks[pid] = hook; pidOf[hook] = pid;
                        if (hooks.Count > 24) { foreach (var x in new List<KeyValuePair<uint, IntPtr>>(hooks)) if (x.Key != pid) { Win.UnhookWinEvent(x.Value); hooks.Remove(x.Key); pidOf.Remove(x.Value); break; } }
                    }
                }
            }
        }
        public static void Begin() { lock (last) if (thread == 0 && proc == null) { proc = delegate { }; var t = new Thread(Loop); t.IsBackground = true; t.Start(); } up.WaitOne(1000); }
        /** Trang web nằm trong một cửa sổ thường (WebView2) do tiến trình khác vẽ, và sự kiện của nó cũng đến từ tiến trình ấy. */
        static readonly Dictionary<uint, uint> page = new Dictionary<uint, uint>();
        public static void Watch(IntPtr main, uint pid)
        {
            Watch(pid); uint inner; if (Top.ChildOf(main, "Chrome_WidgetWin_1", out inner) == IntPtr.Zero || inner == 0 || inner == pid) return;
            lock (last) { if (page.Count > 200) page.Clear(); page[pid] = inner; } Watch(inner);
        }
        public static void Watch(uint pid)
        {
            Begin(); lock (last) { if (hooks.ContainsKey(pid)) return; ask.Enqueue(pid); }
            Win.PostThreadMessageW(thread, 0x8001, IntPtr.Zero, IntPtr.Zero);
            for (int i = 0; i < 20; i++) { lock (last) if (hooks.ContainsKey(pid)) return; Thread.Sleep(2); }
        }
        /** Bao nhiêu ms rồi tiến trình này không có sự kiện nào. */
        public static double Quiet(uint pid)
        {
            lock (last) { long t, own; uint inner; last.TryGetValue(pid, out t); if (page.TryGetValue(pid, out inner) && last.TryGetValue(inner, out own)) t = Math.Max(t, own); return t != 0 ? (Stopwatch.GetTimestamp() - t) * 1000.0 / Stopwatch.Frequency : 1e9; }
        }
        /** Chờ tới khi ứng dụng yên trong quiet ms, ít nhất min, nhiều nhất max. */
        public static void Settle(uint pid, int min, int quiet, int max)
        {
            var sw = Stopwatch.StartNew(); Thread.Sleep(min);
            while (sw.ElapsedMilliseconds < max && Quiet(pid) < quiet) Thread.Sleep(10);
        }
    }

    /** Ứng dụng đang bị điều khiển mà tự nhảy lên trước thì trả chỗ ngay cho cửa sổ người dùng đang làm, trước khi họ kịp gõ nhầm vào đó. */
    class Hold : IDisposable
    {
        static readonly List<Hold> live = new List<Hold>(); readonly IntPtr front; readonly Predicate<IntPtr> mine; bool theirs; public IntPtr came;
        public Hold(Predicate<IntPtr> mine)
        {
            Pulse.Begin(); front = Win.GetForegroundWindow(); this.mine = mine; if (front == IntPtr.Zero || mine(front)) return; // người dùng đang ở chính ứng dụng đó
            foreach (int k in new[] { 1, 0x12, 0x5B }) Win.GetAsyncKeyState(k); lock (live) live.Add(this);
        }
        public static void Changed(IntPtr h) { Hold[] all; lock (live) all = live.ToArray(); foreach (var x in all) if (x.Back(h)) return; }
        bool Back(IntPtr h)
        {
            if (h == IntPtr.Zero || h == front || theirs || !mine(h)) return false; if (Chosen(h)) { theirs = true; return false; }
            came = h; if (Win.GetForegroundWindow() != h || !Win.IsWindow(front)) return false;
            uint pid, them = Win.GetWindowThreadProcessId(h, out pid), me = Win.GetCurrentThreadId(); bool on = Win.AttachThreadInput(me, them, true);
            try { Win.SetForegroundWindow(front); } finally { if (on) Win.AttachThreadInput(me, them, false); }
            return true;
        }
        /** Người dùng tự bấm vào cửa sổ ấy, vào thanh tác vụ, hay Alt+Tab thì để yên. */
        static bool Chosen(IntPtr h)
        {
            if (Lift.Here(h)) return false; // chính bộ điều khiển vừa đưa nó tới dưới con trỏ, không phải người dùng chọn
            if ((Win.GetAsyncKeyState(0x12) & 0x8001) != 0 || (Win.GetAsyncKeyState(0x5B) & 0x8001) != 0) return true;
            if ((Win.GetAsyncKeyState(1) & 0x8001) == 0) return false; POINT p; Win.GetCursorPos(out p); IntPtr at = Win.GetAncestor(Win.WindowFromPoint(p), 2);
            return at == Win.GetAncestor(h, 2) || Top.Shell.Contains(Win.Class(at));
        }
        public void Check() { bool on; lock (live) on = live.Contains(this); if (on) Back(Win.GetForegroundWindow()); }
        public bool Same { get { return front == IntPtr.Zero || Win.GetForegroundWindow() == front; } }
        public void Dispose() { Check(); lock (live) live.Remove(this); }
    }

    /**
     * Ghi ngay trên cửa sổ rằng nó vốn thế nào và tiến trình nào đang mượn, để bộ điều khiển bị tắt ngang (hết bộ nhớ, bị tắt theo Harness) thì bộ chạy sau trả lại được.
     * Thiếu chỗ này, cửa sổ Zalo của người dùng từng kẹt lại trong suốt: bấm vào thanh tác vụ mà không thấy gì (25/12/2026).
     */
    public static class Loan
    {
        const string By = "NhdBy", Since = "NhdSince", Ex = "NhdEx", At = "NhdAt", Fade = "NhdFade", Small = "NhdSmall", Awake = "NhdAwake"; static readonly string[] all = { Ex, At, Fade, Small, Awake, Since, By };
        static readonly int me = Process.GetCurrentProcess().Id; static readonly long born = Process.GetCurrentProcess().StartTime.ToFileTimeUtc();
        /** Thư mục đặt tệp báo cho Harness: tệp mang mã một tiến trình đã tắt nghĩa là còn cửa sổ phải trả lại. */
        public static string Marks = ""; static readonly HashSet<IntPtr> held = new HashSet<IntPtr>();
        static string Mark(int pid) { return Path.Combine(Marks, "nhd-cua-so-" + pid + ".txt"); }
        static void Put(IntPtr h, string name, long value)
        {
            lock (held) if (held.Add(h) && held.Count == 1 && Marks != "") try { File.WriteAllText(Mark(me), ""); } catch (Exception) { }
            Win.SetPropW(h, Since, (IntPtr)born); Win.SetPropW(h, By, (IntPtr)me); Win.SetPropW(h, name, (IntPtr)value);
        }
        /** Sắp đổi kiểu cửa sổ, và dời chỗ nếu có. Số 0 nghĩa là không có, nên mọi giá trị đều được cộng thêm cho khác 0. */
        public static void Lifted(IntPtr h, int ex, byte fade, bool moved, RECT was) { if (moved) Put(h, At, (was.left + 100000L) * 1000000 + was.top + 100000); if (fade != 255) Put(h, Fade, fade + 1L); Put(h, Ex, 1L << 32 | (uint)ex); }
        /** Ứng dụng vừa tự đổi độ mờ trong lúc cửa sổ đang được mượn: bộ chạy sau phải trả lại số mới này. */
        public static void Faded(IntPtr h, int ex, byte fade) { Put(h, Fade, fade + 1L); Put(h, Ex, 1L << 32 | (uint)ex); }
        public static void Opened(IntPtr h) { Put(h, Small, 1); }
        public static void Woken(IntPtr h) { Put(h, Awake, 1); }
        public static void Lowered(IntPtr h) { foreach (string name in new[] { Ex, At, Fade }) Win.RemovePropW(h, name); End(h); }
        public static void Slept(IntPtr h) { Win.RemovePropW(h, Awake); End(h); }
        public static void Closed(IntPtr h) { Win.RemovePropW(h, Small); End(h); }
        static void End(IntPtr h)
        {
            foreach (string name in new[] { Ex, Small, Awake }) if (Win.GetPropW(h, name) != IntPtr.Zero) return;
            Win.RemovePropW(h, By); Win.RemovePropW(h, Since); lock (held) if (held.Remove(h) && held.Count == 0 && Marks != "") try { File.Delete(Mark(me)); } catch (Exception) { }
        }
        static bool Alive(int pid, long since) { try { using (var p = Process.GetProcessById(pid)) return since == 0 || Math.Abs(p.StartTime.ToFileTimeUtc() - since) < 10000000; } catch (Exception) { return false; } }
        /**
         * Bản 0.42.2 trở về trước không ghi gì lên cửa sổ. Bộ ấy tắt ngang thì chỉ còn nhận ra cửa sổ kẹt bằng hình dạng: có thanh tiêu đề
         * mà độ mờ đúng 1 trên 255 và chuột đi xuyên qua. Không ứng dụng nào tự để cửa sổ chính của mình như thế.
         */
        static bool Stray(IntPtr h, int ex)
        {
            uint key, flags; byte alpha;
            return (ex & 0x80020) == 0x80020 && (ex & 0x80) == 0 && (Win.GetWindowLongW(h, -16) & 0xC00000) == 0xC00000 && Win.IsWindowVisible(h) && Win.GetLayeredWindowAttributes(h, out key, out alpha, out flags) && flags == 2 && alpha == 1;
        }
        /** Trả lại những cửa sổ mà một bộ điều khiển khác mượn rồi tắt ngang. Bộ ấy còn chạy thì để yên. */
        public static void Heal()
        {
            Win.EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                long by = Win.GetPropW(h, By).ToInt64(); int now = Win.GetWindowLongW(h, -20);
                if (by == 0) { if (Stray(h, now)) { Win.SetWindowPos(h, (IntPtr)(-2), 0, 0, 0, 0, 0x213); Win.SetLayeredWindowAttributes(h, 0, 255, 2); Win.SetWindowLongW(h, -20, now & ~0x80028); Win.RedrawWindow(h, IntPtr.Zero, IntPtr.Zero, 0x485); } return true; }
                if (Alive((int)by, Win.GetPropW(h, Since).ToInt64())) return true;
                long ex = Win.GetPropW(h, Ex).ToInt64(), at = Win.GetPropW(h, At).ToInt64(), fade = Win.GetPropW(h, Fade).ToInt64(); bool front = Win.GetForegroundWindow() == h; if (Win.GetPropW(h, Small) != IntPtr.Zero && !front) Win.ShowWindow(h, 7);
                if (ex != 0)
                {
                    Win.SetWindowPos(h, (IntPtr)(-2), at == 0 ? 0 : (int)(at / 1000000 - 100000), at == 0 ? 0 : (int)(at % 1000000 - 100000), 0, 0, 0x211 | (at == 0 ? 2u : 0));
                    Win.SetLayeredWindowAttributes(h, 0, fade == 0 ? (byte)255 : (byte)(fade - 1), 2); Win.SetWindowLongW(h, -20, unchecked((int)(uint)(ex & 0xffffffff))); Win.RedrawWindow(h, IntPtr.Zero, IntPtr.Zero, 0x485);
                }
                if (Win.GetPropW(h, Awake) != IntPtr.Zero && !front) Stage.Calm(h);
                foreach (string name in all) Win.RemovePropW(h, name); return true;
            }, IntPtr.Zero);
            if (Marks != "") try { foreach (string f in Directory.GetFiles(Marks, "nhd-cua-so-*.txt")) { int pid; if (int.TryParse(Regex.Match(Path.GetFileName(f), @"\d+").Value, out pid) && pid != me && !Alive(pid, 0)) File.Delete(f); } } catch (Exception) { }
        }
    }

    /**
     * Ứng dụng còn đang làm hay đã nghỉ, đo bằng thời gian bộ xử lý của nó và mọi tiến trình con.
     * Chromium dựng trang ở một tiến trình riêng: cửa sổ vẫn trả lời ngay và không báo gì, trong khi trang còn cả hàng phím chưa nhận.
     */
    class Toil
    {
        readonly List<Process> all = new List<Process>(); readonly Stopwatch clock = Stopwatch.StartNew(); double cpu, at;
        public Toil(uint pid)
        {
            var kin = new HashSet<uint> { pid }; var map = Win.Processes(); for (int had = 0; had != kin.Count; ) { had = kin.Count; foreach (var x in map) if (kin.Contains(x.Value.Key)) kin.Add(x.Key); }
            foreach (uint id in kin) try { all.Add(Process.GetProcessById((int)id)); } catch (Exception) { } cpu = Sum(); at = clock.Elapsed.TotalMilliseconds;
        }
        double Sum() { double sum = 0; foreach (var p in all) try { sum += p.TotalProcessorTime.TotalMilliseconds; } catch (Exception) { } return sum; }
        /** Phần của một nhân đã dùng kể từ lần hỏi trước. */
        public double Share() { double sum = Sum(), now = clock.Elapsed.TotalMilliseconds, part = (sum - cpu) / Math.Max(1, now - at); cpu = sum; at = now; return part; }
    }

    /** Đưa một cửa sổ lên trên cùng trong chốc lát mà người dùng không thấy (gần như trong suốt) và không mất tiêu điểm, rồi trả về đúng chỗ cũ. */
    class Lift : IDisposable
    {
        static readonly List<Lift> live = new List<Lift>(); static Thread keeper; readonly IntPtr h, above; readonly RECT was; readonly uint move = 2; int ex; byte fade = 255; bool done, ready;
        Lift(IntPtr top, bool through, int dx, int dy, int? real = null, byte faded = 255)
        {
            h = top; Win.GetWindowRect(top, out was); ex = real ?? Win.GetWindowLongW(top, -20); if (real != null || !Lends(top, ex, out fade)) fade = faded; if (dx != 0 || dy != 0) move = 0;
            for (above = Win.GetWindow(top, 3); above != IntPtr.Zero && ((Win.GetWindowLongW(above, -20) & 8) != 0 || !Win.IsWindowVisible(above)); ) above = Win.GetWindow(above, 3);
            lock (live) { live.Add(this); if (keeper == null) { keeper = new Thread(Keep); keeper.IsBackground = true; keeper.Start(); } }
            Loan.Lifted(top, ex, fade, move == 0, was); Win.SetWindowLongW(top, -20, through ? Clear(top, ex) : ex | 0x80000); Win.SetLayeredWindowAttributes(top, 0, 1, 2); lock (live) { ready = true; Monitor.Pulse(live); } Win.SetWindowPos(top, (IntPtr)(-1), was.left + dx, was.top + dy, 0, 0, 0x211 | move);
        }
        /**
         * Ứng dụng tự đổi độ mờ trong lúc cửa sổ đang được mượn. Zalo làm vậy với mỗi cửa sổ con vừa mở, mỗi lần hiện lại từ khay và sau khi máy mở khóa: để 0, rồi 0,1 tới 0,3 giây sau đặt lại 255.
         * Để yên thì cửa sổ hiện ra trước mặt người dùng, mà trả lại đúng số 0 lúc mượn thì nó biến mất hẳn. Vì vậy giữ nó trong suốt, và nhớ số sau cùng ứng dụng muốn để trả.
         */
        bool Faded() { uint key, flags; byte now; if (!ready || !Win.GetLayeredWindowAttributes(h, out key, out now, out flags) || (flags & 2) == 0 || now == 1) return false; fade = now; ex |= 0x80000; return true; }
        static void Keep() { for (; ; Thread.Sleep(8)) lock (live) { while (live.Count == 0) Monitor.Wait(live); foreach (var x in live) if (x.Faded()) { Win.SetLayeredWindowAttributes(x.h, 0, 1, 2); Loan.Faded(x.h, x.ex, x.fade); } } }
        /**
         * Trong suốt, chuột đi xuyên qua, và không được nhận tiêu điểm: người dùng vừa đóng hay thu nhỏ cửa sổ của họ thì Windows trao tiêu điểm cho cửa sổ trên cùng, lúc ấy chính là cửa sổ đang nâng.
         * Kiểu không nhận tiêu điểm làm mất nút trên thanh tác vụ, nên cửa sổ có nút thì phải kèm kiểu bắt buộc có nút.
         */
        static int Clear(IntPtr top, int ex) { return ex | 0x08080020 | (Win.GetWindow(top, 4) == IntPtr.Zero && (ex & 0x80) == 0 ? 0x40000 : 0); }
        /**
         * Có mượn được cửa sổ này không, và độ mờ nó đang có để trả lại đúng như cũ. Ứng dụng đặt một độ mờ chung cho cả cửa sổ thì mượn được: Zalo mang kiểu ấy từ lần đầu hiện lại từ khay.
         * Cửa sổ tự vẽ độ trong suốt cho từng điểm, hay vốn luôn nằm trên cùng, thì không.
         */
        static bool Lends(IntPtr top, int ex, out byte fade) { uint key, flags; fade = 255; return (ex & 8) == 0 && ((ex & 0x80000) == 0 || Win.GetLayeredWindowAttributes(top, out key, out fade, out flags) && flags == 2); }
        static bool Can(IntPtr top) { byte fade; return !Win.IsIconic(top) && Lends(top, Win.GetWindowLongW(top, -20), out fade); }
        /** Phần cửa sổ, kể cả hộp thoại của nó, mà người dùng đang nhìn thấy trên màn hình, tính bằng phần trăm. off: phần nằm ngoài mọi màn hình. */
        public static int Seen(IntPtr top, out int off)
        {
            RECT r; off = 0; if (Win.IsIconic(top) || Win.Cloaked(top) || !Win.GetWindowRect(top, out r)) return 0; int seen = 0; IntPtr root = Win.GetAncestor(top, 3);
            for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++)
            {
                var p = new POINT(); p.x = r.left + 9 + (r.right - r.left - 18) * i / 7; p.y = r.top + 9 + (r.bottom - r.top - 18) * j / 7;
                if (Win.MonitorFromPoint(p, 0) == IntPtr.Zero) off++; else if (Win.GetAncestor(Win.WindowFromPoint(p), 3) == root) seen++;
            }
            off = off * 100 / 64; return seen * 100 / 64;
        }
        /** Không còn điểm nào của cửa sổ lộ ra trên màn hình. */
        public static bool Covered(IntPtr top)
        {
            RECT r; if (Win.IsIconic(top) || !Win.GetWindowRect(top, out r)) return true;
            for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++) { var p = new POINT(); p.x = r.left + 9 + (r.right - r.left - 18) * i / 7; p.y = r.top + 3 + (r.bottom - r.top - 12) * j / 7; if (Win.MonitorFromPoint(p, 0) != IntPtr.Zero && Win.GetAncestor(Win.WindowFromPoint(p), 2) == top) return false; }
            return true;
        }
        /** WPF chỉ nhận cú bấm khi con trỏ thật đang nằm trên cửa sổ và cửa sổ không bị che ở đó. Dời cửa sổ cho đúng chỗ cần bấm nằm dưới con trỏ của người dùng, thay vì dời con trỏ. */
        public static Lift Under(IntPtr top, int x, int y)
        {
            POINT c; if (!Can(top)) throw new Exception("HIDDEN: ứng dụng này chỉ nhận cú bấm khi con trỏ thật nằm trên nó, mà cửa sổ kiểu này không dời được. Dùng nút, menu hoặc phím tắt khác.");
            // Trong lúc này một cú bấm thật sẽ rơi vào ứng dụng: chỉ làm khi chuột đã nằm yên một lúc.
            Rest(600, 10000); Win.GetCursorPos(out c); var l = new Lift(top, false, c.x - x, c.y - y); l.at = c; return l;
        }
        /** WinForms chỉ coi là một cú bấm khi chỗ đó không bị cửa sổ khác che. Đưa cửa sổ, lúc ấy trong suốt, tới góc màn hình không có con trỏ của người dùng, bấm xong trả về: cú bấm của họ không thể rơi vào đây. */
        public static Lift Aside(IntPtr top, int x, int y)
        {
            RECT r; POINT p = new POINT(), c; p.x = x; p.y = y; var m = new MONITOR(); m.size = Marshal.SizeOf(m); if (Win.GetAncestor(Win.WindowFromPoint(p), 2) == top || !Can(top) || !Win.GetWindowRect(top, out r) || !Win.GetCursorPos(out c) || !Win.GetMonitorInfoW(Win.MonitorFromWindow(top, 2), ref m)) return null;
            int dx = 0, dy = 0; long least = long.MaxValue;
            for (int i = 0; i < 4; i++)
            {
                int ax = ((i & 1) == 0 ? m.all.left + 2 : m.all.right - 3) - x, ay = ((i & 2) == 0 ? m.all.top + 2 : m.all.bottom - 3) - y;
                if (c.x >= r.left + ax - 60 && c.x < r.right + ax + 60 && c.y >= r.top + ay - 60 && c.y < r.bottom + ay + 60) continue;
                long size = (long)(Math.Min(r.right + ax, m.all.right) - Math.Max(r.left + ax, m.all.left)) * (Math.Min(r.bottom + ay, m.all.bottom) - Math.Max(r.top + ay, m.all.top)); if (size < least) { least = size; dx = ax; dy = ay; }
            }
            if (least == long.MaxValue) Rest(600, 10000); var l = new Lift(top, false, dx, dy); l.own = true; return l;
        }
        bool own;
        /** Chuột nằm yên, không giữ nút nào, đủ lâu. */
        static void Rest(int still, int max)
        {
            if (Win.IdleMs() >= still) return; POINT was, now; Win.GetCursorPos(out was); var calm = Stopwatch.StartNew();
            for (var sw = Stopwatch.StartNew(); calm.ElapsedMilliseconds < still && Win.IdleMs() < still; Thread.Sleep(20))
            {
                Win.GetCursorPos(out now); if (now.x != was.x || now.y != was.y || Held()) { was = now; calm = Stopwatch.StartNew(); }
                if (sw.ElapsedMilliseconds > max) throw new Exception("BUSY: ứng dụng này chỉ nhận cú bấm khi con trỏ thật đứng yên, mà người dùng đang dùng chuột. Chưa bấm gì, thử lại sau.");
            }
        }
        static bool Held() { return ((Win.GetAsyncKeyState(1) | Win.GetAsyncKeyState(2) | Win.GetAsyncKeyState(4)) & 0x8000) != 0; }
        POINT at;
        /** Người dùng vừa di hay bấm chuột trong lúc cửa sổ nằm dưới con trỏ. */
        public bool Stirred { get { POINT c; Win.GetCursorPos(out c); return c.x != at.x || c.y != at.y || Held(); } }
        /** Cửa sổ này đang được đưa tới dưới con trỏ. */
        public static bool Here(IntPtr top) { lock (live) foreach (var x in live) if (x.h == top && x.move == 0) return true; return false; }
        /** Chromium bị che ngay lúc mở thì không dựng trang: cho nó nghĩ mình đang hiện. Cú bấm của người dùng vẫn đi xuyên qua. */
        public static Lift Show(IntPtr top) { return Can(top) ? new Lift(top, true, 0, 0) : null; }
        /** Cửa sổ đang nâng để chuột đi xuyên qua, nên Windows không kể nó khi được hỏi cửa sổ nào nằm ở một chỗ. Có việc cần được kể tới thì bỏ kiểu ấy trong chốc lát. */
        class Firm : IDisposable
        {
            readonly IntPtr h; public Firm(IntPtr top) { h = top; Set(false); }
            void Set(bool through) { int ex = Win.GetWindowLongW(h, -20); Win.SetWindowLongW(h, -20, through ? ex | 0x20 : ex & ~0x20); }
            public void Dispose() { lock (live) if (live.Exists(delegate(Lift x) { return x.h == h; })) Set(true); }
        }
        /** Để cửa sổ nằm trên cùng, trong suốt, mà chuột chạm được. Một cú bấm thật lúc này sẽ rơi vào nó nên chờ chuột của người dùng nằm yên đã. Không mượn được cửa sổ thì null. */
        public static IDisposable Solid(IntPtr top)
        {
            bool up; lock (live) up = live.Exists(delegate(Lift x) { return x.h == top; }); if (!up && !Can(top)) return null;
            Rest(600, 10000); if (up) return new Firm(top); return new Lift(top, false, 0, 0);
        }
        /** Cửa sổ đang thu nhỏ: làm trong suốt trước rồi mới mở ra, kẻo nó hiện lên màn hình người dùng trong chốc lát. */
        public static Lift Open(IntPtr top)
        {
            int ex = Win.GetWindowLongW(top, -20); byte fade; if (!Lends(top, ex, out fade)) { Start.Restore(top); return null; }
            Loan.Lifted(top, ex, fade, false, new RECT()); Win.SetWindowLongW(top, -20, Clear(top, ex)); Win.SetLayeredWindowAttributes(top, 0, 1, 2); Start.Restore(top);
            uint key, flags; byte now; if (Win.GetLayeredWindowAttributes(top, out key, out now, out flags) && (flags & 2) != 0 && now != 1) { ex |= 0x80000; fade = now; } return new Lift(top, true, 0, 0, ex, fade);
        }
        /** Đã trả lại, kể cả khi do người dùng vừa mở cửa sổ. */
        public bool Over { get { return done; } }
        public void Dispose()
        {
            lock (live) { if (done) return; done = true; live.Remove(this); Faded(); } if (!Win.IsWindow(h)) { Loan.Lowered(h); return; } Win.SetWindowPos(h, (IntPtr)(-2), was.left, was.top, 0, 0, 0x211 | move);
            // Người dùng vừa tự mở đúng cửa sổ này thì để nó ở trên, không trả về dưới những cửa sổ khác.
            if (above != IntPtr.Zero && Win.IsWindow(above) && Win.GetForegroundWindow() != h) Win.SetWindowPos(h, above, 0, 0, 0, 0, 0x213);
            // Hộp thoại mở ra đúng lúc cửa sổ đang được nâng cũng nằm trên cùng: đưa xuống theo, nằm ngay trên cửa sổ của nó.
            if (own && above != IntPtr.Zero && Win.IsWindow(above)) { var with = Top.Group(h); for (int i = with.Count - 1; i >= 0; i--) if (with[i].h != h && with[i].cls != "#32768") { Win.SetWindowPos(with[i].h, (IntPtr)(-2), 0, 0, 0, 0, 0x213); Win.SetWindowPos(with[i].h, above, 0, 0, 0, 0, 0x213); } }
            Win.SetLayeredWindowAttributes(h, 0, fade, 2); Win.SetWindowLongW(h, -20, ex); Win.RedrawWindow(h, IntPtr.Zero, IntPtr.Zero, 0x485); Loan.Lowered(h);
        }
        /** Trả lại mọi cửa sổ đang nâng: khi tiến trình này tắt, hoặc khi người dùng vừa mở đúng cửa sổ đó. */
        public static void Drop(IntPtr only) { Lift[] all; lock (live) all = live.ToArray(); foreach (var x in all) if (only == IntPtr.Zero || x.h == only) x.Dispose(); }
    }

    /** Trang trong ứng dụng Chromium (Zalo, Antigravity…) ngừng dựng khi bị che hoặc thu nhỏ. Có lệnh thì cho nó nghĩ mình đang hiện, xong lệnh cuối vài giây thì trả về như cũ. */
    static class Stage
    {
        class Held { public Lift lift; public bool iconic, awake; public int users; public long until; }
        static readonly Dictionary<IntPtr, Held> on = new Dictionary<IntPtr, Held>(); static Timer tick;
        static long Now { get { return Stopwatch.GetTimestamp() * 1000 / Stopwatch.Frequency; } }
        static IntPtr Page(IntPtr main) { uint pid; return Top.ChildOf(main, "Chrome_RenderWidgetHostHWND", out pid); }
        static readonly Dictionary<string, bool> electrons = new Dictionary<string, bool>(); static readonly HashSet<string> clear = new HashSet<string>(); static readonly HashSet<IntPtr> mute = new HashSet<IntPtr>();
        /** Tệp chạy của cửa sổ nếu đó là ứng dụng Electron, không thì rỗng. Nhận ra nhờ tệp khởi động V8 nằm cạnh tệp chạy, trong đó số đời có đuôi "-electron". */
        static string Electron(IntPtr main)
        {
            uint pid; Win.GetWindowThreadProcessId(main, out pid); string exe = Win.ExeOf(pid); bool yes; if (exe == "") return ""; lock (electrons) if (electrons.TryGetValue(exe, out yes)) return yes ? exe : "";
            foreach (string name in new[] { "v8_context_snapshot.bin", "snapshot_blob.bin" }) if (!yes) try
            {
                var head = new byte[96]; using (var f = new FileStream(Path.Combine(Path.GetDirectoryName(exe), name), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) f.Read(head, 0, 96); yes = Encoding.ASCII.GetString(head).Contains("-electron");
            } catch (Exception) { }
            lock (electrons) electrons[exe] = yes; return yes ? exe : "";
        }
        /**
         * Ứng dụng Electron (Zalo, Discord, Figma) bị che kín mà trang vẫn dựng như thường: đọc và bấm được ngay, không cần nâng cửa sổ lên. Tài liệu của Electron ghi vậy cho Windows, thử trên các đời 20, 28, 37, 43, 44 cũng đúng vậy.
         * Không nhận ra là Electron thì coi như trang ngủ khi bị che, như trong trình duyệt.
         */
        public static bool Steady(IntPtr main) { return Electron(main) != ""; }
        /**
         * Khung chứa trang đã ẩn mà không hiện lại (xem Take). Electron đời 43 thì Windows vẫn đọc được trang; đời 37 trở về trước thì chỉ đọc được qua khung ấy nên cửa sổ thành ra trống trơn. Cho khung hiện lại, đúng như ở một cửa sổ vừa mở.
         * Có từ hai khung trở lên là ứng dụng tự ẩn bớt: để yên.
         */
        static void Revive(IntPtr main)
        {
            string exe = Electron(main); if (exe == "" || !Win.IsWindowVisible(main) || Win.IsIconic(main)) return; lock (clear) if (clear.Contains(exe)) return; int n = 0; IntPtr page = IntPtr.Zero;
            Win.EnumChildWindows(main, delegate(IntPtr c, IntPtr l) { if (Win.Class(c) == "Chrome_RenderWidgetHostHWND") { page = c; n++; } return true; }, IntPtr.Zero); if (n != 1 || Win.IsWindowVisible(page)) return;
            if (Ui.Reads(main)) { lock (clear) clear.Add(exe); return; }
            Win.ShowWindowAsync(page, 8); for (int i = 0; i < 25 && !Win.IsWindowVisible(page); i++) Thread.Sleep(20); Ui.Web(main, 3000);
        }
        /** Cửa sổ đang thu nhỏ cũng được mở ra để làm việc rồi thu nhỏ lại: xong việc thì màn hình của người dùng như chưa có gì. */
        public static void Enter(IntPtr main, bool restore) { bool web = Win.Class(main).StartsWith("Chrome_WidgetWin_"); Take(main, restore, web); if (web) Revive(main); }
        static void Take(IntPtr main, bool restore, bool web)
        {
            bool wait = false, kept = false, born = false;
            lock (on)
            {
                Held h; on.TryGetValue(main, out h); if (h != null && h.lift != null && h.lift.Over) h.lift = null;
                // Đang thu nhỏ thì Chromium gỡ khung chứa trang ra khỏi cửa sổ, nên khi đó nhận ra nó bằng lớp của chính cửa sổ. Trang nằm trong một cửa sổ thường (WebView2) thì vẫn nhận cú bấm mà không còn gì để đọc: cũng phải mở ra.
                if (Win.IsIconic(main) && (web || restore || Win.Web(main)))
                {
                    if (h == null) on[main] = h = new Held(); h.iconic = true; Loan.Opened(main);
                    // Người dùng thu nhỏ nó giữa chừng: trả lại hết rồi mượn lại từ đầu.
                    if (h.awake) { Calm(main); h.awake = false; Loan.Slept(main); } if (h.lift != null) { h.lift.Dispose(); h.lift = null; }
                    kept = web && Page(main) != IntPtr.Zero; if (web) h.lift = Lift.Open(main); else Start.Restore(main); wait = web;
                }
                else if (web && (h == null || h.lift == null) && !Steady(main) && Lift.Covered(main))
                {
                    // Không mượn được thì trang vẫn bị che như cũ: đọc cái đang có, chờ nó hiện ra là chờ vô ích.
                    var lift = Lift.Show(main); if (lift != null) { if (h == null) on[main] = h = new Held(); h.lift = lift; wait = true; born = Page(main) == IntPtr.Zero; }
                }
                if (h == null) return; h.users++; Tick();
            }
            // Đang thu nhỏ mà khung chứa trang vẫn nằm trong cửa sổ: ứng dụng không cho trang ngủ (Zalo), mở ra là đọc được. Khung ấy đã ẩn một lần thì không bao giờ hiện lại, nên chờ nó thì mỗi lệnh trên Zalo mất thêm 2,4 giây.
            if (!wait || kept && Page(main) != IntPtr.Zero) return;
            // Khung chứa trang chỉ hiện lại khi Chromium đã nhận ra cửa sổ đang hiện. Cửa sổ nào đã một lần chờ hết mức mà không thấy thì từ sau chỉ chờ chừng 0,2 giây.
            bool seen = Win.IsWindowVisible(Page(main)), known; lock (mute) known = mute.Contains(main);
            for (int i = 0; !seen && i < (known ? 8 : 75); i++) { Thread.Sleep(20); seen = Win.IsWindowVisible(Page(main)); }
            if (seen == known) lock (mute) { if (seen) mute.Remove(main); else mute.Add(main); }
            // Cửa sổ vừa mở ra đã bị che thì chưa có trang nào: nâng lên rồi nó mới bắt đầu dựng.
            if (born && Page(main) != IntPtr.Zero) Ui.Web(main, 6000);
        }
        /**
         * Người dùng bảo mở cho họ xem: trả lại cửa sổ nếu đang mượn, mở ra nếu đang thu nhỏ, rồi đặt lên trên mọi cửa sổ thường. Không kích hoạt nó, nên họ đang gõ ở đâu thì vẫn gõ tiếp ở đó.
         * seen: phần họ nhìn thấy được, tính bằng phần trăm. Còn thiếu thì off: phần nằm ngoài màn hình; away: cửa sổ nằm ở màn hình ảo khác.
         */
        public static Dictionary<string, object> Show(IntPtr main)
        {
            Held h; lock (on) if (on.TryGetValue(main, out h)) { if (h.lift != null) { h.lift.Dispose(); h.lift = null; } if (h.iconic) { h.iconic = false; Loan.Closed(main); } }
            Start.Restore(main); int seen = 0, off = 0; bool pinned = (Win.GetWindowLongW(main, -20) & 8) != 0;
            for (int i = 0; i < 3 && seen < 90; i++) { Win.SetWindowPos(main, (IntPtr)(-1), 0, 0, 0, 0, 0x53); if (!pinned) Win.SetWindowPos(main, (IntPtr)(-2), 0, 0, 0, 0, 0x53); Thread.Sleep(150); seen = Lift.Seen(main, out off); }
            var said = new Dictionary<string, object> { { "seen", seen } }; if (Win.Cloaked(main)) said["away"] = true; else if (off > 0) said["off"] = off; return said;
        }
        /** Người dùng vừa tự mở cửa sổ này: từ giờ nó là của họ, đừng thu nhỏ lại nữa. */
        public static void Taken(IntPtr main) { lock (on) { Held h; if (!on.TryGetValue(main, out h) || !h.iconic) return; h.iconic = false; } Loan.Closed(main); }
        static void Tick() { if (tick == null) tick = new Timer(delegate { Sweep(false); }, null, 500, 500); }
        public static void Leave(IntPtr main) { lock (on) { Held h; if (on.TryGetValue(main, out h)) { if (h.users > 0) h.users--; h.until = Now + (h.iconic && h.lift == null ? 60000 : 3000); } } }
        /**
         * Phím và chuột gửi vào nền làm trang tưởng cửa sổ đang có tiêu điểm, và cứ tưởng vậy mãi: Zalo khi đó coi tin mới đến là đã xem, không báo cho người dùng.
         * Nên báo hẳn hoi cho riêng nó là có tiêu điểm trước khi gõ, rồi báo thôi khi việc xong. Cửa sổ người dùng đang dùng không đổi.
         */
        public static void Wake(IntPtr top, bool again = false)
        {
            if (top == IntPtr.Zero || Win.GetForegroundWindow() == top || Win.IsIconic(top) || !Win.Class(top).StartsWith("Chrome_WidgetWin_")) return;
            lock (on) { Held h; if (!on.TryGetValue(top, out h)) { on[top] = h = new Held(); Tick(); } h.until = Math.Max(h.until, Now + 20000); if (h.awake && !again) return; h.awake = true; Loan.Woken(top); }
            Tell(top, 1);
        }
        static void Tell(IntPtr top, int active) { IntPtr r; Win.SendMessageTimeoutW(top, 6, (IntPtr)active, IntPtr.Zero, 2, 1500, out r); }
        public static void Calm(IntPtr top) { if (!Win.Calm(top)) Tell(top, 0); }
        static void Sweep(bool all)
        {
            var done = new List<KeyValuePair<IntPtr, Held>>(); lock (on) foreach (var x in new List<KeyValuePair<IntPtr, Held>>(on)) if (all || x.Value.users <= 0 && Now > x.Value.until) { on.Remove(x.Key); done.Add(x); }
            // Trả hình dạng cửa sổ trước: lúc tắt chỉ có chưa tới một giây, mà câu báo thôi tiêu điểm có thể phải chờ ứng dụng.
            // Vốn thu nhỏ thì thu nhỏ lại trong lúc còn trong suốt, để không thoáng hiện lên màn hình.
            foreach (var x in done) { if (x.Value.iconic && Win.IsWindow(x.Key) && Win.GetForegroundWindow() != x.Key) Win.ShowWindow(x.Key, 7); if (x.Value.lift != null) x.Value.lift.Dispose(); if (x.Value.iconic) Loan.Closed(x.Key); }
            foreach (var x in done) if (x.Value.awake) { if (Win.GetForegroundWindow() != x.Key) Calm(x.Key); Loan.Slept(x.Key); }
        }
        public static void End() { Sweep(true); Lift.Drop(IntPtr.Zero); }
    }

    /** Một điều khiển đọc được từ UI Automation. */
    class Node
    {
        public IElem e; public int i, parent = -1, pane = -1, type, toggle = -1, expand = -1; public string name = "", value, aid = "", cls = "", fw = "", help = "", label, text, hint;
        public RECT r; public IntPtr hwnd, host, top; public bool web, enabled, off, far, pwd, focus, ro = true, canInvoke, canValue, canToggle, canSelect, canExpand, canRange, canText, canScroll, canSide, selected, keep, part, rich, asleep, head, gone, modal, moved; public double range; public List<string> opts; public List<Node> cells;
        public int W { get { return r.right - r.left; } }
        public int H { get { return r.bottom - r.top; } }
        public bool Seen { get { return !off && W > 0 && H > 0; } }
        /** Đang hiện, hay cuộn trang web là thấy. */
        public bool OnPage { get { return Seen || far; } }
        /** Ô để điền hay chọn. */
        public bool Field { get { return !part && (rich || type == 50004 || type == 50003 || type == 50002 || type == 50013 || type == 50016 && (canRange || canValue) || type == 50015 || Date || (type == 50030 && !ro) || (canToggle && type != 50000 && type != 50007) || (canValue && !ro && !Item && !Box)); } }
        /** Danh sách, bảng, cây. */
        public bool Box { get { return type == 50008 || type == 50023 || type == 50036 || type == 50028; } }
        public bool Item { get { return type == 50007 || type == 50024 || type == 50029 || type == 50011 || type == 50019 || type == 50034 || type == 50035; } }
        /** WinForms, Win32: điều khiển trả lời ngay trong luồng của ứng dụng, và nhận thông điệp cửa sổ. */
        public bool Native { get { if (fw == "WinForm" || fw == "Win32") return true; return fw == "" && Win.Class(host).StartsWith("WindowsForms10."); } }
        public bool Track { get { return cls.IndexOf("msctls_trackbar32", StringComparison.OrdinalIgnoreCase) >= 0; } }
        public bool Date { get { return cls.IndexOf("SysDateTimePick32", StringComparison.OrdinalIgnoreCase) >= 0; } }
        /** Ô có nút, chữ gợi ý hay ô con bên trong: những thứ đó là ruột của ô, không phải điều khiển riêng. */
        public bool Shell { get { return Field && (rich || type == 50004 || type == 50003 || type == 50015 || type == 50016 || Date || cls == "DatePicker"); } }
        public bool Press { get { return type == 50000 || type == 50005 || type == 50031 || Item || canInvoke; } }
    }
    class Snap { public int id; public IntPtr main; public List<Top> tops; public List<Node> nodes; public long ms; public bool cut, modal; }

    static class Ui
    {
        const int NAME = 30005, TYPE = 30003, AID = 30011, CLS = 30012, RECTP = 30001, ENABLED = 30010, OFF = 30022, PWD = 30019, FOCUS = 30008, HWND = 30020, FW = 30024, HELP = 30013, FOCUSABLE = 30009, ARIA = 30102, ROLE = 30101, MODAL = 30077,
            P_INVOKE = 30031, P_TOGGLE = 30041, TOGGLE = 30086, P_SELECT = 30036, SELECTED = 30079, P_EXPAND = 30028, EXPAND = 30070, P_VALUE = 30043, VALUE = 30045, RO = 30046, P_RANGE = 30033, RANGE = 30047, P_TEXT = 30040, P_SCROLL = 30034, ACTION = 30100, UPDOWN = 30058, SIDEWAYS = 30057;
        static readonly int[] Props = { NAME, TYPE, AID, CLS, RECTP, ENABLED, OFF, PWD, FOCUS, HWND, FW, HELP, P_INVOKE, P_TOGGLE, TOGGLE, P_SELECT, SELECTED, P_EXPAND, EXPAND, P_VALUE, VALUE, RO, P_RANGE, RANGE, P_TEXT, P_SCROLL }, WebProps = { FOCUSABLE, ARIA, ROLE, MODAL, UPDOWN, SIDEWAYS };
        static readonly IUia ui = Create();
        // Ứng dụng WPF trả lời từng thuộc tính của từng điều khiển, mỗi câu gần 0,1 ms: những câu chỉ dành cho trang web thì chỉ hỏi cửa sổ có trang web.
        static readonly ICache tree = Cache(7, false), treeWeb = Cache(7, true), seenOnly = Cache(7, false), seenWeb = Cache(7, true), one = Cache(1, true), level = Cache(3, true), bare = Bare(), thin = Thin(1), kin = Thin(7);
        static ICache Whole(IntPtr top, bool seen) { bool web = Win.Web(top); return seen ? web ? seenWeb : seenOnly : web ? treeWeb : tree; }
        static readonly LinkedList<Snap> snaps = new LinkedList<Snap>(); static int nextId = (int)(DateTime.UtcNow.Ticks / 10000000 % 1000000) * 1000; // bộ điều khiển chạy lại thì mã cũ không trùng mã mới
        /** Loại cửa sổ vừa không trả lời kịp một lượt đọc cả cây, và lúc nào: trong một phút tới đọc nó từng tầng. Máy bận nhất thời cũng gây ra, nên không nhớ mãi. */
        static readonly Dictionary<string, int> slow = new Dictionary<string, int>();
        static bool Slow(string cls) { int at; lock (slow) return slow.TryGetValue(cls, out at) && Environment.TickCount - at < 60000; }
        /** Cửa sổ có danh sách dài, đọc hết mất hơn một giây: từ lần sau chỉ lấy những gì đang hiện, cần thứ đang khuất thì tìm theo chữ hoặc đọc hết. */
        static readonly HashSet<IntPtr> heavy = new HashSet<IntPtr>();
        static Ui()
        {
            // Hỏi "có đang khuất không" trước: dòng khuất bị loại ngay sau một câu hỏi, nhanh gấp ba so với hỏi loại trước.
            // Khung cuộn của trang web thường là một khối trơn, UI Automation không coi là điều khiển: phải lấy thêm, không thì cuộn nhầm chỗ, và bảng chỉ dựng những dòng đang hiện thì đọc thiếu mà không ai biết.
            var web = ui.CreateOrCondition(ui.get_ControlViewCondition(), ui.CreatePropertyCondition(P_SCROLL, true)); treeWeb.set_TreeFilter(web);
            seenOnly.set_TreeFilter(ui.CreateAndCondition(ui.CreatePropertyCondition(OFF, false), ui.get_ControlViewCondition())); seenWeb.set_TreeFilter(ui.CreateAndCondition(ui.CreatePropertyCondition(OFF, false), web));
        }

        static IUia Create()
        {
            var u = (IUia)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("e22ad333-b25f-460c-83d0-0581107395c9")));
            // Mặc định UI Automation tự đưa tiêu điểm (và cửa sổ) tới điều khiển trước khi bấm: tắt đi thì mới chạy nền được.
            u.set_AutoSetFocus(0); u.set_ConnectionTimeout(3000); u.set_TransactionTimeout(PATIENCE); return u;
        }
        static ICache Cache(int scope, bool web)
        {
            var c = ui.CreateCacheRequest(); foreach (int p in Props) c.AddProperty(p); if (web) foreach (int p in WebProps) c.AddProperty(p);
            c.set_TreeScope(scope); c.set_TreeFilter(ui.get_ControlViewCondition()); c.set_AutomationElementMode(1); return c;
        }
        /** Chỉ lấy tên, và tìm cả những thứ mà Windows không coi là điều khiển. */
        static ICache Bare() { var c = ui.CreateCacheRequest(); c.AddProperty(NAME); c.set_TreeScope(1); c.set_TreeFilter(ui.get_RawViewCondition()); c.set_AutomationElementMode(0); return c; }
        /** Chỉ lấy loại, tên lớp và chỗ đứng, kể cả của những khối trơn: của chính nó (1), hay của mọi thứ nằm trong nó (7). */
        static ICache Thin(int scope) { var c = ui.CreateCacheRequest(); c.AddProperty(TYPE); c.AddProperty(CLS); c.AddProperty(RECTP); c.set_TreeScope(scope); c.set_TreeFilter(ui.get_RawViewCondition()); c.set_AutomationElementMode(1); return c; }
        /** Điều khiển của trang web nằm trong một cửa sổ mà Win.Web không nhận ra thì hỏi thẳng nó. */
        static object Web(IElem e, int property) { try { return e.GetCachedPropertyValue(property); } catch (ArgumentException) { return e.GetCurrentPropertyValue(property); } }
        /** Hành động mặc định. UI Automation phải tự suy ra nó, một mình nó tốn một phần tư thời gian đọc cả cây của ứng dụng WPF: chỉ hỏi khi sắp bấm. */
        public static string Action(Node n) { return S(n.e.GetCurrentPropertyValue(ACTION)); }
        static string S(object o) { return o as string ?? ""; }
        static bool B(object o) { return o is bool && (bool)o; }
        static int I(object o, int d) { return o is int ? (int)o : d; }
        public static string Clean(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var b = new StringBuilder(s.Length); bool gap = false;
            foreach (char c in s)
            {
                if (c >= '\u200b' && c <= '\u200f' || c == '\u2060' || c == '\ufeff' || c == '\ufffc' || c >= '\ue000' && c <= '\uf8ff') continue;
                if (char.IsWhiteSpace(c) || c < ' ') { gap = b.Length > 0; continue; }
                if (gap) { b.Append(' '); gap = false; }
                b.Append(c);
            }
            return b.ToString();
        }

        static readonly Regex writer = new Regex("(rich|text|chat|msg|message|reply|comment)[-_ ]?(input|editor|area)(?![-_]?(container|wrapper|button|btn|icon|tool))|composer(?![-_]?(container|wrapper|button|btn|icon|tool))|prosemirror|ql-editor|draft-?editor", RegexOptions.IgnoreCase), vacant = new Regex("(?<![a-z])(?<!no[tn]?[-_ ]?)(is)?(empty|blank|placeholder)(?![a-z])", RegexOptions.IgnoreCase);
        /** Chữ nằm bên trong điều khiển thứ i, mỗi dòng trên cửa sổ một dòng. Trong danh sách, mọi thứ nằm trong một điều khiển đứng liền ngay sau nó. */
        static string Words(List<Node> all, int i, out int end)
        {
            var b = new StringBuilder(); Node last = null; end = i;
            for (int k = i + 1; k < all.Count && all[k].parent >= i; k++) { end = k; var t = all[k]; if (t.type != 50020 || t.name == "") continue; if (last != null) b.Append(t.r.top >= last.r.bottom - 2 ? '\n' : ' '); b.Append(t.name); last = t; } return b.ToString();
        }
        /** Chỗ soạn đang trống thì trang web hay vẽ lời nhắc ("Nhập tin nhắn…") vào ngay trong nó. Lời nhắc là một khối riêng của trang thì tên lớp nói ra điều đó; vẽ bằng CSS thì xem Hint. */
        public static bool Blank(List<Node> all, int i, out string text)
        {
            int end, stop; text = Words(all, i, out end); if (vacant.IsMatch(all[i].cls)) return true;
            for (int k = i + 1; k <= end && text != ""; k++) if (vacant.IsMatch(all[k].cls) && Words(all, k, out stop) == text) return true; return false;
        }
        /**
         * Chữ duy nhất trong ô soạn mà lại không sửa được: gần như luôn là lời nhắc trang vẽ bằng CSS (:empty::before). Một thẻ nhắc tên ("@Người nhận") đứng một mình cũng trông đúng như vậy,
         * nên trước khi ghi đè phải hỏi Held.
         */
        public static string Hint(List<Node> all, int i)
        {
            string hint = "";
            try
            {
                for (int k = i + 1; k < all.Count && all[k].parent >= i; k++)
                {
                    var t = all[k]; if (t.type == 50026 || t.type == 50020 && t.name == "" && t.W <= 1) continue; // đoạn văn, và chỗ xuống dòng trong một ô trống
                    if (t.type != 50020 || t.name == "" || hint != "" || !S(Web(t.e, ARIA)).Contains("readonly=true")) return ""; hint = t.name;
                }
            }
            catch (COMException) { return ""; }
            return hint;
        }
        /** Ô soạn không có chữ nào mà có hình (biểu tượng cảm xúc, ảnh vừa dán): vẫn là thứ người dùng đang soạn. */
        static string Pictures(List<Node> all, int i)
        {
            string said = ""; for (int k = i + 1; k < all.Count && all[k].parent >= i; k++) if (all[k].type == 50006 && all[k].W >= 8 && all[k].H >= 8) said += (said == "" ? "" : ", ") + (all[k].name == "" ? "hình" : all[k].name); return said == "" ? "" : "[" + said + "]";
        }
        /**
         * Thứ người dùng đang để trong ô soạn, trống nếu ở đó chỉ có lời nhắc của trang. Không chắc là lời nhắc thì chọn hết ô rồi xem vùng chọn: chữ vẽ bằng CSS không bao giờ vào đó, chữ gõ và thẻ nhắc tên thì có.
         * Vùng chọn mới báo sau chừng 30 ms (đo trên WebView2 26/12/2026). Con trỏ đã nằm sẵn trong ô, kể cả khi tiêu điểm đã đi chỗ khác, thì không có dấu nào cho biết nó đã đổi hay chưa: chờ lâu hơn, và chờ cả lúc trang còn đang bận.
         */
        public static string Held(Node n)
        {
            var under = Below(n); string inner, text; if (Blank(under, 0, out inner)) return ""; text = n.asleep ? inner : Clean(AllText(n, 4000)); if (text == "") return Pictures(under, 0);
            var t = n.asleep || Hint(under, 0) != text ? null : Pattern<IText>(n, 10014); if (t == null) return text;
            try
            {
                uint pid; Win.GetWindowThreadProcessId(n.top, out pid); string box = Id(n.e), marked = Marked(t, box); var toil = marked == null ? null : new Toil(pid); t.get_DocumentRange().Select();
                for (Stopwatch sw = Stopwatch.StartNew(), calm = null; sw.ElapsedMilliseconds < 3000; )
                {
                    Thread.Sleep(25); marked = Marked(t, box); if (!string.IsNullOrEmpty(marked)) return text; if (marked == null) { calm = null; continue; }
                    if (calm == null) calm = Stopwatch.StartNew(); if (calm.ElapsedMilliseconds < (toil == null ? 100 : 500)) continue; if (toil == null || toil.Share() < 0.7) return ""; calm = null;
                }
            }
            catch (COMException) { }
            return text;
        }
        /** Chữ đang được chọn, null khi vùng chọn không nằm trong ô này. */
        static string Marked(IText t, string box)
        {
            var all = t.GetSelection(); if (all == null || all.get_Length() == 0) return null; var range = all.GetElement(0); var up = ui.CreateTreeWalker(ui.get_RawViewCondition()); int steps = 0;
            for (var e = range.GetEnclosingElement(); e != null && steps < 12; e = up.GetParentElementBuildCache(e, one), steps++) if (Id(e) == box) return Clean(range.GetText(200).Replace('\ufffc', '▪')); return null;
        }
        static string Id(IElem e) { return string.Join(",", e.GetRuntimeId()); }
        /** Dáng vẻ của một mục trên trang web: màu nền dưới chữ, tên lớp của nó và của mấy khối chứa nó (từ trong ra), rồi những thứ không phải chữ đứng cùng dòng với nó. */
        sealed class Dress { public string ground = ""; public readonly List<string> cls = new List<string>(), beside = new List<string>(); }
        /** Khối trơn không có trong control view nên phải đi ngược raw view. Tốn chừng 1 ms mỗi mục. */
        static Dress Dressed(Node n, Snap s, int ups)
        {
            var d = new Dress(); Node word = n.type == 50020 ? n : null; for (int k = n.i + 1; word == null && k < s.nodes.Count && s.nodes[k].parent >= n.i; k++) if (s.nodes[k].type == 50020 && s.nodes[k].name != "") word = s.nodes[k];
            try
            {
                var t = word != null ? Pattern<IText>(word, 10014) : null; var range = t != null ? t.get_DocumentRange() : null; // ô của bảng và nút là lá, chữ của chúng thuộc về trang
                if (range == null) { int p = n.parent; while (p >= 0 && s.nodes[p].type != 50030) p = s.nodes[p].parent; t = p < 0 ? null : Pattern<IText>(s.nodes[p], 10014); if (t != null) range = t.RangeFromChild(n.e); }
                object ink = range == null ? null : range.GetAttributeValue(40001); if (ink is int) d.ground = "#" + (((int)ink & 255) << 16 | (int)ink & 0xff00 | (int)ink >> 16 & 255).ToString("x6");
            }
            catch (COMException) { } catch (ArgumentException) { }
            d.cls.Add(n.cls); var up = ui.CreateTreeWalker(ui.get_RawViewCondition()); var e = (word ?? n).e; // đi từ chữ: thứ đứng cạnh chữ (ô vuông, dấu tích) nằm trong khối của mục
            for (int k = 0; k < ups; k++)
            {
                e = up.GetParentElementBuildCache(e, thin); if (e == null || e.get_CachedControlType() == 50030) break; d.cls.Add(S(e.GetCachedPropertyValue(CLS)));
                if (k == 0 && word != null) { var r = e.get_CachedBoundingRectangle(); if (r.bottom - r.top <= Math.Max(60, 3 * word.H)) Beside(e.BuildUpdatedCache(kin), d.beside); }
            }
            return d;
        }
        static void Beside(IElem e, List<string> list)
        {
            var kids = e.GetCachedChildren(); for (int k = 0; kids != null && k < kids.get_Length() && list.Count < 24; k++) { var kid = kids.GetElement(k); if (kid.get_CachedControlType() == 50020) continue; list.Add(S(kid.GetCachedPropertyValue(CLS))); Beside(kid, list); }
        }
        /**
         * Trang tự viết thường chỉ tô màu, hay gắn thêm một tên lớp, cho mục vừa được chọn. Cây giao diện không kể điều đó: bấm xong AI thấy như không có gì đổi, bấm lại hoặc chụp ảnh xem
         * (đo 26/12/2026: 13 lượt AI cho một lần chọn xã). Nhớ dáng vẻ của thứ sắp bấm để so với chính nó sau cú bấm.
         */
        sealed class Touch { public Node n; public Dress was; public uint[] tiles; public RECT at, here, held; public bool early; public long when; }
        static readonly Dictionary<IntPtr, Touch> touched = new Dictionary<IntPtr, Touch>();
        public static void Remember(IntPtr main, Node n, Snap from)
        {
            Touch t = null; if (n != null && from != null && n.fw == "Chrome" && !n.Field && !n.Box) try { t = new Touch { n = n, was = Dressed(n, from, 4) }; } catch (COMException) { }
            if (t != null) foreach (var x in from.nodes) if (x.focus && x.i != n.i && (x.Field || x.Press && x.H <= 80)) t.held = x.r;
            lock (touched) { if (touched.Count > 20) touched.Clear(); if (t == null) touched.Remove(main); else touched[main] = t; }
        }
        /** Nhớ hình của cửa sổ, gọi ngay trước khi gửi cú bấm, sau mọi lần cuộn và chờ. early: việc trước chưa xong hẳn, trang có khi còn đang trượt, nên khi so chỉ tin được là không có gì đổi. */
        public static void Pose(IntPtr main)
        {
            Touch t; lock (touched) if (!touched.TryGetValue(main, out t) || t.tiles != null) return; int left = Act.Left(main); t.early = left > 150; if (left > 0 && !t.early) Thread.Sleep(left);
            try { t.here = Fresh(t.n).r; } catch (Exception) { t.here = t.n.r; } RECT at; t.tiles = Sight.Tiles(main, out at); t.at = at; t.when = Stopwatch.GetTimestamp();
        }
        /** Bao nhiêu mili giây đã qua từ lúc cú bấm vừa rồi được gửi đi, không kể thời gian cuộn và chờ trước đó. -1: không có cú bấm nào như vậy. */
        public static int Ago(IntPtr main) { Touch t; lock (touched) if (!touched.TryGetValue(main, out t) || t.when == 0) return -1; return (int)((Stopwatch.GetTimestamp() - t.when) * 1000 / Stopwatch.Frequency); }
        /** Mọi chữ, giá trị và trạng thái đang thấy. Hai lần đọc ra cùng một chuỗi thì AI không thấy gì khác. */
        static string Says(Snap s) { var b = new StringBuilder(); foreach (var n in s.nodes) if (n.Seen) b.Append(n.type).Append(n.name).Append('\u0001').Append(n.value).Append('\u0001').Append(n.toggle).Append(n.selected).Append(n.expand).Append('\n'); return b.ToString(); }
        /**
         * Hình đổi trước, cây giao diện theo sau tới 0,2 giây: chỗ vừa được vẽ khác đi, hay còn đang trượt vào, có khi là câu "đã lưu" mà cây chưa kịp kể (Antigravity mất ba lượt đi tìm một câu như
         * vậy, đo 26/12/2026). Đọc lại chữ một lần rồi hãy nói là chỉ có hình đổi.
         */
        public static Dictionary<string, object> Restyled(IntPtr main, ref Snap s, Func<Snap> again)
        {
            var look = Restyled(main, s); if (look != null && (look.ContainsKey("drawn") || look.ContainsKey("most") || look.ContainsKey("moving"))) { string said = Says(s); Thread.Sleep(220); s = again(); if (Says(s) != said) return null; }
            if (look != null) look["ms"] = Ago(main); return look;
        }
        static string[] Differ(List<string> a, List<string> b) { for (int k = 0; k < a.Count && k < b.Count; k++) if (a[k] != b[k]) return new[] { a[k], b[k] }; return null; }
        /** Thứ vừa bấm nay trông khác lúc trước ở điểm nào; tên lớp, màu nền không nói lên điều gì thì so hình. null: không biết chắc. */
        public static Dictionary<string, object> Restyled(IntPtr main, Snap s)
        {
            Touch t; lock (touched) if (!touched.TryGetValue(main, out t)) return null;
            Node now = null; int same = 0; foreach (var x in s.nodes) if (x.fw == "Chrome" && x.type == t.n.type && x.name == t.n.name && x.Seen) { same++; if (Math.Abs(x.r.left - t.here.left) < 3 && Math.Abs(x.r.top - t.here.top) < 3) { now = x; same = 1; break; } if (now == null) now = x; }
            if (same > 1) now = null; var r = new Dictionary<string, object>(); Dress d = null; if (now != null) try { d = Dressed(now, s, 4); } catch (COMException) { }
            if (d != null)
            {
                if (d.ground != "" && t.was.ground != "" && d.ground != t.was.ground) r["ground"] = new[] { t.was.ground, d.ground };
                int more = d.beside.Count - t.was.beside.Count; var cls = Differ(t.was.cls, d.cls) ?? (more == 0 ? Differ(t.was.beside, d.beside) : null); if (cls != null) r["cls"] = cls; if (more != 0) r["beside"] = more;
            }
            return r.Count == 0 ? Redrawn(main, t, now, s) : r;
        }
        static bool In(RECT r, int x, int y, int room) { return x >= r.left - room && x < r.right + room && y >= r.top - room && y < r.bottom + room; }
        /** Một điểm vẽ khác đi cách chữ này bao xa: cùng dòng thì tính bề ngang; ngay dưới hay ngay trên chưa tới một dòng chữ (gạch chân của thẻ) thì coi là gần; còn lại là 99. */
        static int Apart(RECT r, int x, int y)
        {
            int line = Math.Min(40, Math.Max(18, r.bottom - r.top)), dx = Math.Max(0, Math.Max(r.left - x, x - r.right)), dy = Math.Max(0, Math.Max(r.top - y, y - r.bottom)); return dy <= 6 ? dx : dx == 0 && dy <= line ? 20 + 18 * dy / line : 99;
        }
        /**
         * So hình của trang trước và sau cú bấm, từng ô 8 điểm ảnh. same: không khác gì, nên AI khỏi chụp ảnh xem lại. moving: chỉ có hình đang chuyển động. drawn: tên những thứ nay vẽ khác đi, self: trong đó có thứ vừa bấm.
         * Con trỏ nhấp nháy, thanh cuộn, hình tự chuyển động không phải do cú bấm. Ô hay nút vừa mất con trỏ, ô vừa có con trỏ thì viền tự đổi màu: không biết trang có muốn nói gì không, nên
         * thôi. Chữ chỉ được vẽ mịn khác đi (trang vừa có hình chuyển động) thì mắt không thấy khác: cũng không nói gì.
         */
        static Dictionary<string, object> Redrawn(IntPtr main, Touch t, Node item, Snap s)
        {
            var pages = s.nodes.FindAll(delegate(Node n) { return n.type == 50030 && n.fw == "Chrome" && n.Seen && !n.Field; }); if (t.tiles == null || pages.Count == 0) return null; // một cửa sổ có thể chứa vài trang
            RECT at, later; var now = Sight.Tiles(main, out at); int wide = at.right - at.left, cols = (wide + Sight.Fine - 1) / Sight.Fine; if (now == null || now.Length != t.tiles.Length || wide != t.at.right - t.at.left) return null;
            int k = 0; bool vague = false; while (k < now.Length && now[k] == t.tiles[k]) k++; if (k == now.Length) return new Dictionary<string, object> { { "same", true } };
            if (t.early) return null; Thread.Sleep(90); var then = Sight.Tiles(main, out later); if (then == null || then.Length != now.Length) return null;
            Func<int, bool> moved = delegate(int i) { return then[2 * i] != now[2 * i]; }, other = delegate(int i) { return now[2 * i] != t.tiles[2 * i]; }, plain = delegate(int i) { return Sight.Far(t.tiles[2 * i + 1], now[2 * i + 1]); };
            var fields = new List<RECT>(); if (t.held.right > t.held.left) fields.Add(t.held); foreach (var n in s.nodes) if (n.focus && n.Field) fields.Add(n.r);
            var bars = s.nodes.FindAll(delegate(Node n) { return n.Seen && n.fw == "Chrome" && (n.canScroll || n.canSide || pages.Contains(n)); }); var open = new bool[now.Length / 2]; int blink = 0, left = 0;
            // Thanh cuộn rộng 17 điểm ảnh ở cỡ chữ 100% của Windows, ở cỡ 150% là 26: lấy theo cỡ thật kẻo nửa thanh cuộn lọt ra ngoài và bị kể là một chỗ vừa đổi.
            uint dpi, tall; if (Win.GetDpiForMonitor(Win.MonitorFromWindow(main, 2), 0, out dpi, out tall) != 0 || dpi == 0) dpi = 96; int bar = 17 * (int)dpi / 96 + Sight.Fine / 2 + 1;
            Func<int, int> X = delegate(int i) { return at.left + i % cols * Sight.Fine + Sight.Fine / 2; }, Y = delegate(int i) { return at.top + i / cols * Sight.Fine + Sight.Fine / 2; };
            for (k = 0; k < open.Length; k++)
            {
                if (!other(k) && !moved(k)) continue; int x = X(k), y = Y(k); if (!pages.Exists(delegate(Node n) { return In(n.r, x, y, 0); })) continue; if (fields.Exists(delegate(RECT f) { return In(f, x, y, 10); })) { blink++; continue; }
                if (bars.Exists(delegate(Node n) { return In(n.r, x, y, 0) && (x >= n.r.right - bar || y >= n.r.bottom - bar); })) vague = true; else open[k] = true;
            }
            var parts = Sight.Groups(open, cols); bool live = parts.RemoveAll(delegate(List<int> part) { return part.Exists(delegate(int i) { return moved(i); }); }) > 0; if (parts.RemoveAll(delegate(List<int> part) { return !part.Exists(delegate(int i) { return plain(i); }); }) > 0) vague = true; foreach (var part in parts) left += part.Count;
            if (left == 0) return live ? new Dictionary<string, object> { { "moving", true } } : vague || blink > 8 * fields.Count ? null : new Dictionary<string, object> { { "same", true } };
            long area = 0; foreach (var n in pages) area = Math.Max(area, (long)n.W * n.H); var v = new Dictionary<string, object>(); if ((long)left * Sight.Fine * Sight.Fine * 10 > area * 3) { v["most"] = true; return v; }
            // Khung chứa ("… - Web content", cả một bảng) chỉ được nêu tên khi không có chữ nào đứng gần chỗ vẽ khác đi.
            var around = new HashSet<int>(); foreach (var n in pages) for (int p = n.i; p >= 0; p = s.nodes[p].parent) around.Add(p); var words = s.nodes.FindAll(delegate(Node n) { return n.Seen && n.fw == "Chrome" && n.name != "" && !n.Box && !around.Contains(n.i); });
            foreach (var n in words) for (int p = n.parent; p >= 0 && around.Add(p); ) p = s.nodes[p].parent; var boxes = words.FindAll(delegate(Node n) { return around.Contains(n.i); }); words.RemoveAll(delegate(Node n) { return around.Contains(n.i); });
            boxes.Sort(delegate(Node a, Node b) { return ((long)a.W * a.H).CompareTo((long)b.W * b.H); }); var count = new Dictionary<int, int>(); int[] spot = null;
            foreach (var part in parts)
            {
                int l = int.MaxValue, u = int.MaxValue, r = 0, d = 0; foreach (int i in part) { l = Math.Min(l, X(i)); u = Math.Min(u, Y(i)); r = Math.Max(r, X(i)); d = Math.Max(d, Y(i)); }
                // Cả nền của một dòng đổi màu thì chỗ đổi trùm lên chữ của chính nó, viền thì bao quanh chữ ấy. Chữ đứng sát bên cạnh chỉ bị chạm mép thì không phải là thứ vừa đổi.
                Func<Node, double> under = delegate(Node n) { return Math.Max(0.0, Math.Min(n.r.right, r + 4) - Math.Max(n.r.left, l - 4)) * Math.Max(0, Math.Min(n.r.bottom, d + 4) - Math.Max(n.r.top, u - 4)) / ((double)n.W * n.H); };
                var hit = words.FindAll(delegate(Node n) { return part.Exists(delegate(int i) { return In(n.r, X(i), Y(i), 2); }); }); var here = hit.FindAll(delegate(Node n) { return under(n) > 0.5; });
                if (here.Count == 0) { here = words.FindAll(delegate(Node n) { return under(n) > 0.9; }); if (here.Count == 0 || here.Count > 3) here = hit; } bool known = false;
                foreach (int i in part)
                {
                    Node best = null; int near = here.Count > 0 ? int.MaxValue : 41; foreach (var n in here.Count > 0 ? here : words) { int gap = here.Count > 0 ? Math.Max(0, Math.Max(n.r.left - X(i), X(i) - n.r.right)) + Math.Max(0, Math.Max(n.r.top - Y(i), Y(i) - n.r.bottom)) : Apart(n.r, X(i), Y(i)); if (gap < near) { near = gap; best = n; } }
                    if (best == null) best = boxes.Find(delegate(Node n) { return In(n.r, X(i), Y(i), 0); }); if (best == null) continue; int c; count.TryGetValue(best.i, out c); count[best.i] = c + 1; known = true;
                }
                if (!known && spot == null) spot = new[] { (l + r) / 2 - at.left, (u + d) / 2 - at.top };
            }
            Predicate<int> own = delegate(int i) { if (item == null) return false; if (i == item.i) return true; int low = Math.Max(i, item.i), high = Math.Min(i, item.i); while (low > high) low = s.nodes[low].parent; return low == high && (high == item.i || s.nodes[i].name.Contains(item.name)); };
            var order = new List<int>(count.Keys); order.Sort(delegate(int a, int b) { return count[b] - count[a]; }); var names = new List<object>(); foreach (int i in order) if (own(i)) v["self"] = true; else if (names.Count < 4 && !names.Contains(s.nodes[i].name)) names.Add(s.nodes[i].name);
            v["drawn"] = names; if (spot != null) v["spot"] = spot; if (item != null && item.focus) v["focus"] = true; return v;
        }
        /** Tên lớp mà người viết trang hay gắn cho mục đang chọn, cả viết liền kiểu isActive. */
        static readonly Regex chosen = new Regex(@"(?i:(?:^|[\s_-])(?:on|active|checked|selected|current|pressed|chon|(?:dang|da)-?(?:chon|xem|mo)|hien-?tai)(?=$|[\s_-]))|[a-z](?:Active|Selected|Current|Checked)(?![a-z])", RegexOptions.CultureInvariant);
        /**
         * Những mục trang tô khác các mục đứng cạnh: thẻ, mục menu, lựa chọn, dòng của bảng do trang tự làm. Cây giao diện không kể màu, nên AI đọc thành chữ thì không biết mục nào đang được chọn.
         * Một nhóm là các dòng của một bảng, hay những mục cùng khung, cùng loại, cùng chiều cao, thẳng hàng hoặc thẳng cột, mỗi mục một tên. Chỉ hỏi khi kể cả cửa sổ cho AI.
         */
        public static List<int> Lit(Snap s)
        {
            var groups = new Dictionary<string, List<Node[]>>(); int[] box = new int[s.nodes.Count], row = new int[s.nodes.Count]; var field = new bool[s.nodes.Count]; var used = new HashSet<int>(); int many = 0; var lit = new List<int>();
            Action<string, Node, Node> put = delegate(string at, Node u, Node n) { List<Node[]> g; if (!groups.TryGetValue(at, out g)) groups[at] = g = new List<Node[]>(); g.Add(new[] { u, n }); };
            foreach (var n in s.nodes)
            {
                int p = n.parent; box[n.i] = n.Box ? n.i : p >= 0 ? box[p] : -1; row[n.i] = n.Box || p < 0 ? -1 : row[p] >= 0 ? row[p] : n.Item && box[n.i] >= 0 ? n.i : -1; field[n.i] = n.Field || n.rich || p >= 0 && field[p];
                if (field[n.i] || n.fw != "Chrome" || !n.Seen || n.name == "" || n.canToggle || n.selected) continue; Node u = n;
                // Ô có chữ đầu tiên của mỗi dòng nói thay cho cả dòng. Hàng tiêu đề thì không phải là dòng.
                if (box[n.i] >= 0) { if (row[n.i] < 0 || row[n.i] == n.i || !used.Add(row[n.i])) continue; u = s.nodes[row[n.i]]; if (!n.head && !u.head && !u.selected && !s.nodes[p].head) put("box " + box[n.i], u, n); continue; }
                if (n.type != 50020 && n.type != 50000 && n.type != 50005 || n.name.Length > 80 || n.H > 80) continue; put(p + " " + n.type + " " + n.H, n, n);
                // Mỗi mục là một khối riêng nhận cú bấm, chữ nằm trong khối: nhóm gồm các khối ấy.
                while (n.type == 50020 && u.parent >= 0 && s.nodes[u.parent].canInvoke && s.nodes[u.parent].H <= 160 && IsPlain(s.nodes[u.parent])) u = s.nodes[u.parent];
                if (u != n && used.Add(u.i)) put(u.parent + " khối " + u.H, u, n);
            }
            foreach (var pair in groups)
            {
                bool rows = pair.Key.StartsWith("box"); var g = pair.Value; var all = rows ? g : g.FindAll(delegate(Node[] a) { return g.Exists(delegate(Node[] b) { return a[0] != b[0] && (Math.Abs(a[0].r.left - b[0].r.left) < 2 || Math.Abs(a[0].r.top - b[0].r.top) < 2); }); });
                var names = new HashSet<string>(); foreach (var a in all) names.Add(a[1].name); if (all.Count < 3 || all.Count > 60 || !rows && names.Count < all.Count || (many += all.Count) > 150) continue;
                var looks = new List<Dress>(); try { foreach (var a in all) looks.Add(Dressed(a[1], s, 3)); } catch (COMException) { continue; }
                Predicate<string> says = delegate(string c) { return chosen.IsMatch(c); }; var on = looks.FindAll(delegate(Dress d) { return d.cls.Exists(says) || d.beside.Exists(says); });
                if (on.Count == all.Count) on.Clear(); else if (on.Count == 0)
                {
                    // Không có tên lớp nào nói lên điều đó: những mục có màu nền hiếm gặp trong nhóm. Bảng kẻ sọc có hai màu đều nhau thì không tính.
                    var count = new Dictionary<string, int>(); foreach (var d in looks) { int c; count.TryGetValue(d.ground, out c); count[d.ground] = c + 1; }
                    if (!count.ContainsKey("")) on = looks.FindAll(delegate(Dress d) { return count[d.ground] * 3 <= all.Count; }); if (on.Count * 3 > all.Count) on.Clear();
                }
                for (int k = 0; k < all.Count; k++) if (on.Contains(looks[k])) { int at = rows ? all[k][0].i : all[k][1].i; if (!lit.Contains(at)) lit.Add(at); }
            }
            return lit;
        }
        static Node Make(IElem e)
        {
            var n = new Node(); n.e = e; n.type = e.get_CachedControlType(); n.name = Clean(e.get_CachedName()); n.r = e.get_CachedBoundingRectangle(); n.hwnd = e.get_CachedNativeWindowHandle();
            n.aid = S(e.GetCachedPropertyValue(AID)); n.cls = S(e.GetCachedPropertyValue(CLS)); n.fw = S(e.GetCachedPropertyValue(FW)); n.help = Clean(S(e.GetCachedPropertyValue(HELP)));
            n.enabled = B(e.GetCachedPropertyValue(ENABLED)); n.off = B(e.GetCachedPropertyValue(OFF)); n.pwd = B(e.GetCachedPropertyValue(PWD)); n.focus = B(e.GetCachedPropertyValue(FOCUS));
            n.canInvoke = B(e.GetCachedPropertyValue(P_INVOKE)); n.canText = B(e.GetCachedPropertyValue(P_TEXT)); n.canScroll = B(e.GetCachedPropertyValue(P_SCROLL));
            if (n.canToggle = B(e.GetCachedPropertyValue(P_TOGGLE))) n.toggle = I(e.GetCachedPropertyValue(TOGGLE), -1);
            if (n.canSelect = B(e.GetCachedPropertyValue(P_SELECT))) n.selected = B(e.GetCachedPropertyValue(SELECTED));
            if (n.canExpand = B(e.GetCachedPropertyValue(P_EXPAND))) { n.expand = I(e.GetCachedPropertyValue(EXPAND), -1); if (n.expand == 3) n.canExpand = false; }
            if (n.canRange = B(e.GetCachedPropertyValue(P_RANGE))) { object v = e.GetCachedPropertyValue(RANGE); n.range = v is double ? (double)v : 0; }
            if (n.hwnd != IntPtr.Zero && n.Track) { n.canRange = true; n.range = Win.Send(n.hwnd, 0x400, 0, 0); return n; } // UI Automation đưa phần trăm chứ không phải số của thanh trượt
            if (n.canValue = B(e.GetCachedPropertyValue(P_VALUE))) { n.ro = B(e.GetCachedPropertyValue(RO)); if (!n.pwd) n.value = S(e.GetCachedPropertyValue(VALUE)); }
            if (n.fw == "Chrome" && n.canScroll) { n.canSide = B(Web(e, SIDEWAYS)); n.canScroll = B(Web(e, UPDOWN)); } // trang nào cũng nhận là cuộn được, kể cả khi mọi thứ đã nằm gọn trong khung
            if (n.fw == "Chrome" && n.type == 50029) n.head = S(Web(e, ROLE)) == "columnheader"; if (n.fw == "Chrome" && (n.type == 50032 || n.type == 50033 || n.type == 50026)) n.modal = B(Web(e, MODAL));
            // Chỗ soạn tin trong ứng dụng web là một khối thường cho phép gõ, không phải ô nhập: Chromium chỉ nói điều đó trong thuộc tính ARIA.
            if (n.fw == "Chrome" && n.canText && (n.type == 50004 ? !(n.canValue && !n.ro) || !n.canValue : n.type != 50030 && n.type != 50020) && B(Web(e, FOCUSABLE))) { string a = S(Web(e, ARIA)); n.rich = a.Contains("multiline=true") && !a.Contains("readonly=true"); }
            // Zalo khóa chỗ soạn tin mỗi khi nó mất tiêu điểm: ở nền thì chỉ còn là một khối chữ. Nhận ra nó nhờ tên đặt trong mã trang; Act.Focus sẽ đánh thức nó trước khi gõ.
            if (n.fw == "Chrome" && !n.rich && !n.canText && !n.canInvoke && !n.canValue && (n.type == 50026 || n.type == 50025) && writer.IsMatch(n.aid + " " + n.cls) && B(Web(e, FOCUSABLE))) n.rich = n.asleep = true;
            return n;
        }
        static void Flat(IElem e, int parent, IntPtr host, IntPtr top, List<Node> all, HashSet<IntPtr> seen)
        {
            var n = Make(e); n.parent = parent; n.host = n.hwnd != IntPtr.Zero ? n.hwnd : host; n.i = all.Count; n.top = top;
            if (n.hwnd != IntPtr.Zero) { seen.Add(n.hwnd); if (Win.GetAncestor(n.hwnd, 2) == n.hwnd) n.top = n.hwnd; }
            all.Add(n);
            var kids = e.GetCachedChildren(); if (kids == null) return;
            for (int k = 0, m = kids.get_Length(); k < m; k++) Flat(kids.GetElement(k), n.i, n.host, n.top, all, seen);
        }
        const int LISTMAX = 120; const uint PATIENCE = 6000;
        /** Đọc từng tầng, danh sách dài chỉ lấy ngần ấy dòng đầu. Ứng dụng còn đang làm nốt câu hỏi vừa bỏ dở thì câu đầu tiên cũng có thể quá giờ: cần đọc hết thì hỏi lại. */
        static void Levels(Top t, Snap s, HashSet<IntPtr> seen, bool full, int max)
        {
            IElem root = null; for (int k = 0; root == null; k++) try { root = ui.ElementFromHandleBuildCache(t.h, one); } catch (COMException x) { if (!full || k == 2 || !IsTimeout(x)) throw; }
            Levels(root, -1, t.h, t.h, s.nodes, seen, s, Environment.TickCount + (full ? 20000 : 5000), max);
        }
        static void Levels(IElem e, int parent, IntPtr host, IntPtr top, List<Node> all, HashSet<IntPtr> seen, Snap s, long until, int max)
        {
            var n = Make(e); n.parent = parent; n.host = n.hwnd != IntPtr.Zero ? n.hwnd : host; n.i = all.Count; n.top = top;
            if (n.hwnd != IntPtr.Zero) { seen.Add(n.hwnd); if (Win.GetAncestor(n.hwnd, 2) == n.hwnd) n.top = n.hwnd; }
            all.Add(n);
            if (n.type == 50000 || n.type == 50020 || n.type == 50006 || n.type == 50014 || n.type == 50002 || n.type == 50013) return;
            if (Environment.TickCount > until) { s.cut = true; return; }
            if (n.Box)
            {
                // Một dòng của bảng nhỏ nên lấy trọn trong một câu hỏi. Nhánh của cây thì có khi chứa cả nghìn mục: vẫn đi từng tầng.
                var w = ui.CreateTreeWalker(ui.get_ControlViewCondition()); int count = 0; bool row = n.type != 50023; var ask = row ? Whole(n.top, false) : one;
                for (var c = w.GetFirstChildElementBuildCache(e, ask); c != null; c = w.GetNextSiblingElementBuildCache(c, ask))
                {
                    int kind = c.get_CachedControlType(); if (kind != 50034 && kind != 50014 && ++count > max || Environment.TickCount > until) { s.cut = true; break; } // tiêu đề cột và thanh cuộn không phải là dòng
                    if (row) Flat(c, n.i, n.host, n.top, all, seen); else Levels(c, n.i, n.host, n.top, all, seen, s, until, max);
                }
                return;
            }
            var kids = e.BuildUpdatedCache(level).GetCachedChildren(); if (kids == null) return;
            for (int k = 0, m = kids.get_Length(); k < m; k++) Levels(kids.GetElement(k), n.i, n.host, n.top, all, seen, s, until, max);
        }

        /** Hộp thoại mở ra hay đóng lại đúng lúc đang đọc thì danh sách cửa sổ lấy lúc đầu không còn đúng: đọc lại một lần. */
        public static Snap Look(IntPtr main, bool full = false, int most = 0)
        {
            bool open = Win.IsWindowEnabled(main); var s = Read(main, full, most);
            if (Win.IsWindow(main) && Win.IsWindowEnabled(main) != open) s = Read(main, full, most);
            else if (s.nodes.Exists(delegate(Node n) { return !s.tops.Exists(delegate(Top t) { return t.h == n.top; }); })) s.tops = Top.Group(main);
            return Keep(s.modal || !Win.Web(main) ? s : Ripen(main, s, full, most));
        }
        /** Lần cuối đọc trang web trong một cửa sổ, tính bằng giây; số âm khi lần ấy trang không có gì để đọc. */
        static readonly Dictionary<IntPtr, long> read = new Dictionary<IntPtr, long>();
        public static bool IsPlain(Node n) { return n.type == 50026 || n.type == 50025 || n.type == 50033 || n.type == 50020 || n.type == 50006; }
        /** Khối thường mà bấm được, và lời nhắc: hai thứ Chromium đưa ra sau cùng. */
        static int Extras(Snap s) { int k = 0; foreach (var n in s.nodes) if (n.fw == "Chrome" && n.keep && (n.canInvoke && IsPlain(n) || n.help != "" && n.help != n.name)) k++; return k; }
        static int Shown(Snap s) { int k = 0; foreach (var n in s.nodes) if (n.fw == "Chrome" && n.type != 50030) k++; return k; }
        /**
         * Chromium chỉ dựng cây giao diện khi có ai hỏi. Hỏi lần đầu thì chưa có gì, rồi có chữ và ô, một phần tư giây sau nữa mới có những khối bấm được và lời nhắc (đo 26/12/2026: 223 rồi 276 điều khiển).
         * Nửa phút không ai hỏi thì nó có thể bỏ cây ấy đi. Đọc vội là AI tưởng cửa sổ thiếu nút.
         */
        static Snap Ripen(IntPtr main, Snap s, bool full, int most)
        {
            long now = Stopwatch.GetTimestamp() / Stopwatch.Frequency, last; bool known; lock (read) known = read.TryGetValue(main, out last) && now - Math.Abs(last) < 25;
            if (known ? Shown(s) == 0 && last > 0 : Extras(s) == 0)
            {
                uint pid; Win.GetWindowThreadProcessId(main, out pid); Toil toil = null;
                for (var sw = Stopwatch.StartNew(); Win.IsWindow(main); )
                {
                    int shown = Shown(s), extras = Extras(s); Thread.Sleep(80); s = Read(main, full, most); bool same = Shown(s) == shown && Extras(s) == extras; if (same && extras > 0) break;
                    if (sw.ElapsedMilliseconds > (shown > 0 ? 3000 : 4000)) break; if (!same || shown == 0 || sw.ElapsedMilliseconds < 450) continue;
                    // Trang này có thể không có khối nào như vậy. Máy còn đang bận dựng thì chờ thêm.
                    if (toil == null) { toil = new Toil(pid); continue; } if (toil.Share() < 0.5) break;
                }
            }
            now = Stopwatch.GetTimestamp() / Stopwatch.Frequency; lock (read) { if (read.Count > 200) read.Clear(); read[main] = Shown(s) > 0 ? now : -now; } return s;
        }
        /** most: chỉ cần ngần ấy dòng đầu của mỗi danh sách, 0 là lấy hết. */
        static Snap Read(IntPtr main, bool full, int most)
        {
            var sw = Stopwatch.StartNew(); var s = new Snap(); s.main = main; s.nodes = new List<Node>(); s.tops = Top.Group(main); var seen = new HashSet<IntPtr>(); long rows = Win.Rows(main); bool part; lock (heavy) part = !full && (heavy.Contains(main) || rows > LISTMAX);
            bool first = full && most > 0 && rows > Math.Max(most, LISTMAX); int max = !full ? LISTMAX : most > 0 ? most : int.MaxValue;
            // Hộp thoại đang mở dở: cửa sổ chính đã khóa mà hộp chưa hiện. Chờ nó hiện, kẻo đọc ra một cửa sổ khóa mà không biết vì sao.
            for (int i = 0; i < 40 && !Win.IsWindowEnabled(main) && !s.tops.Exists(delegate(Top t) { return t.h != main && t.enabled; }); i++) { Thread.Sleep(15); s.tops = Top.Group(main); }
            // Cửa sổ chính trước: UI Automation đặt hộp thoại của nó làm con, nên thường một lượt là đủ.
            var order = new List<Top>(s.tops); order.Sort(delegate(Top a, Top b) { return (b.h == main ? 1 : 0) - (a.h == main ? 1 : 0); });
            // Cửa sổ chính đang bị hộp thoại khóa thì chỉ hộp thoại dùng được: đọc mình nó, vừa nhanh vừa không chờ ứng dụng đang kẹt trong lệnh đã mở nó.
            if (!Win.IsWindowEnabled(main)) { var free = order.FindAll(delegate(Top t) { return t.h != main && t.enabled; }); if (free.Count > 0) { order = free; s.modal = true; } }
            else if (Worker.Asking(main, s.tops) != IntPtr.Zero) { uint pid, thread = Win.GetWindowThreadProcessId(main, out pid); order = order.FindAll(delegate(Top t) { return t.h != main && t.enabled && (t.thread != thread || t.cls == "#32770"); }); s.modal = true; }
            foreach (var t in order)
            {
                if (seen.Contains(t.h)) continue;
                int at = s.nodes.Count;
                // Đọc hết một danh sách dài là một câu hỏi duy nhất, ứng dụng trả lời lâu theo số dòng (đo được 5 ms mỗi dòng ba cột): cho nó đủ thời gian.
                bool less = part && t.h == main, lots = full && rows > LISTMAX && t.h == main;
                try
                {
                    if (Slow(t.cls) || first && t.h == main) { Levels(t, s, seen, full, max); continue; }
                    if (lots) ui.set_TransactionTimeout((uint)Math.Min(45000, PATIENCE + 12 * rows));
                    try { Flat(ui.ElementFromHandleBuildCache(t.h, Whole(t.h, less)), -1, t.h, t.h, s.nodes, seen); if (less) s.cut = true; } finally { if (lots) ui.set_TransactionTimeout(PATIENCE); }
                }
                catch (Exception x)
                {
                    if (s.nodes.Count > at) s.nodes.RemoveRange(at, s.nodes.Count - at);
                    if (!IsTimeout(x)) { if (t.h == main) throw; continue; }
                    lock (slow) slow[t.cls] = Environment.TickCount; Levels(t, s, seen, full, max);
                }
            }
            // Ô soạn nằm dưới khung nhìn của trang cũng phải đọc: không có chữ thì AI tưởng ô trống mà ghi đè lên bản nháp.
            int away = 0;
            foreach (var n in s.nodes) if (n.rich && (!n.off || n.fw == "Chrome" && n.W > 0 && n.H > 0 && ++away <= 12))
                {
                    string inner; if (Blank(s.nodes, n.i, out inner)) { n.value = ""; if (n.name == "" && inner != "") n.label = inner; continue; }
                    n.value = n.asleep ? inner : AllText(n, 4000).Replace("\ufffc", "").TrimEnd('\r', '\n'); string said = Clean(n.value); if (n.name == said) n.name = "";
                    if (said == "") n.value = Pictures(s.nodes, n.i); else if (n.fw == "Chrome" && !n.asleep && Hint(s.nodes, n.i) == said) { n.hint = said; n.value = ""; }
                }
            Refine(s.nodes); s.ms = sw.ElapsedMilliseconds;
            if (!part && s.ms > 1000 && s.nodes.Count > 300) lock (heavy) { if (heavy.Count > 100) heavy.Clear(); heavy.Add(main); }
            return s;
        }
        /** Phần trăm của danh sách đang nằm trong khung nhìn; 100 là thấy hết. Dòng phải cuộn mới thấy thì ứng dụng có thể chưa tạo ra, nên cây giao diện không hề nói tới chúng. */
        public static double Part(Node n, out double at) { at = 0; try { var s = Pattern<IScroll>(n, 10004); if (s == null || s.get_CurrentVerticallyScrollable() == 0) return 100; at = s.get_CurrentVerticalScrollPercent(); return s.get_CurrentVerticalViewSize(); } catch (COMException) { return 100; } }
        /** Riêng những dòng đang hiện của một danh sách: cuộn qua từng trang thì khỏi đọc lại cả cửa sổ. Trang web thì lấy cả những dòng nó đã dựng sẵn ngoài khung nhìn: mỗi lần cuộn đi được xa hơn nhiều. */
        public static Snap Part(IntPtr main, Node box)
        {
            var sw = Stopwatch.StartNew(); var s = new Snap(); s.main = main; s.tops = new List<Top>(); s.nodes = new List<Node>();
            try { Flat(box.e.BuildUpdatedCache(Whole(box.top, box.fw != "Chrome")), -1, box.host, box.top, s.nodes, new HashSet<IntPtr>()); } catch (COMException x) { if (!Act.Vanished(x)) throw; throw new Exception("STALE: danh sách này vừa được dựng lại."); }
            Refine(s.nodes); s.nodes[0].keep = true; s.ms = sw.ElapsedMilliseconds; return s;
        }
        static Snap Keep(Snap s) { lock (snaps) { s.id = ++nextId; snaps.AddFirst(s); while (snaps.Count > 12) snaps.RemoveLast(); } return s; }
        /** Tìm mọi điều khiển có chữ này trong tên hay giá trị, kể cả dòng đang khuất, mà không phải đọc cả cây. */
        public static Snap Search(IntPtr main, string text)
        {
            var sw = Stopwatch.StartNew(); var s = new Snap(); s.main = main; s.nodes = new List<Node>(); s.tops = Top.Group(main); s.cut = true; IntPtr root = main;
            if (!Win.IsWindowEnabled(main)) foreach (var t in s.tops) if (t.h != main && t.enabled) { root = t.h; s.modal = true; break; }
            var hit = ui.ElementFromHandle(root).FindAllBuildCache(4, ui.CreateAndCondition(ui.get_ControlViewCondition(), ui.CreateOrCondition(ui.CreatePropertyConditionEx(NAME, text, 3), ui.CreatePropertyConditionEx(VALUE, text, 3))), one);
            for (int k = 0, m = Math.Min(hit.get_Length(), 200); k < m; k++) { var n = Make(hit.GetElement(k)); n.i = k; n.top = n.hwnd != IntPtr.Zero ? Win.GetAncestor(n.hwnd, 2) : root; n.host = n.hwnd != IntPtr.Zero ? n.hwnd : root; n.keep = true; s.nodes.Add(n); }
            // Danh sách dài của WPF, UWP chỉ tạo những dòng đang hiện: hỏi thẳng danh sách rồi bảo nó tạo dòng cần tìm.
            if (s.nodes.Count == 0)
            {
                var boxes = ui.ElementFromHandle(root).FindAllBuildCache(4, ui.CreatePropertyCondition(30108, true), one);
                for (int k = 0, m = Math.Min(boxes.get_Length(), 12); k < m; k++)
                {
                    var n = Realize(Make(boxes.GetElement(k)), text); if (n == null) continue;
                    n.i = s.nodes.Count; n.top = root; n.host = n.hwnd != IntPtr.Zero ? n.hwnd : root; n.keep = true; s.nodes.Add(n);
                }
            }
            s.ms = sw.ElapsedMilliseconds; return Keep(s);
        }
        /** Dòng tên đúng như vậy trong một danh sách, kể cả khi nó chưa được tạo ra. */
        public static Node Realize(Node list, string name)
        {
            if (list.fw == "Chrome") return null; // Chromium nhận là tìm được dòng theo tên, hỏi thì nó báo sai tham số
            var box = Pattern<IContainer>(list, 10019); if (box == null) return null;
            try
            {
                var e = box.FindItemByProperty(null, NAME, name); if (e == null) return null;
                try { var v = e.GetCurrentPattern(10020) as IVirtual; if (v != null) v.Realize(); } catch (COMException) { }
                var n = Make(e.BuildUpdatedCache(one)); n.top = list.top; n.host = list.host; return n;
            }
            catch (COMException) { return null; }
        }
        static readonly Regex embeds = new Regex("^(webview2loader|embeddedbrowserwebview|microsoft\\.web\\.webview2|libcef)", RegexOptions.IgnoreCase);
        /** Cửa sổ thường mà bên trong là trang web (WebView2, CEF): khung trống hiện ra trước, trang tới sau cả giây. Nhận ra nhờ thư viện nhúng trình duyệt mà tiến trình đã nạp. Đã có gì để đọc rồi thì không chờ: Excel, Word cũng nạp thư viện ấy. */
        public static void Inner(IntPtr h, uint pid, int ms)
        {
            var sw = Stopwatch.StartNew();
            if (!Win.Web(h))
            {
                bool web = false; try { using (var p = Process.GetProcessById((int)pid)) foreach (ProcessModule m in p.Modules) if (embeds.IsMatch(m.ModuleName)) { web = true; break; } } catch (Exception) { } if (!web) return;
                while (!Win.Web(h)) { if (sw.ElapsedMilliseconds > ms || !Win.IsWindow(h)) return; try { if (ui.ElementFromHandle(h).FindAllBuildCache(4, ui.get_ControlViewCondition(), one).get_Length() > 12) return; } catch (COMException) { } Thread.Sleep(60); }
            }
            Web(h, (int)Math.Max(1000, ms - sw.ElapsedMilliseconds));
        }
        /** Trang web bên trong cửa sổ có gì để đọc không. */
        public static bool Reads(IntPtr h) { try { var d = ui.ElementFromHandle(h).FindFirstBuildCache(4, ui.CreatePropertyCondition(TYPE, 50030), one); return d != null && d.FindFirstBuildCache(4, ui.get_ControlViewCondition(), one) != null; } catch (COMException) { return false; } }
        /** Chờ trang web bên trong một ứng dụng Chromium dựng xong. */
        public static bool Web(IntPtr h, int ms)
        {
            int was = -1; for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < ms; Thread.Sleep(80))
            {
                int n = 0; try { var d = ui.ElementFromHandle(h).FindFirstBuildCache(4, ui.CreatePropertyCondition(TYPE, 50030), one); if (d != null) n = d.FindAllBuildCache(4, ui.get_ControlViewCondition(), one).get_Length(); } catch (COMException) { }
                if (n > 0 && n == was) return true; was = n;
            }
            return false;
        }
        public static bool IsTimeout(Exception x) { var c = x as COMException; return x is TimeoutException || c != null && (uint)c.ErrorCode == 0x80131505; }

        /** Chỗ khuất của khung cuộn này có tọa độ chồng lên chỗ khác của cửa sổ: so chỗ đứng thì phải cùng một khung cuộn. */
        static bool Along(Node a, Node b) { return a.pane == b.pane || !a.far && !b.far; }
        static bool Inside(Node a, Node b) { return a.r.left >= b.r.left - 2 && a.r.top >= b.r.top - 2 && a.r.right <= b.r.right + 2 && a.r.bottom <= b.r.bottom + 2; }
        /** Chữ nằm bên trái, hoặc ngay trên một ô, không có ô khác chen giữa. side: 1 chỉ nhận chữ bên trái, 2 chỉ nhận chữ ở trên, 0 cả hai. */
        static Node Beside(Node f, List<Node> texts, List<Node> fields, int side = 0)
        {
            Node best = null; double least = 1e9;
            foreach (var t in texts)
            {
                if (t.top != f.top || !Along(t, f)) continue;
                if (f.fw == "Chrome" && (f.type == 50004 || f.rich) && string.IsNullOrEmpty(f.value) && Inside(t, f)) return t; // lời nhắc vẽ đè lên ô đang trống
                double score; int mid = (t.r.top + t.r.bottom) / 2;
                if (side != 2 && t.r.right <= f.r.left + 6 && mid >= f.r.top - 4 && (mid <= f.r.bottom + 4) && f.r.left - t.r.right <= 420)
                {
                    score = f.r.left - t.r.right + (f.H > 60 ? Math.Abs(t.r.top - f.r.top) / 2.0 : 0); bool blocked = false;
                    foreach (var o in fields) if (o != f && Along(o, f) && o.r.left >= t.r.right - 4 && o.r.right <= f.r.left + 4 && o.r.top < f.r.bottom && o.r.bottom > f.r.top) { blocked = true; break; }
                    if (blocked) continue;
                }
                else if (side != 1 && t.r.bottom <= f.r.top + 4 && f.r.top - t.r.bottom <= 26 && t.r.left < f.r.right && t.r.right > f.r.left && t.r.left >= f.r.left - 24) score = 30 + (f.r.top - t.r.bottom) + Math.Abs(t.r.left - f.r.left) / 4.0;
                else continue;
                if (score < least) { least = score; best = t; }
            }
            return best;
        }
        /** Ô số, ô ngày, ô chọn gõ được là một khung có ô chữ bên trong: chỉ một trong hai là chỗ để điền. */
        static void Nest(Node n, List<Node> all)
        {
            Node up = null; for (var p = n.parent < 0 ? null : all[n.parent]; p != null; p = p.parent < 0 ? null : all[p.parent]) { if (p.Field) { up = p; break; } if (p.type == 50032 || p.type == 50030 || p.type == 50033 && p.name != "") return; }
            if (up == null || n.type != 50004 || up.type == 50004 || up.type == 50030 || !Inside(n, up)) return;
            bool list = up.type == 50003 && (up.hwnd == IntPtr.Zero || up.cls.IndexOf("combobox", StringComparison.OrdinalIgnoreCase) >= 0);
            if (up.canValue && !up.ro && (list || up.hwnd == IntPtr.Zero)) n.part = true; else { up.part = true; if (n.name == "" && up.name != "") n.name = up.name; }
        }
        static readonly Regex letter = new Regex("\\p{L}");
        static readonly Regex captions = new Regex("^(close|minimi[sz]e|maximi[sz]e|restore|đóng|thu nhỏ|phóng to|khôi phục)( |$)", RegexOptions.IgnoreCase);
        /** Nút thu nhỏ, phóng to, đóng trên thanh tiêu đề do ứng dụng tự vẽ: đóng cửa sổ phải đi qua lệnh close. */
        static bool Caption(Node n) { RECT w; return n.type == 50000 && captions.IsMatch(n.name) && Win.GetWindowRect(n.top, out w) && n.r.top <= w.top + 14 && n.r.right >= w.right - 260 && n.H < 90; }
        /** Chữ nằm trong một nút, một ô soạn, một dòng, một danh sách thì thuộc về nó, không phải nhãn của ô bên cạnh. Chỉ đọc những gì đang hiện thì dòng vừa khuất bị bỏ mà chữ của nó còn lại, treo thẳng vào danh sách. */
        static bool Within(Node n, List<Node> all) { for (var p = n.parent < 0 ? null : all[n.parent]; p != null; p = p.parent < 0 ? null : all[p.parent]) { if (p.rich || p.type == 50030 && p.Field) return true; if (p.type == 50032 || p.type == 50030) return false; if (p.Item || p.Box && p.type != 50036 || p.type == 50000 || p.canSelect || p.canInvoke && p.type != 50033) return true; } return false; }
        /** Ứng dụng web hay nhận chuột trên cả một khung lớn (khung cửa sổ, khung tin nhắn, khung có chỗ gõ): đó là khung chứa nhiều thứ, không phải một nút. */
        static void Frames(List<Node> all)
        {
            var inside = new int[all.Count]; var holds = new bool[all.Count];
            for (int i = all.Count - 1; i >= 0; i--)
            {
                var n = all[i];
                if (n.canInvoke && n.fw == "Chrome" && (n.type == 50026 || n.type == 50025 || n.type == 50033))
                {
                    RECT w; bool big = false; if (inside[i] > 2 && Win.GetWindowRect(n.top, out w)) big = 5L * Math.Max(0, Math.Min(n.r.right, w.right) - Math.Max(n.r.left, w.left)) * Math.Max(0, Math.Min(n.r.bottom, w.bottom) - Math.Max(n.r.top, w.top)) > (long)(w.right - w.left) * (w.bottom - w.top);
                    if (big || holds[i]) n.canInvoke = false;
                }
                if (n.parent < 0) continue; if (n.Press || n.Field) inside[n.parent]++; inside[n.parent] += inside[i];
                if (holds[i] || n.Box || n.rich || n.type == 50004 || n.type == 50003 || n.type == 50030) holds[n.parent] = true;
            }
        }
        /**
         * Trang web tự làm ô chọn, công tắc bằng một khối thường: Windows chỉ biết là khối bấm được, không tên. Nhãn của nó là chữ đứng cạnh, như mắt người đọc.
         * Các khối cùng cỡ xếp thành hàng ngang là nút, xếp thành cột mà không có chữ riêng bên trái là dòng của danh sách: không nhận chữ nào làm nhãn.
         */
        static Node Drawn(Node n, List<Node> all, List<Node> texts, List<Node> fields)
        {
            if (n.fw != "Chrome" || !n.canInvoke || !IsPlain(n) || n.type == 50020 || n.name != "" || n.help != "" || !n.OnPage || n.H < 14 || n.H > 90 || n.W < 16) return null;
            int words = 0; for (int k = n.i + 1; k < all.Count && all[k].parent >= n.i; k++) { if (all[k].Press || all[k].Field) return null; if (all[k].type == 50020 && all[k].name != "" && ++words > 1) return null; }
            bool stacked = false; foreach (var x in all) if (x != n && x.parent == n.parent && x.type == n.type && x.canInvoke && x.OnPage) { if (x.r.top == n.r.top && x.r.bottom == n.r.bottom) return null; if (x.r.left == n.r.left && x.r.right == n.r.right) stacked = true; }
            return Beside(n, texts, fields, stacked ? 1 : 0);
        }
        /**
         * Tên của khối thường trên trang web. Khối đang giữ tiêu điểm thì Chromium ghép hết chữ bên trong làm tên, thôi giữ thì tên lại mất: luôn coi là không tên.
         * Nút "Bỏ" trong một ô của bảng: chữ ấy đã là tên của ô nên sẽ bị bỏ, và nút chỉ còn là một khối không ai biết là gì. Lấy chữ ấy làm tên nút.
         */
        static void Name(Node n, List<Node> all, Stopwatch asked)
        {
            if (n.fw != "Chrome" || !IsPlain(n) || n.type == 50020 || n.rich || n.name == "" && !n.canInvoke || n.name != "" && !n.focus) return;
            var said = new StringBuilder(); Node only = null; int words = 0; bool more = false;
            for (int k = n.i + 1; k < all.Count && all[k].parent >= n.i; k++) { if (all[k].Press || all[k].Field) more = true; if (all[k].name != "" && (k + 1 == all.Count || all[k + 1].parent != k)) { said.Append(' ').Append(all[k].name); only = all[k]; words++; } }
            if (n.name != "" && Clean(said.ToString()) == n.name) n.name = ""; if (n.name != "" || n.help != "" || words > 1 || !n.canInvoke) return;
            if (words == 0) { if (!more && n.W > 0 && n.H > 0 && asked.ElapsedMilliseconds < 120) { asked.Start(); n.name = Hidden(n); asked.Stop(); } return; }
            for (var p = n.parent < 0 ? null : all[n.parent]; p != null && p.type != 50030; p = p.parent < 0 ? null : all[p.parent]) if (p.Item) { if (p.name == only.name) n.name = only.name; return; }
        }
        /** Chữ nằm trong một ô, một dòng của trang web thì Chromium không coi là điều khiển, vì tên của ô đã có nó. Hai nút "Sửa", "Xóa" chung một ô vì vậy đều không có chữ nào bên trong: hỏi thẳng từng nút. */
        static string Hidden(Node n)
        {
            try { var hit = n.e.FindAllBuildCache(4, ui.CreatePropertyCondition(TYPE, 50020), bare); var b = new StringBuilder(); for (int k = 0, m = Math.Min(hit.get_Length(), 8); k < m; k++) b.Append(' ').Append(hit.GetElement(k).get_CachedName()); return Clean(b.ToString()); }
            catch (COMException) { return ""; }
        }
        /**
         * Trang web dài hơn cửa sổ: phần nằm trên hay dưới khung nhìn vẫn là của trang (far), mọi lệnh tự cuộn tới đó. Thứ trang đang giấu thì không: ngăn trượt ra ngoài mép trái hay
         * mép phải, mục gập lại chỉ còn cao một hai điểm ảnh. pane: khung cuộn nhỏ nhất chứa nó.
         */
        static void Spread(List<Node> all)
        {
            foreach (var n in all)
            {
                if (n.fw != "Chrome" || n.parent < 0) continue; var up = all[n.parent]; n.pane = up.fw == "Chrome" && (up.canScroll || up.type == 50030) ? up.i : up.pane; if (!n.off || n.W <= 0 || n.H <= 0) continue;
                for (var p = up; p != null && p.fw == "Chrome"; p = p.parent < 0 ? null : all[p.parent])
                {
                    if (p.W <= 0 && p.H <= 0) continue; if (p.H < 4) break; bool side = n.r.left >= p.r.right || n.r.right <= p.r.left; if (side && !p.canSide) break;
                    if (side || p.canScroll && (n.r.top >= p.r.bottom - 2 || n.r.bottom <= p.r.top + 2)) { n.far = p.OnPage; break; }
                }
            }
        }
        /** Bỏ phần không giúp gì (thanh cuộn, khung không tên, chữ lặp lại tên của nút chứa nó) và đặt nhãn cho ô không có tên. */
        static void Refine(List<Node> all)
        {
            var asked = new Stopwatch(); Spread(all); Frames(all); foreach (var n in all) if (n.Seen) Name(n, all, asked); foreach (var n in all) if (!n.Seen) Name(n, all, asked); var texts = new List<Node>(); var fields = new List<Node>(); var said = new HashSet<string>(); var twin = new Dictionary<string, Node>();
            foreach (var n in all)
            {
                if (n.Date && !n.canValue) { n.value = n.name; n.name = ""; } if (n.Field) Nest(n, all);
                // Ô ngày trên trang web là một ô chữ chứa mấy ô số. Ô chọn của WPF không nói mình đang chọn gì, chỉ hiện chữ của mục ấy bên trong.
                var up = n.parent < 0 ? null : all[n.parent]; if (n.type == 50016 && up != null && up.type == 50004 && up.fw == "Chrome") { up.web = true; if (up.cells == null) up.cells = new List<Node>(); up.cells.Add(n); }
                // Danh sách của ô chọn đang đóng vẫn nằm trong cây: các mục của nó là lựa chọn của ô ấy, không phải thứ đang hiện trên cửa sổ.
                if (n.type == 50007 && up != null) for (Node box = up, last = null; box != null && last == null; box = box.parent < 0 ? null : all[box.parent]) { if (box.type != 50003 && box.type != 50008) break; if (box.type == 50003) { last = box; if (box.expand == 1) break; n.gone = true; if (box.opts == null) box.opts = new List<string>(); if (n.name != "" && box.opts.Count < 60) box.opts.Add(n.name); if (n.selected && string.IsNullOrEmpty(box.value)) box.value = n.name; } }
                if (n.type == 50020 && n.name != "" && n.OnPage) for (int k = 0; k < 5 && up != null; k++, up = up.parent < 0 ? null : all[up.parent]) if (up.type == 50003) { if (!up.canValue && up.value == null) up.value = n.name; break; } else if (up.Item || up.Field) break;
            }
            foreach (var n in all) { if (n.type == 50020 && n.name != "" && n.OnPage) { said.Add(n.name); if (letter.IsMatch(n.name) && !Within(n, all)) texts.Add(n); } else if (n.Field && n.OnPage) fields.Add(n); }
            // Nhãn của ô trước, của bảng sau: chữ đã là nhãn của một ô thì không còn là tên của bảng nằm dưới nó.
            var plain = texts.FindAll(delegate(Node t) { return t.fw != "Chrome" || t.canText; }); // bỏ các dòng đề mục của trang web
            var taken = new HashSet<Node>(); foreach (var f in fields) { var t = Beside(f, texts, fields); if (t != null) taken.Add(t); } var spare = texts.FindAll(delegate(Node t) { return !taken.Contains(t); });
            foreach (var n in all)
            {
                Node up = n.parent < 0 ? null : all[n.parent]; bool gone = false;
                for (var p = up; p != null; p = p.parent < 0 ? null : all[p.parent]) if (p.gone || p.type == 50014 || p.type == 50037 || p.Shell && !p.part && !n.Item) { gone = true; break; }
                if (gone || n.gone || n.part || n.type == 50014 || n.type == 50037 || n.type == 50038 || n.type == 50027 || Caption(n)) continue;
                if (n.type == 50000 && up != null && (n.name == "" && up.type == 50024 || up.type == 50016)) continue; // dấu cộng để mở một mục của cây, nút tăng giảm của ô số
                if (n.type == 50020 || n.type == 50006)
                {
                    // Dòng của bảng, của danh sách thì chỉ bỏ chữ trùng cả tên: "15" trong dòng "Vật tư số 15" là số liệu của một cột.
                    if (n.name == "") continue; bool dup = false; string mine = n.fw == "WPF" ? n.name.Replace("_", "") : n.name, last = null;
                    for (var p = up; p != null && !dup; p = p.parent < 0 ? null : all[p.parent]) { if (p.type == 50032 || p.type == 50030 || p.type == 50029 && Cells(all, p)) break; last = n.fw == "WPF" ? p.name.Replace("_", "") : p.name; if (p.Item || p.canSelect ? last == mine : last.Length >= mine.Length && (p.Press || p.Field || p.type == 50020) && last.Contains(mine)) dup = true; }
                    n.keep = !dup; continue;
                }
                n.keep = n.Field || n.Press || n.name != "" && n.type != 50033 && n.type != 50025 || n.type == 50036 || n.type == 50028 || n.type == 50008 || n.type == 50023 || n.type == 50032 || n.modal || n.canScroll && n.fw == "Chrome" || (n.canText && n.type == 50030);
                if (n.keep && n.type == 50011 && n.Seen) { string key = n.name + "|" + n.r.left + "|" + n.r.top + "|" + n.W; Node was; if (twin.TryGetValue(key, out was) && was.top != n.top) was.keep = false; twin[key] = n; }
                bool box = n.Box; if (!n.Field && !box) { var by = Drawn(n, all, spare, fields); if (by != null) n.label = by.name; continue; } if (!n.OnPage || n.label != null) continue;
                // WinForms và Win32 lấy tên ô theo thứ tự tạo điều khiển, có khi ra nhãn của ô khác: tin chữ đứng cạnh hơn.
                bool native = n.Native, self = n.type == 50002 || n.type == 50013; if (box && native) n.name = ""; // danh sách, bảng thì tên lấy theo thứ tự ấy gần như luôn sai
                // Ô trên trang web chỉ có lời nhắc vẽ mờ bên trong ("0", "09xx…") thì tên là chữ đứng cạnh; lời nhắc vẫn dùng để gọi ô được.
                bool hint = n.fw == "Chrome" && n.type == 50004 && n.name != "" && n.name == n.help; if (self || n.name != "" && !hint && !(native && said.Contains(n.name))) continue;
                // Bên trái bảng của trang web thường là một cột menu, không phải tên bảng.
                var near = Beside(n, box ? spare : hint ? plain : texts, fields, box && n.fw == "Chrome" ? 2 : 0); if (near != null && near.name != n.name) n.label = near.name; else if (n.name == "" && n.help != "") n.label = n.help;
            }
        }

        /** Dòng của bảng có nhiều ô: ô nào cũng là số liệu, kể cả ô có chữ trùng với tên của dòng (WPF lấy cột đầu làm tên). */
        static bool Cells(List<Node> all, Node row)
        {
            int found = 0; for (int k = row.i + 1; k < all.Count && all[k].parent >= row.i && found < 2; k++) if (all[k].type == 50020 && all[k].name != "") found++; return found > 1;
        }
        public static Node Find(int snap, int index, out Snap from)
        {
            lock (snaps) foreach (var s in snaps) if (s.id == snap) { from = s; if (index >= 0 && index < s.nodes.Count) return s.nodes[index]; break; }
            from = null; throw new Exception("STALE: cửa sổ đã được đọc lại nhiều lần từ khi lấy điều khiển này; đọc lại rồi làm tiếp.");
        }
        /** Đọc lại đúng một điều khiển. */
        public static Node Fresh(Node n)
        {
            // Điều khiển đã mất: có khi BuildUpdatedCache báo ngay, có khi vẫn trả về một phần tử mà đọc thuộc tính nào cũng lỗi.
            Node x = null; try { x = Make(n.e.BuildUpdatedCache(one)); } catch (COMException) { if (n.rich) try { x = Heir(n); } catch (COMException) { } }
            if (x == null) throw new Exception("STALE: điều khiển này không còn trên cửa sổ.");
            x.host = n.host; x.top = n.top; x.i = n.i; x.parent = n.parent; x.label = n.label; x.far = n.far && x.off; x.moved = n.moved; if (n.name == "" && x.Box && x.Native) x.name = ""; return x;
        }
        /** Trang web dựng lại khung soạn thành một khung khác: Zalo làm vậy mỗi lần xuống dòng. Khung thay nó có cùng mã (hay cùng kiểu) và nằm chồng lên chỗ cũ. */
        static Node Heir(Node n)
        {
            if (n.aid == "" && n.cls == "") return null; var hit = ui.ElementFromHandle(n.top).FindAllBuildCache(4, n.aid != "" ? ui.CreatePropertyCondition(AID, n.aid) : ui.CreatePropertyCondition(CLS, n.cls), one); Node best = null;
            for (int i = 0; i < hit.get_Length(); i++)
            {
                var x = Make(hit.GetElement(i)); if (!x.rich || Math.Abs(x.r.left - n.r.left) > 60 || x.r.top > n.r.bottom + 60 || x.r.bottom < n.r.top - 60) continue; if (best == null || x.focus && !best.focus) best = x;
            }
            if (best != null) { n.e = best.e; n.r = best.r; } return best;
        }
        public static T Pattern<T>(Node n, int id) where T : class { try { return n.e.GetCurrentPattern(id) as T; } catch (COMException) { return null; } catch (InvalidCastException) { return null; } }
        public static string AllText(Node n, int max)
        {
            var t = Pattern<IText>(n, 10014);
            if (t != null) try
            {
                string s = t.get_DocumentRange().GetText(max);
                // Ô soạn tin của ứng dụng web khi trống thì Chromium trả về chính nhãn của ô ("Nhập tin nhắn"): đó là ô trống, không phải chữ đang gõ dở.
                return n.rich && n.name != "" && Clean(s.Replace("\ufffc", "")) == n.name ? "" : s;
            }
            catch (COMException) { }
            var v = Pattern<IValue>(n, 10002); if (v != null) try { return v.get_CurrentValue(); } catch (COMException) { }
            return n.value ?? n.name;
        }
        public static IElems Children(Node n) { return n.e.BuildUpdatedCache(level).GetCachedChildren(); }
        public static List<Node> Below(Node n) { var all = new List<Node>(); Flat(n.e.BuildUpdatedCache(Whole(n.top, false)), -1, n.host, n.top, all, new HashSet<IntPtr>()); return all; }
        /** Ô này đang có con trỏ gõ không, hỏi thẳng ứng dụng. */
        public static bool Has(Node n) { try { return true.Equals(n.e.GetCurrentPropertyValue(FOCUS)); } catch (COMException) { return false; } }
        public static Node Focused() { try { return Make(ui.GetFocusedElementBuildCache(one)); } catch (COMException) { return null; } }
    }

    static class Act
    {
        public static string Fold(string s)
        {
            var b = new StringBuilder(); foreach (char c in Ui.Clean(s).ToLowerInvariant().Normalize(NormalizationForm.FormD)) if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) b.Append(c == 'đ' ? 'd' : c);
            return b.ToString();
        }
        /** Chọn đúng một mục theo chữ: đúng nguyên chữ trước, rồi mới tới chữ không dấu. */
        static int Pick(List<string> items, string want, string what)
        {
            string a = Ui.Clean(want).ToLowerInvariant().Normalize(), f = Fold(want); var exact = new List<int>(); var loose = new List<int>();
            for (int i = 0; i < items.Count; i++) { string x = Ui.Clean(items[i]); if (x.ToLowerInvariant().Normalize() == a) exact.Add(i); else if (f == a && Fold(x) == f) loose.Add(i); }
            var hit = exact.Count > 0 ? exact : loose; if (hit.Count == 1) return hit[0];
            var show = new List<string>(); foreach (var x in items) if (show.Count < 40) show.Add(Ui.Clean(x));
            throw new Exception(hit.Count > 1 ? "OPTION: " + what + " có " + hit.Count + " mục cùng tên \"" + want + "\"." : "OPTION: " + what + " không có mục \"" + want + "\". Có: " + string.Join(" | ", show.ToArray()) + (items.Count > 40 ? " | …+" + (items.Count - 40) : "") + ".");
        }

        /** Cửa sổ mới hiện ra kể từ lúc before, hoặc cửa sổ chính vừa bị hộp thoại khóa lại. */
        static bool Opened(IntPtr main, HashSet<IntPtr> before, bool wasEnabled)
        {
            if (wasEnabled && Win.IsWindow(main) && !Win.IsWindowEnabled(main)) return true;
            foreach (var t in Top.Group(main)) if (!before.Contains(t.h) && t.cls != "#32768") return true;
            return false;
        }
        /** Lệnh bấm của WinForms chỉ trả về khi hộp thoại nó mở đã đóng: chạy ở luồng riêng, thấy hộp thoại là đủ. */
        static void Run(IntPtr main, ThreadStart work)
        {
            Ui.Pose(main); Exception err = null; var done = new ManualResetEvent(false); var before = new HashSet<IntPtr>(); foreach (var t in Top.Group(main)) before.Add(t.h); bool enabled = Win.IsWindowEnabled(main);
            var th = new Thread(delegate() { Worker.Dpi(); try { work(); } catch (Exception x) { err = x; } done.Set(); }); th.IsBackground = true; th.Start();
            for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < 5000; ) { if (done.WaitOne(sw.ElapsedMilliseconds < 200 ? 10 : 40)) { if (err != null) Took(err, main, before, enabled); return; } if (sw.ElapsedMilliseconds > 60 && Opened(main, before, enabled)) return; }
            throw new Exception("SLOW: đã gửi lệnh nhưng ứng dụng 5 giây chưa trả lời, có thể vẫn đang chạy. Đọc lại cửa sổ trước khi bấm nữa.");
        }

        /** Nút biến mất đúng lúc bấm, hay ứng dụng mải làm nên chưa trả lời. Có cửa sổ, hộp thoại vừa đóng hay mở theo thì cú bấm đã có tác dụng ("Don't Save" của Word đóng luôn cả cửa sổ, "Enable Editing" của Excel thay cửa sổ khác); không thì chưa rõ, và không được tự bấm lại. */
        static void Took(Exception err, IntPtr main, HashSet<IntPtr> before, bool wasEnabled)
        {
            bool slow = Ui.IsTimeout(err); if (!Vanished(err) && !slow) throw err;
            for (int i = 0; i < (slow ? 160 : 20); i++, Thread.Sleep(25)) { if (!Win.IsWindow(main) || !Win.IsWindowVisible(main) || slow && Opened(main, before, wasEnabled)) return; foreach (IntPtr h in before) if (!Win.IsWindow(h) || !Win.IsWindowVisible(h)) return; }
            throw new Exception(slow ? "SLOW: đã gửi lệnh nhưng ứng dụng chưa trả lời, có thể vẫn đang chạy. Đọc lại cửa sổ trước khi bấm nữa." : "LOST: nút này biến mất đúng lúc bấm, chưa chắc cú bấm đã có tác dụng. Đọc lại cửa sổ trước khi bấm nữa.");
        }
        public static bool Vanished(Exception x) { var c = x as COMException; uint code = c == null ? 0 : (uint)c.ErrorCode; return code == 0x80040201 || code == 0x800706BA || code == 0x800706BE || code == 0x80010108 || code == 0x80004005; }

        static IntPtr Down(IntPtr h, int x, int y, uint skip)
        {
            for (int i = 0; i < 40; i++) { var p = new POINT(); p.x = x; p.y = y; Win.ScreenToClient(h, ref p); var c = Win.ChildWindowFromPointEx(h, p, skip); if (c == IntPtr.Zero || c == h) break; h = c; }
            return h;
        }
        static bool IsPage(IntPtr h) { return Win.Class(h).StartsWith("Chrome_"); }
        static IntPtr Deepest(IntPtr top, int x, int y)
        {
            IntPtr h = Down(top, x, y, 7); if (IsPage(h) || !Win.Web(h)) return h;
            // Khung chứa trang web trong một cửa sổ thường (WebView2) khai là để chuột đi xuyên qua, nên vừa bị bỏ qua. Bấm vào cửa sổ ngoài thì trang không nhận được gì mà cũng không ai báo lỗi.
            IntPtr page = Down(h, x, y, 3); if (Win.Class(page) == "Chrome_RenderWidgetHostHWND") page = Win.GetParent(page); return IsPage(page) ? page : h;
        }
        static readonly Dictionary<IntPtr, long> pressed = new Dictionary<IntPtr, long>(); static POINT tapped;
        /** WPF còn hỏi nút chuột có đang được giữ không: đặt trạng thái phím của luồng ấy đúng trong lúc nó xử lý cú nhấn. Gửi thẳng để chuột thật của người dùng không chen vào giữa. */
        static void Press(IntPtr top, IntPtr h, int at, uint down, uint up, uint dbl, int key, bool twice)
        {
            // Hai cú bấm gần nhau thì WPF coi là bấm đúp, dù ở hai chỗ khác nhau.
            long last, wait = 0; lock (pressed) if (pressed.TryGetValue(top, out last)) wait = 560 - (Stopwatch.GetTimestamp() - last) * 1000 / Stopwatch.Frequency; if (wait > 0) Thread.Sleep((int)wait);
            uint pid, them = Win.GetWindowThreadProcessId(h, out pid), me = Win.GetCurrentThreadId(); IntPtr r; var old = new byte[256]; bool on = Win.AttachThreadInput(me, them, true); if (on) Win.GetKeyboardState(old); var held = (byte[])old.Clone(); held[key] = 0x80; old[key] = 0;
            try
            {
                Win.GetKeyState(key); Win.Post(h, 0, 0, 0); Win.Flush(h, 2); Win.Send(h, 0x200, 0, at);
                for (int i = 0; i < (twice ? 2 : 1); i++) { if (on) Win.SetKeyboardState(held); Win.SendMessageTimeoutW(h, i > 0 ? dbl : down, (IntPtr)key, (IntPtr)at, 2, 1500, out r); if (on) Win.SetKeyboardState(old); Win.SendMessageTimeoutW(h, up, IntPtr.Zero, (IntPtr)at, 2, 400, out r); }
            }
            finally { if (on) { Win.SetKeyboardState(old); Win.AttachThreadInput(me, them, false); } lock (pressed) { if (pressed.Count > 100) pressed.Clear(); pressed[top] = Stopwatch.GetTimestamp(); } }
        }
        static bool IsWpf(IntPtr h) { return Win.Class(h).StartsWith("HwndWrapper["); }
        static bool IsForms(IntPtr h) { return Win.Class(h).StartsWith("WindowsForms10."); }
        /** Danh sách và cây của WinForms hỏi con trỏ thật để biết bấm đúp vào dòng nào. */
        static bool AsksCursor(IntPtr h) { string c = Win.Class(h); return IsForms(h) && (c.Contains("SysListView32") || c.Contains("SysTreeView32")); }
        /** Gửi cú bấm thẳng tới cửa sổ con ở điểm đó: không động tới con trỏ chuột thật. */
        public static void Mouse(IntPtr top, int x, int y, bool right, bool twice)
        {
            Stage.Wake(top);
            IntPtr h = Deepest(top, x, y); var p = new POINT(); p.x = x; p.y = y; Win.ScreenToClient(h, ref p); int at = p.y << 16 | p.x & 0xffff;
            uint down = right ? 0x204u : 0x201u, up = right ? 0x205u : 0x202u, dbl = right ? 0x206u : 0x203u; int key = right ? 2 : 1;
            if (IsWpf(top) && !IsPage(h))
            {
                for (int i = 0; i < 4; i++) using (var l = Lift.Under(top, x, y))
                    {
                        if (l.Stirred) continue; Press(top, h, at, down, up, dbl, key, twice);
                        if (l.Stirred) throw new Exception("UNSURE: người dùng di chuột đúng lúc bấm, không chắc trúng chỗ. Đọc lại cửa sổ trước khi bấm nữa."); return;
                    }
                throw new Exception("BUSY: ứng dụng này chỉ nhận cú bấm khi con trỏ thật đứng yên, mà người dùng đang dùng chuột. Chưa bấm gì, thử lại sau.");
            }
            // Trang web tự đếm: hai cú bấm vào cùng một chỗ trong nửa giây là bấm đúp, mà ở đây là hai lệnh riêng.
            if (IsPage(h)) { long was, wait = 0; lock (pressed) if (pressed.TryGetValue(h, out was) && Math.Abs(tapped.x - x) < 6 && Math.Abs(tapped.y - y) < 6) wait = 560 - (Stopwatch.GetTimestamp() - was) * 1000 / Stopwatch.Frequency; if (wait > 0) Thread.Sleep((int)wait); }
            using (!IsForms(top) || IsPage(h) ? null : twice && AsksCursor(h) ? Lift.Under(top, x, y) : Lift.Aside(top, x, y))
            {
                Win.Post(h, 0x200, 0, at); Win.Post(h, down, key, at); Win.Post(h, up, 0, at);
                if (twice) { Win.Post(h, dbl, key, at); Win.Post(h, up, 0, at); }
                Win.Flush(h, twice ? 5 : 3);
            }
            if (IsPage(h)) lock (pressed) { if (pressed.Count > 100) pressed.Clear(); pressed[h] = Stopwatch.GetTimestamp(); tapped.x = x; tapped.y = y; }
        }
        static RECT Cut(RECT a, RECT b) { a.left = Math.Max(a.left, b.left); a.top = Math.Max(a.top, b.top); a.right = Math.Min(a.right, b.right); a.bottom = Math.Min(a.bottom, b.bottom); return a; }
        /** Điều khiển ấy lúc này. Trang vừa cuộn (moved) thì mọi chỗ đã đọc trước đó đều xê đi. */
        static Node Now(Node a, bool moved) { if (moved) try { return Ui.Fresh(a); } catch (Exception) { } return a; }
        /** Phần nhìn thấy được trên trang web. Dòng cuối của danh sách hay chỉ ló ra một nửa mà giữa dòng đã nằm dưới mép khung, dòng đầu thì khuất sau hàng tiêu đề bám ở đỉnh: bấm vào đó là trúng thứ khác. */
        public static RECT Shown(Node n, Snap from)
        {
            var r = n.r; if (from == null || n.fw != "Chrome") return r;
            for (int p = from.nodes[n.i].parent; p >= 0; p = from.nodes[p].parent)
            {
                var a = from.nodes[p]; if (a.fw == "Chrome" && (a.canScroll || a.type == 50030)) r = Cut(r, Now(a, n.moved).r); if (!a.Box || n.head) continue;
                for (int k = p + 1; k < from.nodes.Count && from.nodes[k].parent >= p; k++) { if (!from.nodes[k].head) continue; var h = Now(from.nodes[k], n.moved); if (h.Seen && h.r.top <= r.top && h.r.bottom > r.top && h.r.left < r.right && h.r.right > r.left) r.top = h.r.bottom; }
            }
            return r;
        }
        /** Khung cuộn của trang web đi được tất cả bao nhiêu điểm ảnh. Chromium tính phần trăm theo phần khung đang nhìn thấy. */
        public static double Range(Node n, IScroll roll, Snap from) { var see = Shown(n, from); double page = roll.get_CurrentVerticalViewSize(); return page > 0 && see.bottom > see.top ? (see.bottom - see.top) * (100 / page - 1) : 0; }
        /** Cuộn khung của trang web tới đúng phần trăm ấy. */
        public static void Roll(Node n, IScroll roll, double spot, Snap from) { double tall = Range(n, roll, from); Go(roll, Math.Max(0, Math.Min(100, spot)), tall > 0 ? 150 / tall : 0.1, false); }
        /**
         * Đặt thẳng chỗ cuộn rồi chờ trang báo đã tới nơi, lệch chưa quá near: trang làm việc này ở tiến trình khác, hỏi ngay thì vẫn ra chỗ cũ, và trang không phải vẽ gì thêm thì hai lần báo
         * cách nhau tới nửa giây. Có trang tự hút về mép của mục gần nhất: đã nhích rồi đứng yên cũng là tới.
         */
        static void Go(IScroll roll, double to, double near, bool side)
        {
            Func<double> where = delegate { return side ? roll.get_CurrentHorizontalScrollPercent() : roll.get_CurrentVerticalScrollPercent(); };
            double old = where(), now = old; roll.SetScrollPercent(side ? to : -1, side ? -1 : to); long since = 0;
            for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < 1000; Thread.Sleep(4))
            {
                double at = where(); if (Math.Abs(at - to) <= near) return;
                if (at != now) { now = at; since = sw.ElapsedMilliseconds; } else if (now != old && sw.ElapsedMilliseconds - since > 120) return;
            }
        }
        static readonly Dictionary<IntPtr, long> acted = new Dictionary<IntPtr, long>();
        /** Vừa làm một việc có thể khiến trang web trong cửa sổ này đổi. */
        public static void Did(IntPtr main) { lock (acted) { if (acted.Count > 200) acted.Clear(); acted[main] = Stopwatch.GetTimestamp(); } }
        /** Còn bao nhiêu mili giây nữa mới đủ 600 kể từ lệnh trước trong cửa sổ này. */
        public static int Left(IntPtr main) { long at; lock (acted) if (!acted.TryGetValue(main, out at)) return 0; return Math.Max(0, 600 - (int)Math.Min(600, (Stopwatch.GetTimestamp() - at) * 1000 / Stopwatch.Frequency)); }
        /**
         * Menu trượt xuống, hộp thoại trượt vào, một phần mở ra từ từ: Chromium đợi trượt xong mới kể chỗ đứng mới, chậm nhất chừng 600 ms sau lệnh trước (đo trên hiệu ứng 320 ms).
         * Trước lúc ấy thì chỗ đọc được là chỗ cũ, bấm chuột vào đó là trúng thứ nằm cạnh.
         */
        static Node Calm(Node n, IntPtr main)
        {
            int left = n.fw == "Chrome" ? Left(main) : 0; if (left == 0) return n; Thread.Sleep(left); return Ui.Fresh(n);
        }
        static void Mouse(Node n, IntPtr main, bool right, bool twice, Snap from)
        {
            n = Calm(n, main);
            if (n.W <= 0 || n.H <= 0) throw new Exception("HIDDEN: điều khiển này không có chỗ trên cửa sổ để bấm.");
            // Phần trang đang gập lại hay nằm ngoài lề vẫn có chỗ đứng, mà bấm vào chỗ ấy là trúng thứ khác đang hiện ở đó.
            if (n.fw == "Chrome" && n.off) throw new Exception("HIDDEN: trang đang giấu chỗ này (phần gập lại hay thẻ khác). Mở phần chứa nó ra rồi bấm.");
            var see = Shown(n, from); if (see.right - see.left < 4 || see.bottom - see.top < 4) { n = Bring(n, from); see = Shown(n, from); if (see.right - see.left < 4 || see.bottom - see.top < 4) see = n.r; }
            int x = (see.left + see.right) / 2, y = (see.top + see.bottom) / 2;
            // Một dòng của cây, của danh sách rộng hết khung nhưng có khi chỉ phần chữ mới nhận cú bấm: bấm vào chữ.
            if (n.Item && from != null) { var old = from.nodes[n.i]; foreach (var t in from.nodes) if (t.i > n.i && t.type == 50020 && t.name != "" && t.OnPage) { int p = t.parent; while (p > n.i) p = from.nodes[p].parent; if (p == n.i && t.r.right <= old.r.right + 2) { x = n.r.left + (t.r.left + t.r.right) / 2 - old.r.left; y = n.r.top + (t.r.top + t.r.bottom) / 2 - old.r.top; } break; } }
            if (n.fw == "Chrome") { x = Math.Max(see.left + 1, Math.Min(see.right - 2, x)); y = Math.Max(see.top + 1, Math.Min(see.bottom - 2, y)); }
            // Menu còn mở có thể đang che chỗ này: gửi thẳng tới cửa sổ chứa điều khiển, đừng bấm trúng thứ nằm đè lên. Riêng mục menu thì chính nó nằm đè lên.
            IntPtr top = n.type != 50011 && n.top != IntPtr.Zero && Win.IsWindow(n.top) && Win.IsWindowVisible(n.top) ? n.top : Top.At(main, x, y).h;
            Ui.Pose(main); Mouse(top, x, y, right, twice);
        }
        static readonly Dictionary<IntPtr, Node> shown = new Dictionary<IntPtr, Node>();
        /** Menu mình mở ra để tìm mục con: ứng dụng không tự đóng thì đóng lại, kẻo nó nằm che cửa sổ. */
        public static void Shut(IntPtr main)
        {
            Node m; lock (shown) { if (!shown.TryGetValue(main, out m)) return; shown.Remove(main); }
            try { var x = Ui.Pattern<IExpand>(m, 10005); if (x != null && x.get_CurrentExpandCollapseState() == 1) Run(main, delegate { x.Collapse(); }); } catch (Exception) { }
        }
        /** Cuộn khung p để đoạn a..b, đang nằm ngoài phần nhìn thấy c..d của nó, vào giữa. Trả về false khi khỏi cuộn hay không cuộn thêm được. */
        static bool Put(Node p, int a, int b, int c, int d, bool side)
        {
            if (d - c < 8 || a >= c && b <= d || a <= c && b >= d) return false; var roll = Ui.Pattern<IScroll>(p, 10004); if (roll == null) return false;
            double page = side ? roll.get_CurrentHorizontalViewSize() : roll.get_CurrentVerticalViewSize(), at = side ? roll.get_CurrentHorizontalScrollPercent() : roll.get_CurrentVerticalScrollPercent(); if (!(page > 0 && page < 100) || at < 0) return false;
            double tall = (d - c) * (100 / page - 1), to = Math.Max(0, Math.Min(100, at + 100 * (b - a > d - c ? a - c : (a + b - c - d) / 2.0) / tall)); if (Math.Abs(to - at) * tall < 100) return false;
            Go(roll, to, 150 / tall, side); return true;
        }
        /**
         * Đưa điều khiển của trang web vào khung nhìn bằng cách đặt thẳng từng khung cuộn chứa nó, khung ngoài trước. Lệnh cuộn sẵn có của UI Automation thì ở trang cuộn mượt mất hơn một giây
         * mới tới nơi, giữa chừng chỗ đứng cứ xê đi; đặt thẳng thì tới ngay.
         */
        static Node Slide(Node n, Snap from)
        {
            var ups = new List<Node>(); for (int p = from.nodes[n.i].parent; p >= 0; p = from.nodes[p].parent) { var a = from.nodes[p]; if (a.fw == "Chrome" && (a.canScroll || a.canSide)) ups.Insert(0, a); }
            for (int k = 0, turn = 0; k < ups.Count && turn < 12; k++, turn++)
            {
                var p = Now(ups[k], true); p.moved = true; var see = Shown(p, from); n = Ui.Fresh(n); var r = n.r;
                // Còn nằm ngoài khung cuộn bên trong thì đưa cả khung ấy vào trước.
                if (k + 1 < ups.Count) { var into = Now(ups[k + 1], true).r; if (r.top >= into.bottom || r.bottom <= into.top || r.left >= into.right || r.right <= into.left) r = into; }
                bool a = p.canScroll && Put(p, r.top, r.bottom, see.top, see.bottom, false), b = p.canSide && Put(p, r.left, r.right, see.left, see.right, true);
                // Khung trong vừa cuộn thì chỗ của điều khiển đã khác: xem lại từ khung ngoài cùng.
                if ((a || b) && k > 0) k = -1;
            }
            n = Ui.Fresh(n); n.moved = true; return n;
        }
        /** Cuộn cho điều khiển này hiện ra. Trang web mà không tự đặt được chỗ cuộn thì nhờ lệnh sẵn có, rồi chờ nó đứng yên: trang cuộn mượt cứ nửa giây mới kể lại chỗ đứng một lần. */
        public static Node Bring(Node n, Snap from = null)
        {
            try
            {
                if (n.fw == "Chrome" && from != null) { n = Slide(n, from); if (n.Seen) return n; }
                var s = Ui.Pattern<IScrollItem>(n, 10017); if (s == null) return n; bool far = n.far;
                s.ScrollIntoView(); Thread.Sleep(40); n = Ui.Fresh(n); n.moved = true; if (n.fw != "Chrome") return n;
                for (int i = 0, still = 0; i < 100 && still < (n.Seen ? 28 : far ? 40 : 5); i++) { Thread.Sleep(20); var now = Ui.Fresh(n); still = now.r.top == n.r.top && now.r.left == n.r.left ? still + 1 : 0; n = now; }
            }
            catch (COMException) { }
            return n;
        }
        /** Danh sách trên trang web dùng lại khối cũ cho dòng mới: cuộn tới nơi thì khối này có khi đã mang dòng khác. So dòng chữ đầu tiên bên trong nó. */
        static void Same(Node n, Snap from)
        {
            foreach (var t in from.nodes)
            {
                if (t.i < n.i) continue; int p = t.i; while (p > n.i) p = from.nodes[p].parent; if (p != n.i) return; if (t.type != 50020 || t.name == "") continue;
                string now = Ui.Fresh(t).name; if (now != t.name) throw new Exception("STALE: trang vừa đặt \"" + (now.Length > 60 ? now.Substring(0, 60) : now) + "\" vào chỗ này."); return;
            }
        }
        static Node Reach(Node n, IntPtr main, Snap from)
        {
            if (n.Seen) return n; n = Calm(n, main); if (n.Seen) return n; n = Bring(n, from); if (n.fw == "Chrome" && n.Seen && !n.Field && from != null) Same(n, from);
            // Menu vừa bung mà ứng dụng đang bận: mục đã có nhưng chưa vẽ ra.
            for (int i = 0; i < 60 && n.type == 50011 && !n.Seen; i++) { Thread.Sleep(25); n = Ui.Fresh(n); }
            return n;
        }

        /** Khối này là một mục: chỉ có một dòng chữ. Nhiều dòng thì không biết trang xem khối là một thẻ hay là cả một menu, bấm chuột đúng vào dòng chữ thì trường hợp nào cũng đúng. Chữ nằm ngoài khung của khối thì thuộc ngăn mà khối ấy vừa thả xuống, không phải là khối ấy. */
        static bool One(Node a, Node n, Snap s)
        {
            int cx = (n.r.left + n.r.right) / 2, cy = (n.r.top + n.r.bottom) / 2; if (cx < a.r.left || cx >= a.r.right || cy < a.r.top || cy >= a.r.bottom) return false;
            if (a.type != 50026 && a.type != 50025 && a.type != 50033) return true; int text = 0; foreach (var x in s.nodes) if (x.i > a.i && x.type == 50020 && x.name != "") { int p = x.parent; while (p > a.i) p = s.nodes[p].parent; if (p != a.i) break; if (++text > 1) return false; } return true;
        }
        /** Bấm vào chữ nằm trong một dòng, một nút của WPF hay UWP: bấm chính dòng ấy, nút ấy. */
        static string Around(Node n, Snap s, IntPtr main)
        {
            for (int p = n.parent, k = 0; p >= 0 && k < 6; p = s.nodes[p].parent, k++)
            {
                var a = s.nodes[p]; if (a.type == 50032 || a.type == 50030 || a.type == 50008 || a.type == 50028 || a.type == 50023 || a.type == 50036 || a.type == 50003) return null;
                if (!a.canSelect && !a.canInvoke && !a.canToggle) continue;
                // Trang web hay gắn lệnh bấm vào khối bao nhiều mục rồi xem người dùng bấm trúng mục nào: khối như vậy thì phải bấm đúng vào dòng chữ.
                if (n.fw == "Chrome" && !One(a, s.nodes[n.i], s)) return null; a = Ui.Fresh(a); if (!a.enabled) throw new Exception("DISABLED: điều khiển này đang bị khóa.");
                if (a.canSelect) try { Ui.Pattern<ISelItem>(a, 10010).Select(); return "select"; } catch (COMException) { continue; }
                return Click(a, "", main);
            }
            return null;
        }

        public static string Click(Node n, string how, IntPtr main, Snap from = null)
        {
            n = Reach(n, main, from); if (how == "" && from != null && !n.Press && !n.Field && !n.Native) { string done = Around(n, from, main); if (done != null) return done; }
            if (how == "open" || how == "shut") { if (!n.canExpand) throw new Exception("NOTOPEN: mục này không mở ra được."); if (n.expand != (how == "open" ? 1 : 0)) Run(main, delegate { var x = Ui.Pattern<IExpand>(n, 10005); if (how == "open") x.Expand(); else x.Collapse(); });
                // Trang web gắn lệnh mở vào cú bấm thật thì yêu cầu mở của UI Automation không có tác dụng.
                if (n.fw == "Chrome" && n.expand != (how == "open" ? 1 : 0)) { bool did = false; for (int i = 0; i < 12 && !did; i++) { Thread.Sleep(20); try { did = Ui.Fresh(n).expand == (how == "open" ? 1 : 0); } catch (Exception) { did = true; } } if (!did) Mouse(n, main, false, false, from); }
                if (how == "open" && n.type == 50011) lock (shown) if (!shown.ContainsKey(main)) shown[main] = n; return how; }
            if (how == "mouse") { Mouse(n, main, false, false, from); return "mouse"; }
            // WinForms và Win32 nhận yêu cầu mở menu, không báo lỗi mà cũng không mở gì.
            if (how == "right") { if (!n.Native) try { n.e.ShowContextMenu(); return "menu"; } catch (COMException) { } Mouse(n, main, true, false, from); return "mouse"; }
            // Với điều khiển Win32, Invoke và lệnh mặc định có khi không làm gì, có khi tự di con trỏ thật tới đó mà bấm: luôn gửi thông điệp.
            if (how == "double") { if (n.Item && n.canInvoke && !n.Native && n.fw != "Chrome") { Run(main, delegate { Ui.Pattern<IInvoke>(n, 10000).Invoke(); }); return "invoke"; } Mouse(n, main, false, true, from); return "mouse"; }
            // WinForms và Win32 chạy lệnh Invoke ngay trong lượt gọi: hộp thoại mở ra là mọi lượt đọc sau đều kẹt. Gửi thông điệp thì giống cú bấm thật.
            if (n.Native)
            {
                if (n.hwnd != IntPtr.Zero && Win.Class(n.hwnd).IndexOf("button", StringComparison.OrdinalIgnoreCase) >= 0) { Focus(n); Win.Post(n.hwnd, 0xF5, 0, 0); Win.Flush(n.hwnd, 3); return "button"; }
                // Chọn thẻ, chọn dòng bằng SelectionItem thì ứng dụng không được báo là người dùng đã chọn.
                if (n.type == 50011 || n.Seen && (n.canInvoke || n.Item)) { Mouse(n, main, false, false, from); return "mouse"; }
            }
            if (n.canToggle && !n.canInvoke) { Run(main, delegate { Ui.Pattern<IToggle>(n, 10015).Toggle(); }); return "toggle"; }
            if (n.canSelect && (n.type == 50013 || n.type == 50019 || n.type == 50007 || n.type == 50024 || n.type == 50029)) { Run(main, delegate { Ui.Pattern<ISelItem>(n, 10010).Select(); }); return "select"; }
            if (n.canInvoke && n.fw != "Win32") { Run(main, delegate { Ui.Pattern<IInvoke>(n, 10000).Invoke(); }); return "invoke"; }
            if (n.canToggle) { Run(main, delegate { Ui.Pattern<IToggle>(n, 10015).Toggle(); }); return "toggle"; }
            if (n.canExpand) { Run(main, delegate { var x = Ui.Pattern<IExpand>(n, 10005); if (n.expand == 0) x.Expand(); else x.Collapse(); }); return "expand"; }
            if (n.canSelect) { Run(main, delegate { Ui.Pattern<ISelItem>(n, 10010).Select(); }); return "select"; }
            // Trên trang web, chỗ không tự nhận cú bấm (một mục của danh sách thả xuống, một dòng chữ trong menu) thì lệnh mặc định là bấm vào khối chứa nó: trang xem người dùng bấm trúng mục nào nên chẳng chọn gì. Bấm chuột đúng vào chỗ ấy.
            if (!n.Native && (n.fw != "Chrome" || !n.Seen) && Ui.Action(n) != "") { Run(main, delegate { Ui.Pattern<ILegacy>(n, 10018).DoDefaultAction(); }); return "default"; }
            Mouse(n, main, false, false, from); return "mouse";
        }

        /** Đưa con trỏ gõ vào ô ngay trong luồng của ứng dụng. Cửa sổ vẫn nằm nguyên chỗ, không lên trước. */
        public static bool Focus(Node n)
        {
            if (n.hwnd != IntPtr.Zero && n.fw != "Chrome")
            {
                uint pid, them = Win.GetWindowThreadProcessId(n.hwnd, out pid), me = Win.GetCurrentThreadId();
                if (!Win.AttachThreadInput(me, them, true)) return false;
                try { Win.SetFocus(n.hwnd); } finally { Win.AttachThreadInput(me, them, false); }
                return true;
            }
            // Trang web nhận lệnh này trễ hơn phím gõ, máy nặng tải thì trễ cả trăm ms: gõ ngay là mất chữ đầu. Ô đang có con trỏ thì thôi, lệnh thừa tới trễ sẽ kéo con trỏ về.
            bool web = n.fw == "Chrome"; if (web) Stage.Wake(n.top, n.asleep); if (n.asleep) return Rouse(n); if (web && Ui.Has(n)) return true;
            var l = Ui.Pattern<ILegacy>(n, 10018); if (l == null) return false;
            try { l.Select(1); } catch (COMException) { return false; }
            for (var sw = Stopwatch.StartNew(); web && sw.ElapsedMilliseconds < 2000 && !Ui.Has(n); ) Thread.Sleep(5);
            return true;
        }
        /** Chỗ soạn tin tự khóa khi mất tiêu điểm: bấm vào nó như người dùng vẫn bấm, đợi trang mở khóa. Chỉ đưa tiêu điểm tới thì ô mở mà con trỏ gõ vẫn nằm ngoài, chữ gõ ra rơi mất. */
        public static bool Rouse(Node n)
        {
            if (n.W <= 0 || n.H <= 0) return false;
            Mouse(n.top, n.r.left + Math.Min(12, n.W / 2), n.r.top + Math.Min(14, n.H / 2), false, false);
            for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < 2000; Thread.Sleep(10)) { var x = Ui.Fresh(n); if (!x.asleep && Ui.Has(x)) return true; } return false;
        }
        /** Phím gửi cho cả cửa sổ: ứng dụng mở ở nền có khi chưa hề có con trỏ gõ (WPF khi đó bỏ qua mọi phím), nên đưa con trỏ gõ vào cửa sổ trong luồng của nó trước. */
        public static IntPtr Ready(IntPtr h)
        {
            uint pid, them = Win.GetWindowThreadProcessId(h, out pid), me = Win.GetCurrentThreadId(); var g = new Win.GUITHREAD(); g.size = Marshal.SizeOf(typeof(Win.GUITHREAD));
            if (Win.GetGUIThreadInfo(them, ref g) && g.focus != IntPtr.Zero && Win.GetAncestor(g.focus, 2) == Win.GetAncestor(h, 2)) return g.focus;
            if (Win.AttachThreadInput(me, them, true)) try { Win.SetFocus(h); } finally { Win.AttachThreadInput(me, them, false); } return TargetOf(h);
        }
        static bool IsEdit(Node n) { return n.hwnd != IntPtr.Zero && Win.Class(n.hwnd).IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0; }

        /** Thay chữ đang chọn thì ứng dụng nhận sự kiện như khi gõ; đặt thẳng cả ô (WM_SETTEXT) thì ô nhiều dòng không báo cho ứng dụng. */
        static void Type(IntPtr edit, string text, IntPtr main) { IntPtr r; Win.Send(edit, 0xB1, 0, -1); Win.SendText(edit, 0xC2, (IntPtr)1, text.Replace("\r\n", "\n").Replace("\n", "\r\n"), 2, 5000, out r); }
        static string Text(Node n, string text, IntPtr main)
        {
            if (IsEdit(n))
            {
                if ((Win.GetWindowLongW(n.hwnd, -16) & 0x800) != 0) throw new Exception("READONLY: ô này chỉ đọc.");
                Focus(n); Type(n.hwnd, text, main); return "edit";
            }
            var v = n.canValue && !n.ro ? Ui.Pattern<IValue>(n, 10002) : null; if (n.fw == "WPF") text = text.Replace("\r\n", "\n").Replace("\n", "\r\n");
            if (v != null && !n.rich && !(n.fw == "Chrome" && n.type != 50004)) { Focus(n); v.SetValue(text); return "value"; }
            // Gõ lại đúng thứ đang có thì lúc đọc không biết là chữ cũ hay chữ mới, mà cũng chẳng để làm gì.
            if (n.rich && text != "" && Already(Now(n) as string, text)) return "type";
            if (!Focus(n)) throw new Exception("NOTEXT: ô này không nhận chữ khi cửa sổ ở nền.");
            IntPtr h = Target(n); Chord(h, "CTRL+A"); if (text == "") { Chord(h, "DELETE"); return "type"; } Type(h, text, n.rich ? n : null, true); return "type";
        }
        /** Khung soạn đang giữ sẵn đúng từng dòng này, kể cả dòng trống. */
        static bool Already(string now, string text)
        {
            var a = (now ?? "").Replace("\r", "").TrimEnd('\n', ' ').Split('\n'); var b = text.Replace("\r", "").TrimEnd('\n', ' ').Split('\n'); if (a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) if (Ui.Clean(a[i]) != Ui.Clean(b[i])) return false; return true;
        }
        /** Gõ từng chữ. Trong chỗ soạn tin của ứng dụng web (note), Enter thường là gửi, nên xuống dòng bằng Shift+Enter. whole: chữ này thay hết chữ cũ trong khung. */
        public static void Type(IntPtr h, string text, Node note, bool whole)
        {
            var lines = text.Replace("\r\n", "\n").Split('\n'); landed = false;
            for (int i = 0; i < lines.Length; i++)
            {
                if (note != null && Win.IsIconic(note.top)) return; // người dùng vừa thu nhỏ: trang ngừng nhận chữ, nơi gọi sẽ mở lại rồi gõ lại từ đầu
                if (i > 0 && note == null) Win.Post(h, 0x102, 13, 1); else if (i > 0) { landed |= Came(note, whole ? string.Join("\n", lines, 0, i) : lines[i - 1], whole); int had = Breaks(note); Chord(h, "SHIFT+ENTER"); Until(note, 20000, delegate { return Breaks(note) > had && Ui.Has(note); }); }
                // Hàng đợi của một cửa sổ chỉ chứa 10.000 thông điệp, quá thì chữ rơi: gõ từng đoạn, ứng dụng lấy hết rồi mới gõ tiếp.
                for (int at = 0; at < lines[i].Length; at += 2000)
                {
                    int many = Math.Min(2000, lines[i].Length - at); for (int k = 0; k < many; k++) Win.Post(h, 0x102, lines[i][at + k], 1);
                    if (many < 400 || Win.Drain(h, 20000) == null) Win.Flush(h, many);
                }
            }
        }
        static int Breaks(Node n) { int many = 0; try { foreach (char c in Ui.AllText(Ui.Fresh(n), 2000000)) if (c == '\n') many++; } catch (Exception) { } return many; }
        /** Lần gõ này đã thấy những dòng đầu nằm trong khung soạn trước khi xuống dòng. */
        [ThreadStatic] static bool landed;
        /** Khung soạn đã nhận đủ những dòng vừa gõ: phím xuống dòng gửi sau đó mới không chen vào giữa hàng chữ còn đang chờ. */
        static bool Came(Node n, string text, bool whole)
        {
            string want = Flat(text); bool yes = false; if (want == "") return false;
            Until(n, 20000 + text.Length * 100, delegate { string now = Flat(Ui.AllText(Ui.Fresh(n), 2000000)); return yes = whole ? now == want : now.EndsWith(want, StringComparison.Ordinal); }); return yes;
        }
        /** Lần gõ trước đã rơi chữ: lần này đợi ứng dụng lâu hơn trước khi tin rằng nó đã nghỉ. */
        [ThreadStatic] public static bool Patient;
        /**
         * Đợi một điều xảy ra trong khung soạn của ứng dụng web. Ứng dụng đã nghỉ mà vẫn chưa thấy thì thôi: có nơi đổi ":)" thành hình, có nơi không kể dòng trống ở cuối.
         * Cần nhất là sau mỗi lần xuống dòng: Zalo dựng lại cả khung, mất hơn 0,1 giây, và chữ gõ đúng lúc ấy mất hết mà không báo gì.
         */
        static void Until(Node n, int most, Func<bool> done)
        {
            uint pid; Win.GetWindowThreadProcessId(n.top, out pid); Toil toil = null;
            for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < most && !Win.IsIconic(n.top); )
            {
                Thread.Sleep(10); try { if (done()) return; } catch (Exception) { }
                if (sw.ElapsedMilliseconds > (Patient ? 2500 : 400)) { if (toil == null) toil = new Toil(pid); Thread.Sleep(100); if (toil.Share() < 0.3) return; }
            }
        }
        /** Đợi ô này thôi đổi và ứng dụng nghỉ hẳn: phím của lần gõ hỏng còn trong hàng đợi mà gõ lại ngay thì hai lần chen vào nhau. */
        public static void Still(Node n, uint pid)
        {
            var toil = new Toil(pid); object seen = Now(n); int calm = 0;
            for (var sw = Stopwatch.StartNew(); calm < 3 && sw.ElapsedMilliseconds < 10000; ) { Thread.Sleep(100); object now = Now(n); calm = toil.Share() < 0.3 && Equals(now, seen) ? calm + 1 : 0; seen = now; }
        }
        /** Ô chọn trên trang web: gõ tên mục khi ô đang đóng là chọn được, khỏi bung danh sách ra màn hình. */
        static bool WebChoose(Node n, string text)
        {
            if (n.fw != "Chrome" || n.type != 50003 || !Focus(n)) return false; string want = Fold(text); IntPtr h = Target(n); if (Fold(Ui.Fresh(n).value ?? "") == want) return true;
            long last, wait = 0; lock (pressed) if (pressed.TryGetValue(h, out last)) wait = 1100 - (Stopwatch.GetTimestamp() - last) * 1000 / Stopwatch.Frequency; if (wait > 0) Thread.Sleep((int)wait); // chữ gõ trong vòng một giây bị nối vào lần gõ trước
            foreach (char c in text) Win.Post(h, 0x102, c, 1); Win.Flush(h, text.Length); lock (pressed) pressed[h] = Stopwatch.GetTimestamp(); for (int i = 0; i < 20; i++) { if (Fold(Ui.Fresh(n).value ?? "") == want) return true; Thread.Sleep(25); } return false;
        }
        /** Phần này của ô ngày trên trang web là gì: y, m, d, h, i (phút) hay p (sáng, chiều). */
        static char Part(Node x)
        {
            string f = Fold(x.help), nm = Fold(x.name); if (nm.StartsWith("am/pm") || nm.StartsWith("sa/ch")) return 'p'; if (nm.StartsWith("hour") || nm.StartsWith("gio")) return 'h'; if (nm.StartsWith("minute") || nm.StartsWith("phut")) return 'i';
            return f.Contains("y") || nm.StartsWith("nam") || nm.StartsWith("year") ? 'y' : nm.StartsWith("month") || nm.StartsWith("thang") ? 'm' : 'd';
        }
        /** Ngày, giờ ghép từ các ô số nhỏ, "" khi còn phần để trống. */
        public static string WebIso(List<Node> parts)
        {
            int y = 0, m = 0, d = 0, h = -1, i = -1; bool half = false, late = false; if (parts == null) return "";
            foreach (var x in parts) { int v = x.canRange ? (int)x.range : 0; string s = x.value ?? ""; char k = Part(x); if (k == 'p') { half = true; late = Regex.IsMatch(Fold(s), "^(pm|ch)") || !Regex.IsMatch(s, "\\p{L}") && v == 2; continue; } if (s != "" && !Regex.IsMatch(s, "\\d")) continue; if (k == 'y') y = v; else if (k == 'm') m = v; else if (k == 'd') d = v; else if (k == 'h') h = v; else i = v; }
            bool day = false, time = false; foreach (var x in parts) { char k = Part(x); if (k == 'y' || k == 'm' || k == 'd') day = true; if (k == 'h') time = true; }
            if (half && h >= 0) h = h % 12 + (late ? 12 : 0); string a = y > 0 && m > 0 && d > 0 ? y.ToString("0000") + "-" + m.ToString("00") + "-" + d.ToString("00") : "", b = h >= 0 && i >= 0 ? h.ToString("00") + ":" + i.ToString("00") : "";
            return day && time ? a == "" || b == "" ? "" : a + " " + b : day ? a : b;
        }
        static List<Node> Cells(Node n) { var parts = new List<Node>(); if (n.fw == "Chrome" && n.type == 50004) foreach (var x in Ui.Below(n)) if (x.type == 50016) parts.Add(x); return parts; }
        /** Ô ngày, ô giờ trên trang web gồm mấy ô số nhỏ: gõ từng phần vào đúng ô của nó. */
        static bool WebDate(Node n, string text)
        {
            var parts = Cells(n); if (parts.Count < 2) return false; parts.Sort(delegate(Node a, Node b) { return a.r.left - b.r.left; });
            var time = Regex.Match(text.Trim(), @"^(\d{1,2}):(\d{2})$"); bool half = false; foreach (var x in parts) if (Part(x) == 'p') half = true; DateTime day = time.Success ? DateTime.MinValue : Day(text); int hour = time.Success ? int.Parse(time.Groups[1].Value) : 0;
            foreach (var x in parts)
            {
                char k = Part(x); string put;
                if (time.Success) put = k == 'p' ? (hour < 12 ? "a" : "p") : k == 'h' ? (half ? (hour + 11) % 12 + 1 : hour).ToString("00") : time.Groups[2].Value;
                else put = k == 'y' ? day.Year.ToString("0000") : k == 'm' ? day.Month.ToString("00") : day.Day.ToString("00");
                if (!Focus(x)) return false; IntPtr h = Target(x); foreach (char c in put) Win.Post(h, 0x102, c, 1); Win.Flush(h, put.Length);
                // Đủ số thì trang tự nhảy sang phần kế: đợi nó nhảy xong.
                for (var sw = Stopwatch.StartNew(); x != parts[parts.Count - 1] && sw.ElapsedMilliseconds < 250 && Ui.Has(x); ) Thread.Sleep(5);
            }
            return true;
        }
        static List<string> Items(IntPtr h, uint count, uint length, uint text)
        {
            var list = new List<string>(); long n = Win.Send(h, count, 0, 0);
            for (int i = 0; i < n && i < 5000; i++) { long len = Win.Send(h, length, i, 0); var s = new StringBuilder((int)Math.Max(0, Math.Min(len, 4000)) + 2); IntPtr r; Win.GetText(h, text, (IntPtr)i, s, 2, 2000, out r); list.Add(s.ToString()); }
            return list;
        }
        /** Ứng dụng tự vẽ từng mục mà không gửi chữ cho Windows: hỏi chữ thì chỉ ra số vô nghĩa. */
        static bool Drawn(IntPtr h, bool combo) { int s = Win.GetWindowLongW(h, -16); return (s & 0x30) != 0 && (s & (combo ? 0x200 : 0x40)) == 0; }
        /** Các mục của ô chọn, nếu có ít mục. */
        public static List<string> Few(IntPtr h, int most)
        {
            string cls = Win.Class(h); if (cls.IndexOf("combobox", StringComparison.OrdinalIgnoreCase) < 0 || cls == "ComboBoxEx32" || Drawn(h, true)) return null; long n = Win.Send(h, 0x146, 0, 0); if (n < 1 || n > most) return null;
            var list = Items(h, 0x146, 0x149, 0x148); for (int i = 0; i < list.Count; i++) { list[i] = Ui.Clean(list[i]); if (list[i].Length > 80) list[i] = list[i].Substring(0, 80); } return list;
        }
        static string Choose(Node n, string text, IntPtr main)
        {
            string cls = n.hwnd == IntPtr.Zero ? "" : Win.Class(n.hwnd); bool combo = cls.IndexOf("combobox", StringComparison.OrdinalIgnoreCase) >= 0 && cls != "ComboBoxEx32", list = cls.IndexOf("listbox", StringComparison.OrdinalIgnoreCase) >= 0;
            if ((combo || list) && !Drawn(n.hwnd, combo))
            {
                // Chọn thẳng rồi báo cho cửa sổ cha như khi người dùng chọn: danh sách không phải bung ra trên màn hình.
                var items = combo ? Items(n.hwnd, 0x146, 0x149, 0x148) : Items(n.hwnd, 0x18B, 0x18A, 0x189);
                if (items.Count > 0 || !(n.canValue && !n.ro))
                {
                    int at = Pick(items, text, "danh sách"); Focus(n); Win.Send(n.hwnd, combo ? 0x14Eu : 0x186u, at, 0); IntPtr up = Win.GetParent(n.hwnd); int id = Win.GetDlgCtrlID(n.hwnd) & 0xffff;
                    if (combo) Win.Post(up, 0x111, 9 << 16 | id, n.hwnd.ToInt32()); Win.Post(up, 0x111, 1 << 16 | id, n.hwnd.ToInt32()); Win.Flush(up, 2); return combo ? "combo" : "list";
                }
            }
            uint owner; IntPtr edit = n.hwnd == IntPtr.Zero ? IntPtr.Zero : Top.ChildOf(n.hwnd, "Edit", out owner); if (edit != IntPtr.Zero) { Type(edit, text, main); return "edit"; }
            if (WebChoose(n, text)) return "typed";
            if (n.canValue && !n.ro && !(n.canExpand && n.type == 50003 && !HasEdit(n))) { Text(n, text, main); return "value"; }
            var hit = Ui.Realize(n, text); if (hit != null && hit.canSelect) { Run(main, delegate { Ui.Pattern<ISelItem>(hit, 10010).Select(); }); return "option"; } // khỏi phải bung danh sách ra màn hình
            var opts = Options(n);
            if (opts.Count == 0 && n.canExpand)
            {
                Run(main, delegate { Ui.Pattern<IExpand>(n, 10005).Expand(); });
                for (int i = 0; i < 40 && opts.Count == 0; i++) { Thread.Sleep(25); opts = Options(n); if (opts.Count == 0) opts = Popup(n, main); }
            }
            if (opts.Count == 0) throw new Exception("OPTION: không đọc được danh sách của ô này. Bấm để mở nó ra, rồi bấm vào mục cần chọn.");
            var names = new List<string>(); foreach (var o in opts) names.Add(o.name); int k;
            try { k = Pick(names, text, "danh sách"); } catch { Shut(n); throw; }
            Click(opts[k], "", main); Shut(n); return "option";
        }
        static bool HasEdit(Node n) { foreach (var x in Ui.Below(n)) if (x.type == 50004) return true; return false; }
        static List<Node> Options(Node n) { var list = new List<Node>(); foreach (var x in Ui.Below(n)) if ((x.type == 50007 || x.type == 50029 || x.type == 50011) && x.name != "") list.Add(x); return list; }
        static List<Node> Popup(Node n, IntPtr main)
        {
            var list = new List<Node>(); foreach (var t in Top.Group(main)) if (t.h != n.top && t.h != main) foreach (var x in Ui.Look(t.h).nodes) if ((x.type == 50007 || x.type == 50011) && x.name != "") list.Add(x);
            return list;
        }
        static void Shut(Node n) { var x = Ui.Pattern<IExpand>(n, 10005); if (x != null) try { if (x.get_CurrentExpandCollapseState() == 1) x.Collapse(); } catch (COMException) { } }

        static DateTime Day(string text)
        {
            var m = Regex.Match(text.Trim(), @"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$"); var iso = Regex.Match(text.Trim(), @"^(\d{4})-(\d{1,2})-(\d{1,2})$");
            try { if (m.Success) return new DateTime(int.Parse(m.Groups[3].Value), int.Parse(m.Groups[2].Value), int.Parse(m.Groups[1].Value)); if (iso.Success) return new DateTime(int.Parse(iso.Groups[1].Value), int.Parse(iso.Groups[2].Value), int.Parse(iso.Groups[3].Value)); } catch (ArgumentOutOfRangeException) { throw new Exception("DATE: không có ngày \"" + text + "\"."); }
            throw new Exception("DATE: ô ngày cần dạng 25/12/2026 hoặc 2026-12-25, ô giờ cần dạng 14:30.");
        }
        const string MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
        static readonly string[] Thang = { "gieng", "hai", "ba", "tu", "nam", "sau", "bay", "tam", "chin", "muoi", "muoi mot", "muoi hai", "mot", "chap" };
        static string Blank(string s, Match m) { return s.Substring(0, m.Index) + new string(' ', m.Length) + s.Substring(m.Index + m.Length); }
        /** Các phần của một ô ngày giờ, từ trái sang phải, mỗi phần là loại rồi tới chữ đang hiện: w thứ, d ngày, m tháng, y năm (Y nếu chỉ hiện hai số), h giờ, n phút, s giây, a buổi. "?" là ngày hay tháng, nhìn thôi thì chưa biết. */
        static List<string> Parts(string shown, bool? monthFirst)
        {
            string f = Fold(shown); var p = new SortedList<int, string>(); var t = Regex.Match(f, @"\b(\d{1,2}) ?: ?(\d{2})(?: ?: ?(\d{2}))?(?: ?(am|pm|sa|ch)\b)?");
            if (t.Success) { for (int i = 1; i <= 4; i++) if (t.Groups[i].Success) p[t.Groups[i].Index] = "hnsa"[i - 1] + t.Groups[i].Value; f = Blank(f, t); }
            var m = Regex.Match(f, @"\b(?:thang|thg|th)\.? ?(\d{1,2})\b"); if (m.Success) p[m.Groups[1].Index] = "m" + m.Groups[1].Value;
            else
            {
                m = Regex.Match(f, @"\bthang (muoi mot|muoi hai|muoi|gieng|mot|hai|ba|tu|nam|sau|bay|tam|chin|chap)\b"); if (m.Success) { int k = Array.IndexOf(Thang, m.Groups[1].Value) + 1; p[m.Index] = "m" + (k == 13 ? 1 : k == 14 ? 12 : k); }
                else { m = Regex.Match(f, @"\b(" + MONTHS + @")[a-z]*\b"); if (m.Success) p[m.Index] = "m" + (MONTHS.IndexOf(m.Groups[1].Value) / 4 + 1); }
            }
            if (m.Success) f = Blank(f, m); var w = Regex.Match(f, @"\b(thu (hai|ba|tu|nam|sau|bay)|chu nhat|(mon|tue|wed|thu|fri|sat|sun)[a-z]*)\b"); if (w.Success) { p[w.Index] = "w" + w.Value; f = Blank(f, w); }
            var y = Regex.Match(f, @"\d{4}"); if (y.Success) { p[y.Index] = "y" + y.Value; f = Blank(f, y); } var rest = new List<Match>(); foreach (Match x in Regex.Matches(f, @"\d{1,2}")) rest.Add(x);
            if (!y.Success && rest.Count == (m.Success ? 2 : 3)) { var x = rest[rest.Count - 1]; p[x.Index] = "Y20" + x.Value; rest.Remove(x); }
            if (rest.Count == 1) p[rest[0].Index] = (m.Success ? "d" : "m") + rest[0].Value;
            else if (rest.Count == 2 && !m.Success)
            {
                int a = int.Parse(rest[0].Value), b = int.Parse(rest[1].Value); bool? month = y.Success && y.Index < rest[0].Index || b > 12 ? true : a > 12 ? false : monthFirst; // năm đứng đầu thì sau nó là tháng
                p[rest[0].Index] = (month == null ? "?" : month.Value ? "m" : "d") + a; p[rest[1].Index] = (month == null ? "?" : month.Value ? "d" : "m") + b;
            }
            else if (rest.Count > 0) p.Clear(); return new List<string>(p.Values);
        }
        /** Ngày viết kiểu nào cũng đổi về năm-tháng-ngày; giờ thì giữ nguyên. */
        public static string Plain(string text) { return text.Contains(":") ? text.Trim() : Day(text).ToString("yyyy-MM-dd"); }
        static string One(List<string> p, string kinds) { foreach (string x in p) if (kinds.IndexOf(x[0]) >= 0) return x.Substring(1); return null; }
        /** Ngày trước tháng hay tháng trước ngày: đã thử một lần ở ô nào (hay ứng dụng WPF nào) thì nhớ. */
        static readonly Dictionary<long, bool> order = new Dictionary<long, bool>();
        static long OrderKey(Node n) { if (n.hwnd != IntPtr.Zero) return n.hwnd.ToInt64(); uint pid; Win.GetWindowThreadProcessId(n.top, out pid); return -(long)pid; }
        static bool? MonthFirst(Node n) { bool b; lock (order) return order.TryGetValue(OrderKey(n), out b) ? b : (bool?)null; }
        static void Learn(Node n, bool monthFirst) { lock (order) { if (order.Count > 500) order.Clear(); order[OrderKey(n)] = monthFirst; } }
        static string Iso(List<string> p)
        {
            string d = One(p, "d"), m = One(p, "m"), y = One(p, "yY"), h = One(p, "h"), a = One(p, "a"); if (One(p, "?") != null) return ""; var s = y == null || m == null ? "" : y + "-" + m.PadLeft(2, '0') + (d == null ? "" : "-" + d.PadLeft(2, '0'));
            if (h != null) { int hour = int.Parse(h); if (a != null) hour = hour % 12 + (a == "pm" || a == "ch" ? 12 : 0); s += (s == "" ? "" : " ") + hour.ToString("00") + ":" + One(p, "n"); } return s;
        }
        /** Ngày giờ đang hiện, viết lại thành 2026-12-25, 2026-12-25 14:30 hay 14:30. Không chắc đâu là ngày, đâu là tháng thì để trống. */
        public static string Iso(Node n) { return string.IsNullOrEmpty(n.value) ? "" : Iso(Known(n, n.value)); }
        /** Đang hiện 12/25 là đủ rõ tháng đứng trước: nhớ luôn, để lần sau ô ấy hiện 3/2 vẫn hiểu đúng. */
        static List<string> Known(Node n, string shown)
        {
            var p = Parts(shown, null); if (One(p, "?") != null) return Parts(shown, MonthFirst(n));
            int d = p.FindIndex(delegate(string x) { return x[0] == 'd'; }), m = p.FindIndex(delegate(string x) { return x[0] == 'm'; }); if (d >= 0 && m >= 0) Learn(n, m < d); return p;
        }
        /** Ô ngày của WPF tự hiểu chữ theo ngôn ngữ riêng của nó; dạng năm-tháng-ngày thì ngôn ngữ nào cũng hiểu đúng. */
        static bool WpfDate(Node n) { return n.cls == "DatePicker" && n.canValue && !n.ro; }
        /** Ô đã giữ đúng ngày vừa điền, dù nó hiện theo thứ tự nào. */
        public static bool Holds(Node n, string value, object now)
        {
            if (n.Date) return true; if (!WpfDate(n)) return false; string s = now as string; if (string.IsNullOrEmpty(s)) return false; DateTime want = Day(value);
            foreach (bool monthFirst in new[] { true, false }) if (Iso(Parts(s, monthFirst)) == want.ToString("yyyy-MM-dd")) { if (One(Parts(s, null), "?") != null && want.Day != want.Month) Learn(n, monthFirst); return true; } return false;
        }
        /** Đưa con trỏ về phần đầu tiên gõ được của ô ngày. Bấm vào chữ "Thứ Sáu" thì ô không nhận: khi đó nhấn mũi tên lên, xem phần nào đổi thì biết đang đứng ở đâu. */
        static void First(Node n)
        {
            var p = Parts(Shown(n.hwnd), MonthFirst(n) ?? true); bool day = p.Count > 0 && p[0][0] == 'w'; p.RemoveAll(delegate(string x) { return x[0] == 'w'; });
            if (!day) { RECT r; Win.GetWindowRect(n.hwnd, out r); bool box = (Win.GetWindowLongW(n.hwnd, -16) & 2) != 0; int x = box ? (r.bottom - r.top) * 5 / 4 : 6, at = (r.bottom - r.top) / 2 << 16 | x; Win.Post(n.hwnd, 0x201, 1, at); Win.Post(n.hwnd, 0x202, 0, at); Win.Flush(n.hwnd, 2); return; }
            Key(n.hwnd, 0x26); Win.Flush(n.hwnd, 2); var q = Parts(Shown(n.hwnd), MonthFirst(n) ?? true); q.RemoveAll(delegate(string x) { return x[0] == 'w'; }); if (q.Count != p.Count) return;
            foreach (char k in "mydYhnsa") for (int i = 0; i < p.Count; i++) if (p[i][0] == k && p[i] != q[i]) { for (int j = i; j < p.Count; j++) Key(n.hwnd, 0x27); Win.Flush(n.hwnd, p.Count); return; }
        }
        /** Ô ngày giờ của Windows: gõ từng phần theo đúng thứ tự đang hiện, rồi đọc lại. */
        static string Date(Node n, string text)
        {
            Focus(n); var p = Known(n, Shown(n.hwnd)); if (p.Count == 0) throw new Exception("DATE: không đọc được ô ngày này."); DateTime day = DateTime.MinValue; int hour = -1, min = 0; foreach (string y in text.Trim().Split(' ', 'T')) { string x = Regex.IsMatch(y, @"^\d{1,2}[/.-]\d{4}$") && One(p, "d") == null ? "01/" + y : y; if (x == "") continue; var t = Regex.Match(x, @"^(\d{1,2}):(\d{2})(:\d{2})?$"); if (!t.Success) { day = Day(x); continue; } hour = int.Parse(t.Groups[1].Value); min = int.Parse(t.Groups[2].Value); if (hour > 23 || min > 59) throw new Exception("DATE: không có giờ \"" + x + "\"."); }
            if (day != DateTime.MinValue && One(p, "dm?") == null) throw new Exception("DATE: ô này chỉ có giờ, cần dạng 14:30."); if (hour >= 0 && One(p, "h") == null) throw new Exception("DATE: ô này chỉ có ngày, cần dạng 25/12/2026.");
            // 05/12 là ngày 5 hay tháng 5: gõ 13 vào phần đầu, nhận được thì phần ấy là ngày.
            if (day != DateTime.MinValue && One(p, "?") != null) { First(n); Digits(n, "13"); Key(n.hwnd, 0x27); Win.Flush(n.hwnd, 2); p = Parts(Shown(n.hwnd), null); int d = p.FindIndex(delegate(string x) { return x[0] == 'd'; }), m = p.FindIndex(delegate(string x) { return x[0] == 'm'; }); Learn(n, d < 0 || m < d); p = Parts(Shown(n.hwnd), MonthFirst(n)); }
            string want = (day == DateTime.MinValue ? Regex.Match(Iso(p), "^[0-9]+-[0-9-]+").Value : day.ToString("yyyy-MM-dd")) + (hour < 0 ? "" : " " + hour.ToString("00") + ":" + min.ToString("00")); want = want.Trim(); if (One(p, "d") == null && day != DateTime.MinValue) want = want.Remove(7, 3);
            for (int turn = 0; turn < 4; turn++)
            {
                First(n); int i = 0;
                foreach (string x in p)
                {
                    // Ngày 31 gõ khi tháng cũ chỉ có 30 ngày thì ô từ chối: đặt ngày 1 trước, xong tháng và năm mới gõ ngày thật.
                    string put = null; char k = x[0]; if (day != DateTime.MinValue) put = k == 'd' ? (turn == 0 && day.Day > 28 ? 1 : day.Day).ToString("00") : k == 'm' ? day.Month.ToString("00") : k == 'y' ? day.Year.ToString("0000") : k == 'Y' ? (day.Year % 100).ToString("00") : null;
                    if (hour >= 0) put = k == 'h' ? (One(p, "a") != null ? (hour + 11) % 12 + 1 : hour).ToString("00") : k == 'n' ? min.ToString("00") : k == 's' ? "00" : k == 'a' ? (x[1] == 'a' || x[1] == 'p' ? hour < 12 ? "a" : "p" : hour < 12 ? "s" : "c") : put;
                    if (k == 'w') continue; if (i++ > 0) Key(n.hwnd, 0x27); if (put != null) Digits(n, put);
                }
                Key(n.hwnd, 0x27); Win.Flush(n.hwnd, 2); string now = Iso(Known(n, Shown(n.hwnd))); if (Debug) Console.Error.WriteLine("DATE " + turn + " " + Shown(n.hwnd) + " | " + string.Join(",", p.ToArray()) + " | " + now + " | " + want); if (now == want || hour < 0 && now.StartsWith(want + " ")) return "date";
            }
            throw new Exception("DATE: đã gõ " + text + " nhưng ô đang hiện \"" + Shown(n.hwnd) + "\". Đọc lại ô này trước khi làm tiếp.");
        }
        static readonly bool Debug = Environment.GetEnvironmentVariable("NHD_SOI") == "1";
        static void Digits(Node n, string s) { foreach (char c in s) Win.Post(n.hwnd, 0x102, c, 1); Win.Flush(n.hwnd, s.Length); }
        static string Shown(IntPtr h) { var s = new StringBuilder(4000); IntPtr r; Win.GetText(h, 0x0D, (IntPtr)4000, s, 2, 1500, out r); return s.ToString(); }
        static string Flat(object o) { return Fold((o as string ?? "").Replace("\r", "").Trim('\n', ' ')); }
        /** Ô đang giữ đúng chữ vừa điền. */
        public static bool Full(object now, string value) { return now is string && Flat(now) == Flat(value); }
        /**
         * Chromium báo giá trị mới chậm hơn trang vài chục ms: đợi tới khi đọc lại đúng thứ vừa điền.
         * Quá nửa giây mà chưa đủ chữ thì xem ứng dụng còn đang xử lý hay đã nghỉ. Máy chậm thì trang có khi mất vài giây mới nhận hết hàng phím; tưởng chữ bị rơi rồi gõ lại là chữ chồng lên chữ.
         */
        public static object Settled(Node n, string value, uint pid)
        {
            object now = Now(n, value), seen = now; if (n.fw != "Chrome") return now; string want = Ui.Clean(value); Toil toil = null; double still = 0, most = Math.Min(90000, 30000 + value.Length * 100.0);
            // Lúc đầu đòi đúng cả dấu và chữ hoa: chữ cũ có khi chỉ khác chữ mới ở mỗi cái dấu.
            for (var sw = Stopwatch.StartNew(); now is string && Ui.Clean((string)now) != want && !(sw.ElapsedMilliseconds >= 500 && Full(now, value)) && sw.ElapsedMilliseconds < most; now = Now(n, value))
            {
                if (sw.ElapsedMilliseconds < 500) { Thread.Sleep(20); continue; }
                if (toil == null) toil = new Toil(pid); Thread.Sleep(200); double share = toil.Share(); if (!Equals(seen, now)) { seen = now; still = 0; continue; }
                // Nghỉ hẳn thì thôi sau 0,4 giây. Còn làm lai rai (ảnh động, đồng bộ) mà chữ không đổi thì 3 giây. Đang chạy hết sức thì đợi tiếp.
                still = share > 0.7 ? 0 : still + 200; if (still >= (share > 0.15 ? 3000 : 400)) break;
            }
            return now;
        }

        /** Trang web làm rơi chữ vừa gõ: ô ngày ra ngày khác, ô chữ thiếu một đoạn ở đầu, ở cuối, một dòng ở giữa, hoặc trống. */
        public static bool Lost(Node n, string how, string value, object now)
        {
            if (n.fw != "Chrome" || !(now is string)) return false; string a = Flat(now), b = Flat(value); if (how == "date") return a != b; if (how != "type" || a.Length >= b.Length || !Within(a, b)) return false;
            // Hụt vài ký tự ở giữa là ứng dụng đổi ":)" thành hình, không phải rơi chữ.
            if (a.Length + 4 > b.Length && !b.EndsWith(a, StringComparison.Ordinal) && !b.StartsWith(a, StringComparison.Ordinal)) return false;
            // Dòng đầu đã vào ô rồi biến mất thì không gõ lại: có khi nó đã được gửi đi, gõ lại là gửi hai lần.
            var left = Rows((string)now); var want = Rows(value); if (want.Count > 1 && (left.Count == 0 ? landed : Gone(left, want) || !Within(left[0], want[0]))) throw new Exception("UNSURE: các dòng đầu không còn trong ô, có thể ứng dụng này coi xuống dòng là gửi và đã gửi chúng. Đọc lại màn hình trước khi làm tiếp, đừng điền lại.");
            return true;
        }
        /** a là b bị rơi mất vài chữ, thứ tự còn nguyên. */
        static bool Within(string a, string b) { int at = 0; for (int i = 0; i < b.Length && at < a.Length; i++) if (a[at] == b[i]) at++; return at == a.Length; }
        static List<string> Rows(string s) { var rows = new List<string>(); foreach (string x in (s ?? "").Replace("\r", "\n").Split('\n')) if (Fold(x) != "") rows.Add(Fold(x)); return rows; }
        /** Trong ô còn đúng những dòng cuối của chữ vừa gõ: các dòng đầu đã đi đâu mất ngay chỗ xuống dòng. */
        static bool Gone(List<string> a, List<string> b)
        {
            if (a.Count >= b.Count) return false;
            for (int i = 0; i < a.Count; i++) if (a[i] != b[b.Count - a.Count + i]) return false; return true;
        }

        public static string Set(Node n, string value, IntPtr main, Snap from = null)
        {
            if (n.pwd) throw new Exception("CREDENTIAL_BLOCKED: ô mật khẩu chỉ người dùng tự nhập.");
            n = Reach(n, main, from); string cls = n.hwnd == IntPtr.Zero ? "" : Win.Class(n.hwnd);
            if (n.canToggle || n.type == 50013)
            {
                bool on = Regex.IsMatch(Fold(value), "^(true|on|checked|yes|1|bat|co)$"); if (!on && !Regex.IsMatch(Fold(value), "^(false|off|unchecked|no|0|tat|khong)$")) throw new Exception("SWITCH: đây là ô bật tắt, chỉ nhận true hoặc false.");
                if (n.type == 50013 && !n.canToggle) { if (!on) throw new Exception("SWITCH: nút tròn không tắt được, hãy chọn nút khác trong nhóm."); if (!n.selected) Click(n, "", main); return "select"; }
                for (int i = 0; i < 3 && (Ui.Fresh(n).toggle == 1) != on; i++) { Click(n, "", main); Thread.Sleep(30); } return "toggle";
            }
            if (cls.IndexOf("SysDateTimePick32", StringComparison.OrdinalIgnoreCase) >= 0) return Date(n, value);
            if (WebDate(n, value)) return "date";
            if (WpfDate(n)) { Focus(n); Ui.Pattern<IValue>(n, 10002).SetValue(Day(value).ToString("yyyy-MM-dd")); return "date"; }
            if (n.type == 50003 || n.type == 50008) return Choose(n, value, main);
            if (n.Track)
            {
                int at; long lo = Win.Send(n.hwnd, 0x401, 0, 0), hi = Win.Send(n.hwnd, 0x402, 0, 0); if (!int.TryParse(value, out at) || at < lo || at > hi) throw new Exception("NUMBER: thanh trượt này nhận số nguyên từ " + lo + " đến " + hi + ".");
                Win.Send(n.hwnd, 0x405, 1, at); IntPtr up = Win.GetParent(n.hwnd); uint m = (Win.GetWindowLongW(n.hwnd, -16) & 2) != 0 ? 0x115u : 0x114u; Win.Post(up, m, at << 16 | 4, n.hwnd.ToInt32()); Win.Post(up, m, 8, n.hwnd.ToInt32()); Win.Flush(up, 2); return "track";
            }
            // Thanh trượt trên trang web cũng nhận là có giá trị chữ, mà gõ chữ vào thì nó không đổi.
            if (n.canRange && (n.type == 50015 || !(n.canValue && !n.ro)) && !IsEdit(n)) { double d; if (!double.TryParse(value, NumberStyles.Any, CultureInfo.InvariantCulture, out d)) throw new Exception("NUMBER: ô này cần một số."); Ui.Pattern<IRange>(n, 10003).SetValue(d); return "range"; }
            return Text(n, value, main);
        }
        /** Trong ô chỉ có lời nhắc của trang. Đúng chữ vừa điền thì không phải: có ứng dụng đổi "@Người nhận" thành một thẻ không sửa được. */
        static bool Reminds(string hint, string all, string wanted) { return hint != "" && hint == Ui.Clean(all.Replace("\ufffc", "")) && (Flat(wanted) == "" || !Flat(wanted).Contains(Flat(hint)) && !Flat(hint).Contains(Flat(wanted))); }
        /** Giá trị ô đang giữ, đọc sau khi điền. */
        public static object Now(Node n, string wanted = "")
        {
            Node x; try { x = Ui.Fresh(n); } catch { return null; }
            if (x.canToggle) return x.toggle == 1; if (x.type == 50013) return x.selected; var cells = Cells(x); if (cells.Count > 1) return WebIso(cells);
            string cls = x.hwnd == IntPtr.Zero ? "" : Win.Class(x.hwnd);
            if (x.hwnd != IntPtr.Zero && (IsEdit(x) || cls.IndexOf("SysDateTimePick32", StringComparison.OrdinalIgnoreCase) >= 0)) { long len = Win.Send(x.hwnd, 0x0E, 0, 0); var s = new StringBuilder((int)Math.Min(len, 2000000) + 2); IntPtr r; Win.GetText(x.hwnd, 0x0D, (IntPtr)s.Capacity, s, 2, 3000, out r); return s.ToString(); }
            if (x.rich) { string s = x.asleep ? "" : Ui.AllText(x, 2000000), t; if (x.asleep || s != "" && s.Length < 300) { var under = Ui.Below(x); if (Ui.Blank(under, 0, out t)) return ""; if (x.asleep) return t; if (Reminds(Ui.Hint(under, 0), s, wanted)) return ""; } return s; }
            if (x.canText && x.type == 50030) return Ui.AllText(x, 2000000);
            uint owner; IntPtr edit = x.hwnd == IntPtr.Zero ? IntPtr.Zero : Top.ChildOf(x.hwnd, "Edit", out owner); if (edit != IntPtr.Zero) return Shown(edit);
            if (x.canValue) return x.value; if (x.canRange) return x.range;
            foreach (var c in Options(x)) if (c.selected) return c.name;
            return x.value;
        }

        // ---- Phím ----
        static readonly Dictionary<string, int> Keys = new Dictionary<string, int> { { "ENTER", 13 }, { "ESC", 27 }, { "ESCAPE", 27 }, { "TAB", 9 }, { "SPACE", 32 }, { "BACKSPACE", 8 }, { "DELETE", 46 }, { "DEL", 46 }, { "INSERT", 45 }, { "HOME", 36 }, { "END", 35 }, { "PAGEUP", 33 }, { "PAGEDOWN", 34 }, { "LEFT", 37 }, { "UP", 38 }, { "RIGHT", 39 }, { "DOWN", 40 } };
        static void Key(IntPtr h, int vk)
        {
            int scan = (int)Win.MapVirtualKeyW((uint)vk, 0), ext = vk >= 33 && vk <= 46 ? 1 << 24 : 0;
            Win.Post(h, 0x100, vk, 1 | scan << 16 | ext); Win.Post(h, 0x101, vk, unchecked((int)0xC0000001) | scan << 16 | ext);
        }
        public static void Chord(IntPtr h, string text)
        {
            bool ctrl = false, shift = false, alt = false; int vk = 0;
            foreach (var raw in text.Split('+'))
            {
                string k = raw.Trim().ToUpperInvariant(); int f;
                if (k == "CTRL" || k == "CONTROL") ctrl = true; else if (k == "SHIFT") shift = true; else if (k == "ALT") alt = true;
                else if (Keys.TryGetValue(k, out f)) vk = f; else if (k.Length > 1 && k[0] == 'F' && int.TryParse(k.Substring(1), out f) && f >= 1 && f <= 24) vk = 111 + f; else if (k.Length == 1) vk = Win.VkKeyScanW(char.ToLowerInvariant(k[0])) & 0xff; else throw new Exception("KEY: không biết phím \"" + raw + "\". Ví dụ: CTRL+S, ENTER, F5, SHIFT+TAB.");
            }
            if (vk == 0) throw new Exception("KEY: thiếu phím chính trong \"" + text + "\".");
            if (alt && vk == 115 || alt && ctrl) throw new Exception("KEY: phím này không gửi được; đóng cửa sổ bằng close().");
            if (!ctrl && !shift && !alt) { Key(h, vk); Win.Flush(h, 2); return; }
            uint pid, them = Win.GetWindowThreadProcessId(h, out pid), me = Win.GetCurrentThreadId(); if (!Win.AttachThreadInput(me, them, true)) throw new Exception("KEY: ứng dụng không cho gửi phím tắt, có thể đang chạy quyền quản trị.");
            // Người dùng vừa gõ ở cửa sổ khác thì Windows còn nợ hàng đợi này một lần cập nhật phím, và lần đó xóa mất CTRL ta sắp đặt: hỏi một câu để nó cập nhật xong trước.
            Win.GetKeyState(0x11); bool? ready = Win.Drain(h, 20000); if (ready == false) { Win.AttachThreadInput(me, them, false); throw new Exception("BUSY: ứng dụng đang bận, 20 giây chưa nhận phím. Chưa gửi gì."); }
            if (ready == null) { Win.Post(h, 0, 0, 0); Win.Flush(h, 2); } var old = new byte[256]; Win.GetKeyboardState(old); bool lost, late = false;
            try
            {
                var s = (byte[])old.Clone(); s[0x10] = s[0xA0] = (byte)(shift ? 0x80 : 0); s[0x11] = s[0xA2] = (byte)(ctrl ? 0x80 : 0); s[0x12] = s[0xA4] = (byte)(alt ? 0x80 : 0); Win.SetKeyboardState(s);
                int scan = (int)Win.MapVirtualKeyW((uint)vk, 0), ext = vk >= 33 && vk <= 46 ? 1 << 24 : 0; uint down = alt ? 0x104u : 0x100u, up = alt ? 0x105u : 0x101u; int a = alt ? 1 << 29 : 0;
                Win.Post(h, down, vk, 1 | scan << 16 | ext | a);
                // Nhả CTRL trước khi ứng dụng kịp lấy phím thì CTRL+S thành chữ "s" gõ vào ô.
                if (ready == null) Win.Flush(h); else late = Win.Drain(h, 20000) == false && Win.IsWindow(h); var now = new byte[256]; Win.GetKeyboardState(now); lost = ctrl && now[0x11] < 0x80 || shift && now[0x10] < 0x80 || alt && now[0x12] < 0x80; Win.Post(h, up, vk, unchecked((int)0xC0000001) | scan << 16 | ext | a); Win.Flush(h);
            }
            finally { Win.SetKeyboardState(old); Win.AttachThreadInput(me, them, false); }
            if (late) throw new Exception("UNSURE: ứng dụng bận hơn 20 giây nên không chắc đã nhận đủ " + text + ". Đọc lại cửa sổ trước khi gửi nữa.");
            if (lost) throw new Exception("UNSURE: người dùng bấm phím đúng lúc gửi " + text + ", không chắc ứng dụng nhận đủ. Đọc lại cửa sổ trước khi gửi nữa.");
        }
        /** Cửa sổ con đang giữ con trỏ gõ trong luồng của ứng dụng, không có thì cửa sổ chính. */
        public static IntPtr Target(Node n) { return n.hwnd != IntPtr.Zero && n.fw != "Chrome" ? n.hwnd : TargetOf(n.host != IntPtr.Zero ? n.host : n.top); }
        public static IntPtr TargetOf(IntPtr h)
        {
            uint pid, th = Win.GetWindowThreadProcessId(h, out pid); var g = new Win.GUITHREAD(); g.size = Marshal.SizeOf(typeof(Win.GUITHREAD));
            return Win.GetGUIThreadInfo(th, ref g) && g.focus != IntPtr.Zero && Win.GetAncestor(g.focus, 2) == Win.GetAncestor(h, 2) ? g.focus : h;
        }

        /**
         * Trang web ở điểm này không nhận nấc lăn chuột. Chromium hỏi Windows cửa sổ nào đang nằm ở đó: là của ứng dụng khác thì nó vứt nấc lăn đi, có khi còn chuyển sang chính cửa sổ kia
         * (RerouteMouseWheel, ui/base/win/mouse_wheel_util.cc). Cửa sổ đang nâng trong suốt cũng vậy, vì chuột đi xuyên qua nó.
         */
        public static bool Buried(IntPtr top, int x, int y) { var p = new POINT(); p.x = x; p.y = y; return Win.Class(Deepest(top, x, y)).StartsWith("Chrome_") && Win.GetAncestor(Win.WindowFromPoint(p), 2) != Win.GetAncestor(top, 2); }
        /**
         * Khung của trang web sẽ chạy nếu lăn chuột ở điểm ấy: đi từ thứ nằm trên cùng ở đó ra ngoài, khung đã hết đường theo hướng này thì nhường khung bao nó. Không có khung nào thì null.
         * Khung bé bằng một dòng chữ, hay chỉ thừa vài điểm ảnh, là khung để cắt chữ: lăn chuột thật cũng không cuộn nó.
         */
        public static Node Roller(IntPtr main, int x, int y, int dy, out Snap from)
        {
            Node top = null, end = null; from = Ui.Look(main);
            foreach (var n in from.nodes) { if (n.pane < 0 || !n.Seen || x < n.r.left || x >= n.r.right || y < n.r.top || y >= n.r.bottom) continue; var r = Shown(n, from); if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) top = n; }
            for (var n = top; n != null; n = n.parent < 0 ? null : from.nodes[n.parent])
            {
                var roll = n.canScroll && n.fw == "Chrome" && n.H >= 60 ? Ui.Pattern<IScroll>(n, 10004) : null; if (roll == null || Range(n, roll, from) < 24) continue;
                double spot = roll.get_CurrentVerticalScrollPercent(); if (dy < 0 ? spot > 0.05 : spot < 99.95) return n; if (end == null) end = n;
            }
            return end;
        }
        public static void Wheel(IntPtr top, int x, int y, int delta)
        {
            // Bản đồ, bảng vẽ: chỗ này chỉ nghe nấc lăn chứ không có khung nào để cuộn thẳng. Cho cửa sổ nằm trên cùng, trong suốt, vừa đủ để trang nhận.
            using (Buried(top, x, y) ? Lift.Solid(Win.GetAncestor(top, 2)) : null)
            {
                if (Buried(top, x, y)) throw new Exception("HIDDEN: chỗ này đang bị cửa sổ khác che nên trang không nhận nấc lăn chuột. Chưa cuộn gì. Thử phím PAGEDOWN, hoặc nút phóng to, thu nhỏ của trang.");
                IntPtr h = Deepest(top, x, y); int at = y << 16 | x & 0xffff; int left = delta; while (left != 0) { int d = Math.Max(-120, Math.Min(120, left)); Win.Post(h, 0x20A, d << 16, at); left -= d; } Win.Flush(h, 1 + Math.Abs(delta) / 120);
            }
        }

        // ---- Thanh menu cổ điển: gọi thẳng lệnh, menu không bung ra ----
        static string Label(string s) { int t = s.IndexOf('\t'); return Ui.Clean((t >= 0 ? s.Substring(0, t) : s).Replace("&", "")).TrimEnd('.', '…', ' '); }
        public static bool Menu(IntPtr h, string[] path)
        {
            IntPtr m = Win.GetMenu(h); if (m == IntPtr.Zero) return false;
            for (int k = 0; k < path.Length; k++)
            {
                var names = new List<string>(); int n = Win.GetMenuItemCount(m); for (int i = 0; i < n; i++) { var s = new StringBuilder(300); Win.GetMenuStringW(m, (uint)i, s, 300, 0x400); names.Add(Label(s.ToString())); }
                int at; try { at = Pick(names, Label(path[k]), "menu"); } catch { if (k == 0) return false; throw; }
                IntPtr sub = Win.GetSubMenu(m, at);
                if (k == path.Length - 1)
                {
                    if (sub != IntPtr.Zero) throw new Exception("MENU: \"" + path[k] + "\" là một nhóm, ghi thêm mục bên trong.");
                    if ((Win.GetMenuState(m, (uint)at, 0x400) & 3) != 0) throw new Exception("MENU: mục \"" + path[k] + "\" đang mờ, chưa dùng được.");
                    Win.Post(h, 0x111, (int)Win.GetMenuItemID(m, at), 0); return true;
                }
                if (sub == IntPtr.Zero) throw new Exception("MENU: \"" + path[k] + "\" không có mục con."); IntPtr r; Win.SendMessageTimeoutW(h, 0x117, sub, (IntPtr)at, 2, 2000, out r); m = sub;
            }
            return false;
        }
    }

    /** Bộ nhận chữ của Windows, gọi qua desktop-ocr.cs. */
    public static class Eyes
    {
        public static string Source = ""; static Func<byte[], int, int, int, List<object[]>> read; static readonly object gate = new object();
        public static Func<byte[], int, int, int, List<object[]>> Reader()
        {
            lock (gate)
            {
                if (read != null) return read; string net = RuntimeEnvironment.GetRuntimeDirectory(), meta = Path.Combine(Environment.SystemDirectory, "WinMetadata"); var p = new CompilerParameters { GenerateInMemory = true };
                p.ReferencedAssemblies.Add("System.dll"); p.ReferencedAssemblies.Add(Path.Combine(net, "System.Runtime.dll")); p.ReferencedAssemblies.Add(Path.Combine(net, "System.Runtime.WindowsRuntime.dll"));
                foreach (var n in new[] { "Foundation", "Globalization", "Graphics", "Media", "Storage" }) p.ReferencedAssemblies.Add(Path.Combine(meta, "Windows." + n + ".winmd"));
                using (var c = CodeDomProvider.CreateProvider("CSharp"))
                {
                    var r = c.CompileAssemblyFromSource(p, File.ReadAllText(Source, Encoding.UTF8)); if (r.Errors.HasErrors) throw new Exception("OCR: máy này không đọc được chữ trong hình (" + r.Errors[0].ErrorText + ").");
                    return read = (Func<byte[], int, int, int, List<object[]>>)Delegate.CreateDelegate(typeof(Func<byte[], int, int, int, List<object[]>>), r.CompiledAssembly.GetType("NhdPc.Ocr").GetMethod("Read"));
                }
            }
        }
    }

    /**
     * Chữ do ứng dụng tự vẽ, đọc từ hình của cửa sổ. Mỗi khung đọc hai lượt, cỡ vừa rồi cỡ lớn đảo màu: lượt này sót thì lượt kia thấy, phần
     * lệnh cho AI ghép hai lượt lại. Đo 25/12/2026 trên 650 nhãn: một lượt tìm đúng 83 đến 95% số nhãn, hai lượt 93 đến 96%, thêm lần đọc kỹ 95 đến 96%.
     * Mỗi cửa sổ nhớ lần đọc trước theo từng ô hình 16 điểm ảnh: cú bấm làm đổi một góc thì chỉ đọc lại góc đó, chữ ở chỗ khác giữ nguyên từng ký tự.
     */
    static class Sight
    {
        public const int Fine = 8; const int Tile = 16, Edge = 10; static readonly double[][] Zoom = { new[] { 2.0, 3.0 }, new[] { 3.0, 2.25 } };
        public sealed class Run { public Rectangle box; public readonly List<object[]> words = new List<object[]>(); }
        sealed class Seen { public string key; public uint[] tiles; public readonly List<Run>[] ways = { new List<Run>(), new List<Run>() }; }
        static readonly Dictionary<string, Seen> memory = new Dictionary<string, Seen>();

        /** Mỗi ô hình một con số. Ô ngoài các khung cần đọc thì không tính. */
        public static uint[] Sums(int[] px, int w, int h, List<Rectangle> parts)
        {
            int cols = (w + Tile - 1) / Tile; var sums = new uint[cols * ((h + Tile - 1) / Tile)]; for (int i = 0; i < sums.Length; i++) sums[i] = 2166136261;
            foreach (var p in parts) for (int y = p.Top; y < p.Bottom; y++) { int line = y * w, row = y / Tile * cols; for (int x = p.Left; x < p.Right; x++) { int t = row + x / Tile; sums[t] = unchecked((sums[t] ^ (uint)(px[line + x] & 0xFFFFFF)) * 16777619); } }
            return sums;
        }
        static int[] Pixels(Bitmap full) { var px = new int[full.Width * full.Height]; var bits = full.LockBits(new Rectangle(0, 0, full.Width, full.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb); try { Marshal.Copy(bits.Scan0, px, 0, px.Length); } finally { full.UnlockBits(bits); } return px; }
        /** Mỗi ô nhỏ (Fine) hai con số: số đầu khác thì hình có khác, số sau là màu trung bình, kèm dấu ở byte trên cùng cho ô chỉ có một màu. */
        static uint[] Marks(int[] px, int w, int h)
        {
            int cols = (w + Fine - 1) / Fine, rows = (h + Fine - 1) / Fine; var marks = new uint[2 * cols * rows];
            for (int row = 0; row < rows; row++) for (int col = 0; col < cols; col++)
            {
                int l = col * Fine, r = Math.Min(w, l + Fine), d = Math.Min(h, (row + 1) * Fine), first = px[row * Fine * w + l] & 0xFFFFFF; uint sum = 2166136261; int red = 0, green = 0, blue = 0, n = 0; bool one = true;
                for (int y = row * Fine; y < d; y++) for (int i = y * w + l, end = y * w + r; i < end; i++) { int c = px[i] & 0xFFFFFF; sum = unchecked((sum ^ (uint)c) * 16777619); one &= c == first; red += c >> 16; green += c >> 8 & 255; blue += c & 255; n++; }
                int at = 2 * (row * cols + col); marks[at] = sum; marks[at + 1] = (one ? 1u << 24 : 0) | (uint)(red / n << 16 | green / n << 8 | blue / n);
            }
            return marks;
        }
        /** Hai ô khác nhau tới mức mắt thấy được. Chữ được vẽ mịn theo cách khác thì màu trung bình gần như giữ nguyên (đo được tới 9), còn ô một màu thì đổi chút ít cũng là nền vừa đổi. */
        public static bool Far(uint a, uint b)
        {
            int most = 0; for (int k = 0; k < 24; k += 8) most = Math.Max(most, Math.Abs((int)(a >> k & 255) - (int)(b >> k & 255))); return most > ((a & b) >> 24 != 0 ? 2 : 16);
        }
        /** Hình của cả cửa sổ, để so trước và sau một cú bấm. Chụp ở luồng riêng: ứng dụng đang bận thì bỏ, cú bấm không phải chờ. */
        public static uint[] Tiles(IntPtr main, out RECT all)
        {
            all = new RECT(); if (Win.Locked()) return null; uint[] got = null; var at = new RECT(); var eye = new Thread(delegate()
            {
                Worker.Dpi(); try { RECT r; using (var full = Shot.Whole(main, out r)) { var marks = Marks(Pixels(full), full.Width, full.Height); at = r; got = marks; } } catch (Exception) { }
            }) { IsBackground = true };
            eye.Start(); bool done = eye.Join(400); all = done ? at : new RECT(); return done ? got : null;
        }
        /** Gom những ô đã đổi thành từng cụm: hai ô cách nhau không quá một ô thì chung một cụm. */
        public static List<List<int>> Groups(bool[] open, int cols)
        {
            var list = new List<List<int>>(); int rows = open.Length / cols;
            for (int i = 0; i < open.Length; i++)
            {
                if (!open[i]) continue; open[i] = false; var part = new List<int> { i };
                for (int k = 0; k < part.Count; k++)
                {
                    int x = part[k] % cols, y = part[k] / cols;
                    for (int ny = Math.Max(0, y - 2); ny <= Math.Min(rows - 1, y + 2); ny++) for (int nx = Math.Max(0, x - 2); nx <= Math.Min(cols - 1, x + 2); nx++) if (open[ny * cols + nx]) { open[ny * cols + nx] = false; part.Add(ny * cols + nx); }
                }
                list.Add(part);
            }
            return list;
        }
        /** Khung bao quanh từng cụm ô đã đổi. */
        public static List<Rectangle> Changed(uint[] a, uint[] b, int cols)
        {
            var open = new bool[a.Length]; for (int i = 0; i < a.Length; i++) open[i] = a[i] != b[i];
            return Groups(open, cols).ConvertAll(delegate(List<int> part)
            {
                int left = int.MaxValue, top = int.MaxValue, right = 0, low = 0; foreach (int n in part) { int x = n % cols, y = n / cols; left = Math.Min(left, x); top = Math.Min(top, y); right = Math.Max(right, x + 1); low = Math.Max(low, y + 1); }
                return new Rectangle(left * Tile, top * Tile, (right - left) * Tile, (low - top) * Tile);
            });
        }
        /** Nới mỗi khung cho trọn những cụm chữ cũ mà nó chạm, rồi gộp các khung đè lên nhau: cắt ngang một dòng thì đọc sai cả dòng. */
        public static List<Rectangle> Grow(List<Rectangle> list, List<Run>[] ways, Rectangle frame)
        {
            for (bool more = true; more;)
            {
                more = false;
                for (int i = 0; i < list.Count; i++)
                {
                    foreach (var way in ways) foreach (var run in way) if (!list[i].Contains(run.box) && Rectangle.Inflate(list[i], 6, 3).IntersectsWith(run.box)) { list[i] = Rectangle.Union(list[i], run.box); more = true; }
                    for (int j = list.Count - 1; j > i; j--) if (Rectangle.Inflate(list[i], 6, 3).IntersectsWith(list[j])) { list[i] = Rectangle.Union(list[i], list[j]); list.RemoveAt(j); more = true; }
                }
            }
            for (int i = 0; i < list.Count; i++) list[i] = Rectangle.Intersect(Rectangle.Inflate(list[i], 2, 2), frame); return list;
        }
        /** Màu hay gặp nhất dọc bốn cạnh của khung: màu nền để tô viền. */
        static Color Back(int[] px, int w, Rectangle r)
        {
            var many = new Dictionary<int, int>(); int best = 0xFFFFFF, most = 0; Action<int, int> see = delegate(int x, int y) { int c = px[y * w + x] & 0xFFFFFF, n; many.TryGetValue(c, out n); many[c] = ++n; if (n > most) { most = n; best = c; } };
            for (int x = r.Left; x < r.Right; x++) { see(x, r.Top); see(x, r.Bottom - 1); } for (int y = r.Top; y < r.Bottom; y++) { see(r.Left, y); see(r.Right - 1, y); } return Color.FromArgb(unchecked((int)0xFF000000) | best);
        }
        /** Đọc một khung ở hai cỡ, cho hai lượt nhận chữ chạy cùng lúc. */
        static List<Run>[] Read(Bitmap full, int[] px, Rectangle part, List<Rectangle> parts, double unit, bool closer)
        {
            var raw = new byte[2][]; int[] w = new int[2], h = new int[2]; var k = new double[2]; var back = Back(px, full.Width, part);
            for (int n = 0; n < 2; n++)
            {
                k[n] = Math.Min(Math.Min(Zoom[closer ? 1 : 0][n] * unit, 9000.0 / (Math.Max(part.Width, part.Height) + 2 * Edge)), Math.Sqrt(24e6 / ((double)part.Width * part.Height)));
                w[n] = Math.Max(48, (int)((part.Width + 2 * Edge) * k[n])); h[n] = Math.Max(48, (int)((part.Height + 2 * Edge) * k[n])); raw[n] = new byte[w[n] * h[n] * 4];
                using (var o = new Bitmap(w[n], h[n], PixelFormat.Format32bppRgb))
                {
                    using (var g = Graphics.FromImage(o))
                    {
                        g.Clear(back); g.InterpolationMode = closer && n == 0 ? InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                        foreach (var p in parts) { var r = Rectangle.Intersect(p, part); if (r.Width > 0 && r.Height > 0) g.DrawImage(full, new RectangleF((float)((r.X - part.X + Edge) * k[n]), (float)((r.Y - part.Y + Edge) * k[n]), (float)(r.Width * k[n]), (float)(r.Height * k[n])), r, GraphicsUnit.Pixel); }
                    }
                    var bits = o.LockBits(new Rectangle(0, 0, w[n], h[n]), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb); try { Marshal.Copy(bits.Scan0, raw[n], 0, raw[n].Length); } finally { o.UnlockBits(bits); }
                }
            }
            for (int i = 0; i < raw[1].Length; i++) raw[1][i] = (byte)(255 - raw[1][i]);
            var read = Eyes.Reader(); var got = new List<Run>[2]; Parallel.For(0, 2, delegate(int n) { got[n] = Split(read(raw[n], w[n], h[n], n), k[n], part.X - Edge, part.Y - Edge); }); return got;
        }
        /** Hai nhãn cách xa nhau trên cùng một hàng là hai cụm chữ. */
        public static List<Run> Split(List<object[]> words, double k, int dx, int dy)
        {
            var list = new List<Run>(); int line = -1; double end = 0;
            foreach (var x in words)
            {
                double left = (double)x[2] / k, top = (double)x[3] / k, wide = (double)x[4] / k, high = (double)x[5] / k; var box = new Rectangle((int)left + dx, (int)top + dy, (int)Math.Ceiling(wide), (int)Math.Ceiling(high));
                if (list.Count == 0 || (int)x[0] != line || left - end > Math.Max(high, 10) * 1.2) list.Add(new Run { box = box }); var run = list[list.Count - 1];
                line = (int)x[0]; end = left + wide; run.box = Rectangle.Union(run.box, box); run.words.Add(new object[] { x[1], box.X, box.Y, box.Width, box.Height });
            }
            return list;
        }
        static List<object> Out(List<Run> list, int dx, int dy)
        {
            var all = new List<object>(); foreach (var run in list) { var words = new List<object>(); foreach (var x in run.words) words.Add(new object[] { x[0], (int)x[1] + dx, (int)x[2] + dy, x[3], x[4] }); all.Add(words); } return all;
        }
        /** boxes: những khung cần đọc, theo tọa độ màn hình; không có thì đọc cả cửa sổ. closer: đọc ở hai cỡ khác, cho nhãn mà lần đọc thường không thấy. */
        public static Dictionary<string, object> Words(IntPtr main, List<Rectangle> boxes, bool closer)
        {
            RECT all; uint x, y; double unit = Win.GetDpiForMonitor(Win.MonitorFromWindow(main, 2), 0, out x, out y) == 0 && x > 0 ? 96.0 / x : 1;
            using (var full = Shot.Whole(main, out all)) lock (memory)
                {
                    int w = full.Width, h = full.Height; var frame = new Rectangle(0, 0, w, h); var parts = new List<Rectangle>(); var key = new StringBuilder().Append(w).Append('x').Append(h);
                    foreach (var box in boxes) { var p = Rectangle.Intersect(new Rectangle(box.X - all.left, box.Y - all.top, box.Width, box.Height), frame); if (p.Width >= 8 && p.Height >= 8) { parts.Add(p); key.Append(p); } }
                    if (parts.Count == 0) { if (boxes.Count > 0) return new Dictionary<string, object> { { "words", new object[0] }, { "more", new object[0] }, { "sum", 0 } }; parts.Add(frame); }
                    var px = Pixels(full); var tiles = Sums(px, w, h, parts); Seen last; List<Rectangle> redo; string id = main + (closer ? "+" : ""); if (!memory.TryGetValue(id, out last) || last.key != key.ToString()) last = null;
                    var whole = parts[0]; long room = 0, part = 0; foreach (var p in parts) { whole = Rectangle.Union(whole, p); room += (long)p.Width * p.Height; }
                    redo = last == null ? null : Grow(Changed(last.tiles, tiles, (w + Tile - 1) / Tile), last.ways, whole); if (redo != null) foreach (var r in redo) part += (long)r.Width * r.Height;
                    if (redo == null || redo.Count > 8 || part > room * 0.6) { last = new Seen { key = key.ToString() }; redo = new List<Rectangle> { whole }; }
                    foreach (var r in redo) { for (int n = 0; n < 2; n++) last.ways[n].RemoveAll(delegate(Run run) { return r.IntersectsWith(run.box); }); var got = Read(full, px, r, parts, unit, closer); for (int n = 0; n < 2; n++) last.ways[n].AddRange(got[n]); }
                    last.tiles = tiles; if (memory.Count > 20) memory.Clear(); memory[id] = last;
                    uint sum = 2166136261; foreach (var t in tiles) sum = unchecked((sum ^ t) * 16777619); return new Dictionary<string, object> { { "words", Out(last.ways[0], all.left, all.top) }, { "more", Out(last.ways[1], all.left, all.top) }, { "sum", sum }, { "read", redo.Count } };
                }
        }
    }

    static class Shot
    {
        /** Ứng dụng cũ không biết màn hình đang phóng to thì Windows kéo giãn nó khi hiện, còn ảnh chụp vẫn ra cỡ chưa kéo: tỷ lệ giữa hai cỡ ấy. */
        static double Drawn(IntPtr h) { uint own = Win.GetDpiForWindow(h), x, y; return own == 0 || Win.GetDpiForMonitor(Win.MonitorFromWindow(h, 2), 0, out x, out y) != 0 || x == 0 ? 1 : (double)own / x; }
        /** Chụp cửa sổ cùng hộp thoại của nó, kể cả khi đang bị cửa sổ khác che. */
        public static Bitmap Whole(IntPtr main, out RECT all)
        {
            var tops = Top.Group(main); all = new RECT(); bool first = true;
            foreach (var t in tops) { if (t.iconic) continue; if (first) { all = t.r; first = false; } else { all.left = Math.Min(all.left, t.r.left); all.top = Math.Min(all.top, t.r.top); all.right = Math.Max(all.right, t.r.right); all.bottom = Math.Max(all.bottom, t.r.bottom); } }
            if (first) throw new Exception("HIDDEN: cửa sổ đang thu nhỏ, chưa chụp được.");
            var full = new Bitmap(all.right - all.left, all.bottom - all.top, PixelFormat.Format32bppRgb);
            using (var g = Graphics.FromImage(full))
            {
                g.Clear(Color.FromArgb(240, 240, 240));
                for (int i = tops.Count - 1; i >= 0; i--)
                {
                    var t = tops[i]; if (t.iconic) continue;
                    double f = Drawn(t.h); int tw = t.r.right - t.r.left, th = t.r.bottom - t.r.top;
                    using (var b = new Bitmap(Math.Max(1, (int)Math.Round(tw * f)), Math.Max(1, (int)Math.Round(th * f)), PixelFormat.Format32bppRgb))
                    {
                        using (var q = Graphics.FromImage(b)) { IntPtr dc = q.GetHdc(); try { Win.PrintWindow(t.h, dc, 2); } finally { q.ReleaseHdc(dc); } }
                        if (b.Width == tw && b.Height == th) g.DrawImageUnscaled(b, t.r.left - all.left, t.r.top - all.top);
                        else { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(b, new Rectangle(t.r.left - all.left, t.r.top - all.top, tw, th), new Rectangle(0, 0, b.Width, b.Height), GraphicsUnit.Pixel); }
                    }
                }
            }
            return full;
        }
        public static Dictionary<string, object> Take(IntPtr main, int max, int grid, int[] crop)
        {
            RECT all; using (var full = Whole(main, out all))
            {
                var part = crop == null ? new Rectangle(0, 0, full.Width, full.Height) : Rectangle.Intersect(new Rectangle(crop[0], crop[1], crop[2], crop[3]), new Rectangle(0, 0, full.Width, full.Height));
                if (part.Width < 1 || part.Height < 1) throw new Exception("CROP: phần cần chụp nằm ngoài cửa sổ.");
                double k = Math.Min(crop == null ? 1.0 : 3.0, (double)max / Math.Max(part.Width, part.Height)); int w = Math.Max(1, (int)(part.Width * k)), h = Math.Max(1, (int)(part.Height * k));
                using (var o = new Bitmap(w, h, PixelFormat.Format24bppRgb))
                {
                    using (var g = Graphics.FromImage(o))
                    {
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(full, new Rectangle(0, 0, w, h), part, GraphicsUnit.Pixel);
                        if (grid > 0) using (var pen = new Pen(Color.FromArgb(110, 255, 0, 0))) using (var f = new Font("Segoe UI", 8)) using (var br = new SolidBrush(Color.Red))
                                {
                                    for (int x = grid; x < w; x += grid) { g.DrawLine(pen, x, 0, x, h); g.DrawString(x.ToString(), f, br, x + 1, 0); }
                                    for (int y = grid; y < h; y += grid) { g.DrawLine(pen, 0, y, w, y); g.DrawString(y.ToString(), f, br, 0, y + 1); }
                                }
                    }
                    using (var ms = new MemoryStream())
                    {
                        ImageCodecInfo jpg = null; foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpg = c;
                        var p = new EncoderParameters(1); p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L); o.Save(ms, jpg, p);
                        return new Dictionary<string, object> { { "data", Convert.ToBase64String(ms.ToArray()) }, { "mime", "image/jpeg" }, { "width", w }, { "height", h }, { "scale", k }, { "left", all.left + part.X }, { "top", all.top + part.Y } };
                    }
                }
            }
        }
    }

    /** Mở ứng dụng cài từ Microsoft Store và cho biết đúng tiến trình của nó, kể cả khi chương trình thật nằm ngoài thư mục WindowsApps (Photos chạy bằng OneDrive.App). */
    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class AppStarter { }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D")] interface IAppStarter
    {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string args, int options, out uint pid);
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")] interface IShellLink
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max, IntPtr data, uint flags); void s1(); void s2(); void s3(); void s4();
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max); void s5(); void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int max);
    }

    /**
     * Excel và Word cho phép đọc, sửa thẳng tài liệu đang mở qua mô hình đối tượng của chính chúng, lấy từ mã cửa sổ nên luôn đúng tài liệu ấy.
     * Excel thì bắt buộc phải đi lối này: UI Automation nhận lệnh ghi vào ô, đọc lại cũng thấy số mới, mà bảng tính không hề đổi, lưu ra tệp cũng
     * không có (đo 25/12/2026).
     */
    static class Office
    {
        [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid iid, [MarshalAs(UnmanagedType.IDispatch)] out object o);
        static readonly CultureInfo En = new CultureInfo("en-US");
        static readonly Dictionary<int, string> Wrong = new Dictionary<int, string> { { -2146826281, "#DIV/0!" }, { -2146826246, "#N/A" }, { -2146826259, "#NAME?" }, { -2146826288, "#NULL!" }, { -2146826252, "#NUM!" }, { -2146826265, "#REF!" }, { -2146826273, "#VALUE!" } };

        /** Người dùng đang sửa dở một ô hay đang mở hộp thoại thì Excel, Word từ chối mọi lời gọi: thử lại một lúc rồi nói rõ. */
        static object Call(object o, BindingFlags kind, string name, object[] args)
        {
            for (var sw = Stopwatch.StartNew(); ; Thread.Sleep(60))
                try { return o.GetType().InvokeMember(name, kind, null, o, args, En); }
                catch (Exception x)
                {
                    var c = (x is TargetInvocationException ? x.InnerException : x) as COMException; if (c == null) throw x.InnerException ?? x; uint code = (uint)c.ErrorCode;
                    if (code != 0x80010001 && code != 0x8001010A && code != 0x800AC472) throw c;
                    if (sw.ElapsedMilliseconds > 4000) throw new Exception("BUSY: ứng dụng đang ở giữa một thao tác (sửa dở một ô, hay đang mở hộp thoại) nên chưa nhận lệnh. Chưa ghi gì.");
                }
        }
        static object Get(object o, string name, params object[] args) { return Call(o, BindingFlags.GetProperty, name, args); }
        static void Set(object o, string name, object value) { Call(o, BindingFlags.SetProperty, name, new[] { value }); }
        static object Do(object o, string name, params object[] args) { return Call(o, BindingFlags.InvokeMethod, name, args); }
        static int Num(object v) { return Convert.ToInt32(v, CultureInfo.InvariantCulture); }

        /** Đếm số lần đã xin đối tượng của Excel, Word, để biết lệnh nào xong thì phải buông. */
        static int asked; public static int Asked { get { return Thread.VolatileRead(ref asked); } }
        /** Buông hết đối tượng của Excel, Word. Còn giữ dù chỉ một cái thì cửa sổ đóng rồi mà tiến trình vẫn nằm lại, không cửa sổ, và lần mở tệp sau, kể cả do người dùng bấm, phải chờ gần 40 giây. */
        public static void Free() { GC.Collect(); }

        static object Native(IntPtr main, string cls, string what)
        {
            // Cửa sổ vừa bung ra hay đang chuyển từ chỉ xem sang sửa thì phần tài liệu hiện sau khung một lúc.
            IntPtr pane = IntPtr.Zero;
            for (var sw = Stopwatch.StartNew(); pane == IntPtr.Zero; Thread.Sleep(60))
            {
                Win.EnumChildWindows(main, delegate(IntPtr h, IntPtr l) { if (Win.Class(h) != cls || !Win.IsWindowVisible(h)) return true; pane = h; return false; }, IntPtr.Zero); if (pane != IntPtr.Zero) break;
                if (!Win.IsWindow(main) || !Win.IsWindowVisible(main)) throw new Exception("GONE: cửa sổ này đã đóng."); if (sw.ElapsedMilliseconds > 1500 || !Win.IsWindowEnabled(main)) throw new Exception("OFFICE: cửa sổ này không có " + what + " nào đang mở.");
            }
            Interlocked.Increment(ref asked); object o = null; var dispatch = new Guid("00020400-0000-0000-C000-000000000046"); if (AccessibleObjectFromWindow(pane, 0xFFFFFFF0, ref dispatch, out o) == 0 && o != null) return o;
            throw View(what);
        }
        static Exception View(string what) { return new Exception("OFFICE: " + what + " này đang mở ở chế độ chỉ xem (Protected View). Cần sửa thì w.click('Enable Editing') trước."); }
        /** Ở chế độ chỉ xem thì cửa sổ là một loại khác: vẫn đọc được trang tính qua sổ của nó, chỉ không ghi, không chọn ô được. */
        static object Active(IntPtr main, out object win, bool read = false)
        {
            win = Native(main, "EXCEL7", "bảng tính"); try { return Get(win, "ActiveSheet"); } catch (COMException x) { if ((uint)x.ErrorCode != 0x80020006) throw; }
            if (!read) throw View("bảng tính"); return Get(Get(win, "Workbook"), "ActiveSheet");
        }
        static object Document(IntPtr main) { object win = Native(main, "_WwG", "văn bản"); try { return Get(win, "Document"); } catch (COMException x) { if ((uint)x.ErrorCode != 0x80020006) throw; } throw View("văn bản"); }
        /** Đường dẫn của tệp đang mở trong cửa sổ Excel, Word này; "" khi không phải Excel, Word hay lúc này không hỏi được. */
        public static string File(Top t)
        {
            object win; try { return t.cls == "XLMAIN" ? (string)Get(Get(Active(t.h, out win, true), "Parent"), "FullName") : t.cls == "OpusApp" ? (string)Get(Document(t.h), "FullName") : ""; } catch (Exception) { return ""; }
        }
        /**
         * Sau CTRL+S: chờ tài liệu tự nhận là đã lưu. Phím bị bỏ qua (con trỏ ở ngăn khác, ứng dụng vừa bận) thì lưu bằng lệnh của chính nó, kẻo tưởng đã lưu mà mất.
         * null: không phải tài liệu Excel, Word đã có tệp, hay cửa sổ đang hỏi lại điều gì; khi đó đọc cửa sổ là rõ.
         */
        public static object Save(IntPtr main)
        {
            string cls = Win.Class(main); if (cls != "XLMAIN" && cls != "OpusApp") return null;
            try
            {
                object win, doc = cls == "XLMAIN" ? Get(Active(main, out win), "Parent") : Document(main); if ((string)Get(doc, "Path") == "" || (bool)Get(doc, "ReadOnly")) return null;
                for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < 1500; Thread.Sleep(60))
                {
                    if (!Win.IsWindowEnabled(main)) return null;
                    if ((bool)Get(doc, "Saved")) { for (; cls == "OpusApp" && sw.ElapsedMilliseconds < 8000 && Num(Get(Get(doc, "Application"), "BackgroundSavingStatus")) > 0; Thread.Sleep(60)) { } return true; }
                }
                if (!Regex.IsMatch((string)Get(doc, "FullName"), @"\.(xls[xmb]|doc[xm])$", RegexOptions.IgnoreCase)) return false;
                Do(doc, "Save"); return true;
            }
            catch (Exception) { return null; }
        }
        static object Named(object sheet, string name)
        {
            var all = new List<string>(); foreach (object s in (IEnumerable)Get(Get(sheet, "Parent"), "Worksheets")) { string n = (string)Get(s, "Name"); if (string.Equals(n, name, StringComparison.CurrentCultureIgnoreCase)) return s; all.Add(n); }
            throw new Exception("không có trang tính \"" + name + "\". Đang có: " + string.Join(" | ", all) + ".");
        }
        static object Range(object sheet, string at)
        {
            try { return Get(sheet, "Range", at); } catch (COMException) { throw new Exception("\"" + at + "\" không phải địa chỉ ô. Viết như B2, B2:D10 hoặc 'Tên trang'!B2."); }
        }
        static object Plain(object v)
        {
            if (v is int) { string bad; return Wrong.TryGetValue((int)v, out bad) ? (object)bad : v; } if (v is decimal) return (double)(decimal)v; if (!(v is DateTime)) return v;
            var d = (DateTime)v; return d.ToString(d.Date == new DateTime(1899, 12, 30) ? "HH:mm" : d.TimeOfDay == TimeSpan.Zero ? "dd/MM/yyyy" : "dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture);
        }
        /** Một ô thì Excel trả thẳng giá trị, nhiều ô thì trả một bảng đánh số từ 1. */
        static object[,] Table(object v) { var a = v as object[,]; if (a != null) return a; var one = (object[,])Array.CreateInstance(typeof(object), new[] { 1, 1 }, new[] { 1, 1 }); one[1, 1] = v; return one; }
        static string Address(object range) { return (string)Get(range, "Address", false, false); }

        /** Cả trang tính: giá trị thật của từng ô, công thức giống nhau trong một cột thì gộp lại. */
        public static Dictionary<string, object> Sheet(IntPtr main, string name, int rows)
        {
            object win, sheet = Active(main, out win, true), book = Get(sheet, "Parent"); string front = (string)Get(sheet, "Name"); var names = new List<object>(); foreach (object s in (IEnumerable)Get(book, "Worksheets")) names.Add(Get(s, "Name"));
            if (name != "") sheet = Named(sheet, name); else if (!names.Contains(front)) throw new Exception("OFFICE: trang đang mở là biểu đồ, không phải bảng tính. Trang tính đang có: " + string.Join(" | ", names) + ".");
            object area = Get(sheet, "UsedRange"); int high = Num(Get(Get(area, "Rows"), "Count")), wide = Num(Get(Get(area, "Columns"), "Count")), broad = Math.Min(wide, 200), take = Math.Max(1, Math.Min(Math.Min(high, rows), 60000 / broad));
            object part = Get(area, "Resize", take, broad); var values = Table(Get(part, "Value")); var cells = new List<object>();
            for (int r = 1; r <= take; r++) { var row = new List<object>(); for (int c = 1; c <= broad; c++) row.Add(Plain(values[r, c])); cells.Add(row); }
            var formulas = new Dictionary<string, object>();
            if (!false.Equals(Get(part, "HasFormula")))
            {
                var shown = Table(Get(part, "Formula")); var same = Table(Get(part, "FormulaR1C1")); int top = Num(Get(part, "Row")), left = Num(Get(part, "Column"));
                for (int c = 1; c <= broad && formulas.Count < 60; c++) for (int r = 1; r <= take && formulas.Count < 60; r++)
                {
                    string f = shown[r, c] as string; if (f == null || f.Length < 2 || f[0] != '=') continue; int to = r; while (to < take && Equals(same[to + 1, c], same[r, c])) to++;
                    string col = Letters(left + c - 1); formulas[col + (top + r - 1) + (to > r ? ":" + col + (top + to - 1) : "")] = f; r = to;
                }
            }
            var d = new Dictionary<string, object> { { "book", Get(book, "Name") }, { "sheet", Get(sheet, "Name") }, { "sheets", names }, { "used", Address(area) }, { "at", new[] { Num(Get(area, "Row")), Num(Get(area, "Column")) } }, { "rows", high }, { "columns", wide }, { "cells", cells }, { "formulas", formulas } };
            if ((string)Get(sheet, "Name") == front) try { d["selected"] = Address(Get(win, "RangeSelection")); } catch (COMException) { }
            return d;
        }
        static string Letters(int n) { string s = ""; for (; n > 0; n = (n - 1) / 26) s = (char)('A' + (n - 1) % 26) + s; return s; }

        static readonly Regex Day = new Regex(@"^(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d\d)(?: (\d{1,2}):(\d\d))?$"), Iso = new Regex(@"^\d{4}([-/])\d{1,2}\1\d{1,2}(?:[T ]\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?Z?)?$"), Digits = new Regex(@"^(0\d+|\d{12,})$");
        static readonly Regex Number = new Regex(@"^-?\d{1,11}(\.\d+)?$|^-?\d{1,3}(,\d{3})+(\.\d+)?$"), Viet = new Regex(@"^-?\d{1,3}(\.\d{3}){2,}$|^-?\d{1,3}(\.\d{3})+,\d+$|^-?\d+,\d{1,2}$"), Either = new Regex(@"^-?[1-9]\d{0,2}\.\d{3}$"), Share = new Regex(@"^-?\d+([.,]\d+)?\s?%$"), Clock = new Regex(@"^\d{1,2}:\d\d(:\d\d)?$");
        /** Ngày viết kiểu Việt (05/01/2027, 5-1-27) hay kiểu máy (2027-01-05). Viết ngược tháng trước mà chỉ đọc được một kiểu, như 12/25/2026, thì cũng nhận. */
        static DateTime? DayOf(string s)
        {
            DateTime d; var m = Day.Match(s);
            if (m.Success)
            {
                string one = m.Groups[1].Value, two = m.Groups[3].Value, year = m.Groups[4].Value; if (year.Length == 2) year = (int.Parse(year) < 50 ? "20" : "19") + year; string rest = "/" + year + " " + (m.Groups[5].Success ? m.Groups[5].Value + ":" + m.Groups[6].Value : "0:00");
                foreach (string x in new[] { one + "/" + two, two + "/" + one }) if (DateTime.TryParseExact(x + rest, "d/M/yyyy H:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out d) && d.Year > 1900) return d;
                return null;
            }
            if (!Iso.IsMatch(s) || !DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out d) || d.Year <= 1900) return null;
            // new Date("2027-01-05") của JS sang tới đây là 0 giờ UTC, new Date(2027, 0, 5) là 17 giờ UTC hôm trước: cả hai đều là ngày 5.
            if (d.Kind == DateTimeKind.Utc && d.TimeOfDay != TimeSpan.Zero) d = d.ToLocalTime(); return new DateTime(d.Ticks);
        }
        /** Excel đọc chữ theo kiểu Mỹ: "05/12/2026" thành 12 tháng 5, "0012345" mất số 0 đầu, "15.000.000" thành chữ nên cộng ra 0, "500.000" thành 500. Đổi trước khi ghi. Ô đang để kiểu chữ (@) thì giữ nguyên từng chữ. */
        static object Given(object v, bool letters, string where)
        {
            if (v is int || v is long || v is decimal || v is double) return Convert.ToDouble(v, CultureInfo.InvariantCulture); var s = v as string; if (s == null || s.StartsWith("=")) return v; string t = s.Trim(); var day = DayOf(t);
            if (letters) return day != null && Iso.IsMatch(t) ? Plain(day.Value) : s; if (day != null) return day.Value; if (Digits.IsMatch(t)) return "'" + t;
            if (Either.IsMatch(t)) { string whole = t.Replace(".", ""), part = double.Parse(t, CultureInfo.InvariantCulture).ToString(CultureInfo.InvariantCulture); throw new Exception("NUMBER: " + where + " được giao chữ \"" + t + "\", đọc kiểu Việt là " + whole + ", Excel đọc là " + part + ". Ghi bằng số, không đặt trong nháy: " + whole + " hoặc " + part + ". Chưa ghi gì."); }
            if (Viet.IsMatch(t)) return double.Parse(t.Replace(".", "").Replace(',', '.'), CultureInfo.InvariantCulture); if (Number.IsMatch(t)) return double.Parse(t.Replace(",", ""), CultureInfo.InvariantCulture); if (Share.IsMatch(t)) return Regex.Replace(t, @"\s", "").Replace(',', '.');
            return t != "" && "+-@".IndexOf(t[0]) >= 0 ? "'" + s : s; // "- Gỗ MDF", "+84 912" mà để trần thì Excel coi là công thức
        }
        static object[,] Block(IEnumerable list, string key)
        {
            var rows = new List<List<object>>(); int wide = 0; foreach (object r in list) { var row = new List<object>(); if (r is IDictionary) throw new Exception("\"" + key + "\": khối ô viết là [[ô, ô], [ô, ô]], mỗi dòng một danh sách."); if (r is IEnumerable && !(r is string)) foreach (object v in (IEnumerable)r) row.Add(v); else { if (rows.Count == 0) rows.Add(row); rows[0].Add(r); wide = Math.Max(wide, rows[0].Count); continue; } rows.Add(row); wide = Math.Max(wide, row.Count); }
            if (rows.Count == 0 || wide == 0) throw new Exception("\"" + key + "\": không có ô nào để ghi."); var a = new object[rows.Count, wide]; for (int r = 0; r < rows.Count; r++) for (int c = 0; c < rows[r].Count; c++) a[r, c] = rows[r][c]; return a;
        }
        static object Cell(object range, int r, int c) { return Get(Get(range, "Cells"), "Item", r, c); }
        /** Kiểu ô của từng cột trong chỗ sắp ghi, null là trong cột có nhiều kiểu. */
        static string[] Forms(object spot, int wide)
        {
            var forms = new string[wide]; var all = Get(spot, "NumberFormat") as string; for (int c = 0; c < wide; c++) forms[c] = all ?? (wide == 1 ? null : Get(Get(Get(spot, "Columns"), "Item", c + 1), "NumberFormat") as string); return forms;
        }
        static string Form(DateTime d) { return d.TimeOfDay == TimeSpan.Zero ? "dd/mm/yyyy" : "dd/mm/yyyy hh:mm"; }
        static bool Made(object v) { var f = v as string; return f != null && f.StartsWith("="); }
        static void Put(object range, object value, string[] forms)
        {
            // Công thức ghi vào ô kiểu chữ thì nằm im thành chữ "=...": trả ô về kiểu thường trước. Formula2 của Excel 365 giữ nguyên công thức mảng; bản cũ hơn chỉ có Formula.
            if (Made(value)) { if (forms[0] == "@") Set(range, "NumberFormat", "General"); try { Set(range, "Formula2", value); return; } catch (COMException x) { if ((uint)x.ErrorCode != 0x80020006 && (uint)x.ErrorCode != 0x80020003) throw; } catch (MissingMethodException) { } Set(range, "Formula", value); return; }
            // Ngày ghi vào ô chưa có định dạng thì Excel hiện kiểu Mỹ, 12/25/2026: đặt lại kiểu ngày trước tháng sau. Cột lẫn cả số thì chỉ đặt cho ô ngày.
            var block = value as object[,]; var days = new List<KeyValuePair<object, string>>(); int high = block == null ? 1 : block.GetLength(0);
            for (int c = 0; c < forms.Length; c++)
            {
                string kind = null; bool alone = forms[c] != null;
                for (int r = 0; r < high; r++) { object v = block == null ? value : block[r, c]; if (v is DateTime) { if (kind == null || ((DateTime)v).TimeOfDay != TimeSpan.Zero) kind = Form((DateTime)v); } else if (v is double) alone = false; else if (forms[c] == "@" && Made(v)) Set(Cell(range, r + 1, c + 1), "NumberFormat", "General"); }
                if (kind == null || forms[c] != null && forms[c] != "General") continue; if (block == null || alone) { if (forms[c] != null) days.Add(new KeyValuePair<object, string>(block == null ? range : Get(Get(range, "Columns"), "Item", c + 1), kind)); continue; }
                for (int r = 0; r < high; r++) if (block[r, c] is DateTime) { object cell = Cell(range, r + 1, c + 1); if (forms[c] != null || "General".Equals(Get(cell, "NumberFormat"))) days.Add(new KeyValuePair<object, string>(cell, Form((DateTime)block[r, c]))); }
            }
            Set(range, "Value", value); foreach (var x in days) Set(x.Key, "NumberFormat", x.Value);
        }
        /** Đọc lại một ô vừa ghi: trả về chỗ sai, null là đúng. Excel tự hiểu chữ thành thứ khác ("1/2" thành 2 tháng 1, "1E5" thành 100000, "MAR1" thành ngày) thì ghi lại đúng chữ đã giao. */
        static string Check(object range, int r, int c, object want, string form, ref object v)
        {
            string f = want as string, wrong = null; double n; if (want == null || f == "") return v == null ? null : "còn " + v;
            if (Made(want)) return v is int && Wrong.TryGetValue((int)v, out wrong) ? wrong : want.Equals(v) ? "công thức đang nằm im thành chữ" : null; if (v == null) return "vẫn trống";
            if (want is DateTime)
            {
                if (v is double || v is decimal) { object cell = Cell(range, r, c); Set(cell, "NumberFormat", Form((DateTime)want)); v = Get(cell, "Value"); } // ô để kiểu số: ngày hiện thành 46392
                return v is DateTime && Math.Abs(((DateTime)v - (DateTime)want).TotalMinutes) < 1 ? null : "đang là " + Plain(v);
            }
            if (want is double) return v is double && Math.Abs((double)v - (double)want) <= 1e-9 * Math.Max(1, Math.Abs((double)want)) || v is decimal && Math.Abs((double)(decimal)v - (double)want) < 1e-4 || v is DateTime || double.TryParse(v as string, NumberStyles.Any, CultureInfo.InvariantCulture, out n) && n == (double)want ? null : "đang là " + Plain(v);
            if (f == null) return null; if (f.StartsWith("'")) f = f.Substring(1); if (v is string ? Plainly(v, f) : Share.IsMatch(f) || Clock.IsMatch(f.Trim())) return null;
            object spot = Cell(range, r, c); if (!(v is string) && (v is bool ? v.ToString() : Convert.ToString(Get(spot, "Text"), CultureInfo.InvariantCulture)).Trim().Equals(f.Trim(), StringComparison.OrdinalIgnoreCase)) return null;
            Set(spot, "Value", "'" + f); Set(spot, "NumberFormat", form ?? "General"); v = Get(spot, "Value"); return Plainly(v, f) ? null : "đang là " + Plain(v);
        }
        static bool Plainly(object v, string f) { return v is string && ((string)v).Replace("\r", "") == f.Replace("\r", ""); }
        /** Ghi ô rồi đọc lại. Excel xóa danh sách Hoàn tác sau khi ghi kiểu này, nên luôn trả về cả giá trị cũ để còn đường quay lại. */
        public static Dictionary<string, object> Write(IntPtr main, Dictionary<string, object> cells, bool replace)
        {
            object win, active = Active(main, out win); var spots = new List<object[]>(); var was = new Dictionary<string, object>(); var now = new Dictionary<string, object>();
            // Xem hết mọi chỗ trước: có một chỗ sai hay sắp đè lên chữ đang có thì chưa ghi gì.
            foreach (var pair in cells)
            {
                int cut = pair.Key.LastIndexOf('!'); object sheet = cut > 0 ? Named(active, pair.Key.Substring(0, cut).Trim().Trim('\'')) : active, spot = Range(sheet, pair.Key.Substring(cut + 1).Trim()); string page = cut > 0 ? pair.Key.Substring(0, cut + 1).Trim() : "";
                var many = pair.Value is string ? null : pair.Value as IEnumerable; object value = many != null ? Block(many, pair.Key) : pair.Value; var block = value as object[,];
                if (true.Equals(Get(sheet, "ProtectContents")) && !false.Equals(Get(spot, "Locked"))) throw new Exception("DISABLED: \"" + pair.Key + "\" đang bị khóa (Protect Sheet). Chưa ghi gì.");
                if (block != null) spot = Get(Get(Get(spot, "Cells"), "Item", 1, 1), "Resize", block.GetLength(0), block.GetLength(1)); else if (Num(Get(spot, "Count")) == 1 && true.Equals(Get(spot, "MergeCells"))) spot = Get(Get(Get(spot, "MergeArea"), "Cells"), "Item", 1, 1);
                string at = page + Address(spot); int count = Num(Get(spot, "Count")); var old = count <= 400 ? Table(Get(spot, "Formula")) : null; var forms = Forms(spot, block == null ? 1 : block.GetLength(1));
                if (block == null) value = Given(value, forms[0] == "@", at); else for (int r = 0; r < block.GetLength(0); r++) for (int c = 0; c < block.GetLength(1); c++) block[r, c] = Given(block[r, c], forms[c] == "@", at + " dòng " + (r + 1) + " cột " + (c + 1));
                int held = Num(Do(Get(Get(win, "Application"), "WorksheetFunction"), "CountA", spot)); if (count > 1 && held > 0 && !replace) throw new Exception("DRAFT: " + held + " trong " + count + " ô của " + at + " đang có nội dung. Chưa ghi gì. Đúng là cần ghi đè thì w.fill({...}, {replace:true}).");
                was[at] = count == 1 ? Plain(old[1, 1]) : held == 0 ? "" : old == null ? (object)(held + " ô có nội dung") : Lists(old); spots.Add(new object[] { spot, value, at, forms });
            }
            foreach (var x in spots) if (x[1] == null || "".Equals(x[1])) Do(x[0], "ClearContents"); else Put(x[0], x[1], (string[])x[3]);
            var bad = new Dictionary<string, object>();
            foreach (var x in spots)
            {
                var block = x[1] as object[,]; var forms = (string[])x[3]; var got = Table(Get(x[0], "Value")); int high = got.GetLength(0), wide = got.GetLength(1); string at = (string)x[2];
                for (int r = 1; r <= high && bad.Count < 20; r++) for (int c = 1; c <= wide; c++) { string why = Check(x[0], r, c, block != null ? block[r - 1, c - 1] : x[1], forms[Math.Min(c, forms.Length) - 1], ref got[r, c]); if (why != null) bad[Address(Cell(x[0], r, c))] = why; }
                if (high * wide > 1) { now[at] = high + " x " + wide + " ô"; continue; }
                // Ô ngày của người dùng để kiểu Mỹ thì nói rõ cả hai, kẻo đọc 1/5/2027 thành ngày 1 tháng 5.
                object one = got[1, 1]; string text = Convert.ToString(Get(x[0], "Text"), CultureInfo.InvariantCulture); now[at] = text.Trim('#') == "" && text != "" ? Plain(one) : one is DateTime && text != (string)Plain(one) ? Plain(one) + " (ô hiện " + text + ")" : text;
            }
            var d = new Dictionary<string, object> { { "now", now }, { "was", was } }; if (bad.Count > 0) d["bad"] = bad; return d;
        }
        static List<object> Lists(object[,] a) { var rows = new List<object>(); for (int r = 1; r <= a.GetLength(0); r++) { var row = new List<object>(); for (int c = 1; c <= a.GetLength(1); c++) row.Add(a[r, c]); rows.Add(row); } return rows; }
        public static string Select(IntPtr main, string at)
        {
            object win, sheet = Active(main, out win); int cut = at.LastIndexOf('!'); if (cut > 0) { sheet = Named(sheet, at.Substring(0, cut).Trim().Trim('\'')); Do(sheet, "Activate"); }
            object range = Range(sheet, at.Substring(cut + 1).Trim()); Do(range, "Select"); return Address(range);
        }

        /** Mọi chỗ có đúng đoạn chữ ấy, kể cả trong đầu trang, chân trang, khung chữ. */
        static List<object> Hits(object doc, string old)
        {
            string what = old.Replace("^", "^^").Replace("\r\n", "\n").Replace("\n", "^p").Replace("\t", "^t"); if (what.Length > 255) throw new Exception("đoạn cần tìm dài quá 255 chữ: ghi một đoạn ngắn hơn, đủ để chỉ còn một chỗ khớp.");
            var list = new List<object>();
            foreach (object story in (IEnumerable)Get(doc, "StoryRanges")) for (object s = story; s != null; s = Get(s, "NextStoryRange"))
            {
                object r = Get(s, "Duplicate"), find = Get(r, "Find"); Do(find, "ClearFormatting"); int last = -1;
                while (list.Count < 500 && true.Equals(Do(find, "Execute", what, true, false, false, false, false, true, 0, false))) { int from = Num(Get(r, "Start")); if (from <= last) break; last = from; list.Add(Get(r, "Duplicate")); Do(r, "Collapse", 0); }
            }
            return list;
        }
        /** Thay đúng những đoạn đã chỉ, giữ nguyên định dạng quanh nó. Tìm hết trước: có một đoạn không thấy, hay thấy ở nhiều chỗ, thì chưa sửa gì. */
        public static Dictionary<string, object> Edit(IntPtr main, List<object> edits)
        {
            object doc = Document(main); var plan = new List<object[]>(); if (true.Equals(Get(Get(doc, "Application"), "IsSandboxed"))) throw View("văn bản"); if (Num(Get(doc, "ProtectionType")) != -1) throw new Exception("DISABLED: văn bản đang bị khóa (Restrict Editing). Chưa sửa gì.");
            foreach (object e in edits)
            {
                var d = e as Dictionary<string, object>; string old = d == null ? "" : Worker.Str(d, "old"), brief = old.Length > 80 ? old.Substring(0, 80) + "…" : old; if (old == "") throw new Exception("w.edit cần [{old:'chữ đang có', new:'chữ mới'}]."); var hits = Hits(doc, old);
                if (hits.Count == 0) throw new Exception("không thấy \"" + brief + "\" trong văn bản. Chưa sửa gì. w.read() để chép đúng chữ đang có."); if (hits.Count > 1 && !Worker.Yes(d, "all")) throw new Exception("có " + hits.Count + " chỗ \"" + brief + "\". Chưa sửa gì. Chép dài hơn để chỉ còn một chỗ, hoặc thêm all:true.");
                foreach (object h in hits) plan.Add(new[] { h, Worker.Str(d, "new").Replace("\r\n", "\r").Replace("\n", "\r") });
            }
            foreach (var x in plan) Set(x[0], "Text", x[1]);
            foreach (var x in plan) if ((string)x[1] != "" && ((string)Get(x[0], "Text") ?? "").Replace("\a", "").TrimEnd('\r') != ((string)x[1]).TrimEnd('\r')) throw new Exception("đã sửa nhưng đọc lại không khớp ở một chỗ. Đọc lại bằng w.read().");
            return new Dictionary<string, object> { { "edited", plan.Count } };
        }
    }

    static class Start
    {
        /** Cửa sổ do bộ điều khiển mở ra: chỉ những cửa sổ này mới được đóng mà không hỏi. */
        public static readonly HashSet<IntPtr> Mine = new HashSet<IntPtr>();
        static string Base(string file) { try { return Path.GetFileNameWithoutExtension(file).ToLowerInvariant(); } catch { return file.ToLowerInvariant(); } }
        /** Tên tài liệu trong lệnh mở, để nhận ra nó trên tiêu đề của một cửa sổ đã có sẵn. */
        static string Doc(string file, string args)
        {
            if (!file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return file; var all = Regex.Matches(args ?? "", "\"([^\"]+)\"|(\\S+)");
            // "1.5" hay "05/12/2026" là con số, không phải tên tệp.
            for (int i = all.Count - 1; i >= 0; i--) { string x = all[i].Groups[1].Success ? all[i].Groups[1].Value : all[i].Groups[2].Value; if (!x.StartsWith("-") && Regex.IsMatch(x, @"\p{L}") && (x.IndexOf('\\') >= 0 || x.IndexOf('/') > 0 || Regex.IsMatch(x, @"\.\d*[a-zA-Z][a-zA-Z0-9]{0,9}$"))) return x.TrimEnd('\\', '/'); }
            return "";
        }
        /** Đích thật của một lối tắt .lnk. */
        static bool Link(string file, out string target, out string args, out string dir)
        {
            target = args = dir = ""; try
            {
                // WScript.Shell không đọc được tên tiếng Việt, Shell.Application đòi quyền ghi vào Start Menu chung của máy: hỏi thẳng IShellLink, mở chỉ để đọc.
                var link = (IShellLink)new ShellLink(); ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Load(file, 0);
                var a = new StringBuilder(1024); link.GetPath(a, 1024, IntPtr.Zero, 0); var b = new StringBuilder(4096); link.GetArguments(b, 4096); var c = new StringBuilder(1024); link.GetWorkingDirectory(c, 1024);
                target = Environment.ExpandEnvironmentVariables(a.ToString()); args = b.ToString(); dir = Environment.ExpandEnvironmentVariables(c.ToString()); return target != "" && File.Exists(target);
            }
            catch (Exception) { return false; }
        }
        /** Tìm ứng dụng theo tên trong Start Menu. Trả về lối tắt, hoặc mã ứng dụng cài từ Microsoft Store. */
        static string Named(string name)
        {
            string want = Act.Fold(name); var all = new List<KeyValuePair<string, string>>(); // tên, lối tắt
            foreach (var root in new[] { Environment.GetFolderPath(Environment.SpecialFolder.Programs), Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory) })
                try { foreach (var f in Directory.GetFiles(root, "*.lnk", SearchOption.AllDirectories)) all.Add(new KeyValuePair<string, string>(Path.GetFileNameWithoutExtension(f), f)); } catch (Exception) { }
            int far; string hit = Best(all, want, out far); if (far == 0) return hit;
            // "calc", "mspaint": đúng tên một chương trình có sẵn thì hơn một lối tắt chỉ chứa chữ đó.
            if (want.IndexOf(' ') < 0) { string exe = Where(want + ".exe"); if (exe != "") return exe; }
            if (far < 500) return hit;
            try
            {
                object shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")), apps = Call(shell, "NameSpace", "shell:AppsFolder"), items = Call(apps, "Items"); int n = (int)Get(items, "Count");
                for (int i = 0; i < n; i++) { object it = Call(items, "Item", i); all.Add(new KeyValuePair<string, string>(Get(it, "Name") as string ?? "", "shell:AppsFolder\\" + Get(it, "Path"))); }
            }
            catch (Exception) { }
            hit = Best(all, want, out far); if (hit != null) return hit; var near = new List<string>(); foreach (var a in all) { string f = Act.Fold(a.Key); foreach (string w in want.Split(' ')) if (w.Length > 2 && f.Contains(w) && !near.Contains(a.Key)) near.Add(a.Key); }
            throw new Exception("OPEN: máy này không có ứng dụng tên \"" + name + "\"." + (near.Count > 0 ? " Gần giống: " + string.Join(" | ", near.GetRange(0, Math.Min(8, near.Count)).ToArray()) + "." : ""));
        }
        static object Call(object o, string m, params object[] a) { return o.GetType().InvokeMember(m, System.Reflection.BindingFlags.InvokeMethod, null, o, a); }
        static object Get(object o, string m) { return o.GetType().InvokeMember(m, System.Reflection.BindingFlags.GetProperty, null, o, null); }
        /** Đúng tên trước, rồi tới tên bắt đầu bằng, rồi tới có chứa; nhiều tên cùng khớp thì lấy tên ngắn nhất, bỏ các mục gỡ cài đặt. */
        static string Best(List<KeyValuePair<string, string>> all, string want, out int least)
        {
            string best = null; least = int.MaxValue;
            foreach (var a in all) { string f = Act.Fold(a.Key); if (Regex.IsMatch(f, "uninstall|go cai dat|readme|help") && f != want) continue; int s = f == want ? 0 : f.StartsWith(want + " ") ? 100 + f.Length : (" " + f + " ").Contains(" " + want + " ") ? 500 + f.Length : int.MaxValue; if (s < least) { least = s; best = a.Value; } }
            return best;
        }
        /** Đường dẫn đầy đủ của "notepad.exe": đăng ký trong App Paths, rồi tới các thư mục của PATH. */
        static string Where(string exe)
        {
            if (exe.IndexOf('\\') >= 0) return exe;
            foreach (var hive in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine }) try { using (var k = hive.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + exe)) { string p = k == null ? null : k.GetValue("") as string; if (!string.IsNullOrEmpty(p)) return Environment.ExpandEnvironmentVariables(p.Trim('"')); } } catch (Exception) { }
            foreach (string d in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';')) try { string p = Path.Combine(d.Trim(), exe); if (d.Trim() != "" && File.Exists(p)) return p; } catch (Exception) { }
            return "";
        }
        /** Chương trình dòng lệnh: phần đầu của tệp .exe ghi rõ nó cần cửa sổ đen hay tự vẽ cửa sổ. */
        static bool Cui(string exe) { try { using (var f = File.OpenRead(exe)) using (var b = new BinaryReader(f)) { f.Position = 0x3C; int at = b.ReadInt32(); f.Position = at + 92; return b.ReadUInt16() == 3; } } catch (Exception) { return false; } }
        /** Ứng dụng đang nhận mở loại tệp này. */
        static string Handler(string file) { foreach (uint what in new uint[] { 2, 4 }) { var o = new StringBuilder(1024); uint n = 1024; if (Win.AssocQueryStringW(0, what, Path.GetExtension(file), null, o, ref n) == 0 && o.Length > 0) return what == 2 ? Base(o.ToString()) : o.ToString(); } return ""; }
        /** Tên hay đường dẫn này thật ra chạy gì: cổng an toàn của Harness xét kết quả này rồi mới cho mở. */
        public static Dictionary<string, object> Which(string file, string args)
        {
            string to, more, home, dir = ""; if (file.IndexOfAny(new[] { '\\', '/', ':' }) < 0 && !file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) file = Named(file);
            if (file.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase) && Link(file, out to, out more, out home)) { file = to; args = (more + " " + args).Trim(); dir = home; }
            if (file.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase)) throw new Exception("OPEN: lối tắt \"" + Path.GetFileNameWithoutExtension(file) + "\" không trỏ tới một ứng dụng đang có trên máy.");
            var r = new Dictionary<string, object> { { "file", file }, { "args", args }, { "dir", dir } }; if (file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) { if (Cui(Where(file))) r["cui"] = true; } else if (!file.StartsWith("shell:", StringComparison.OrdinalIgnoreCase)) { string by = Handler(file); if (by != "") r["by"] = by; } return r;
        }
        /** Ứng dụng dựng trên Chromium (Zalo, VS Code…) chỉ dựng cây giao diện khi có phần mềm hỏi tới, và ngừng vẽ khi bị che: mở kèm cờ để nó làm như đang hiện. */
        static bool Chromium(string exe) { try { string d = Path.GetDirectoryName(exe); return File.Exists(Path.Combine(d, "resources.pak")) && File.Exists(Path.Combine(d, "icudtl.dat")); } catch (Exception) { return false; } }
        /** Mở ứng dụng hay tệp mà không đưa cửa sổ mới lên trước, rồi chờ cửa sổ của nó. */
        public static Dictionary<string, object> Open(string file, string args, string dir, int ms)
        {
            if (file.IndexOfAny(new[] { '\\', '/', ':' }) < 0 && !file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) file = Named(file);
            string to, more, home; if (file.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase) && Link(file, out to, out more, out home)) { file = to; args = (more + " " + args).Trim(); if (dir == "") dir = home; }
            if (Chromium(file)) args = (args + " --force-renderer-accessibility --disable-backgrounding-occluded-windows --disable-features=CalculateNativeWinOcclusion").Trim();
            // Hai việc cùng mở ứng dụng một lúc thì lần lượt, để không nhận nhầm cửa sổ của nhau.
            lock (Opening) return Launch(file, args, dir, ms);
        }
        static readonly object Opening = new object();
        /** Tiến trình do những lần mở trước chạy ra: cửa sổ của chúng thuộc về lần mở ấy, dù có hiện ra đúng lúc đang chờ một ứng dụng khác. */
        static readonly HashSet<uint> Ran = new HashSet<uint>();

        /** Một lần mở ứng dụng, để biết cửa sổ nào là của nó. Nhận nhầm thì lệnh sau sẽ gõ vào cửa sổ của việc khác, hay của người dùng. */
        class Run
        {
            readonly string doc, tail = "", pack, home = ""; public readonly string path = ""; string name = ""; readonly DateTime at = DateTime.Now.AddMilliseconds(-50); readonly Stopwatch clock = Stopwatch.StartNew(); readonly Dictionary<uint, int> kin = new Dictionary<uint, int>(); readonly HashSet<uint> kids = new HashSet<uint>();
            readonly Dictionary<IntPtr, long> seen = new Dictionary<IntPtr, long>(); readonly Dictionary<uint, double[]> load = new Dictionary<uint, double[]>(); uint pid, host;
            public Run(string file, string args)
            {
                var store = Regex.Match(file, @"^shell:AppsFolder\\([^\\!]+)_[^\\!_]+!", RegexOptions.IgnoreCase); pack = store.Success ? "\\" + store.Groups[1].Value + "_" : "";
                bool set = file.StartsWith("ms-settings:", StringComparison.OrdinalIgnoreCase), exe = file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase), app = exe || set || file.StartsWith("shell:", StringComparison.OrdinalIgnoreCase);
                doc = app && args == "" || set ? "" : Doc(app ? "x.exe" : file, args); if (doc != "") { try { tail = Path.GetExtension(doc).ToLowerInvariant(); if (Path.IsPathRooted(doc)) path = Path.GetFullPath(doc); } catch (Exception) { } doc = Base(doc); } if (app && !store.Success) name = set ? "systemsettings" : Base(file);
                if (exe) try { home = Path.GetDirectoryName(Where(file)) + "\\"; if (home.Length < 5 || home.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.Windows), StringComparison.OrdinalIgnoreCase)) home = ""; } catch (Exception) { home = ""; }
            }
            /** Ứng dụng Store đang chạy sẵn thì Windows đưa lại chính tiến trình ấy: ghi vào host, cửa sổ có từ trước của nó không phải do lần này mở ra. */
            public void Started(uint id)
            {
                // Tên chương trình thật của ứng dụng Store chỉ biết được từ tiến trình của nó: cần khi nó giao việc cho bản đang chạy rồi thoát.
                bool young = true; try { using (var p = Process.GetProcessById((int)id)) { if (pack != "" && name == "") name = p.ProcessName.ToLowerInvariant(); young = p.StartTime > at; } } catch (Exception) { }
                lock (kin) { if (young) pid = id; else host = id; kin.Clear(); } if (young) lock (Ran) Ran.Remove(id);
            }
            public void Ended(Top found) { lock (Ran) { if (pid != 0) Ran.Add(pid); if (found != null) Ran.Add(found.Own); } }
            /** Tiến trình vừa chạy đã thoát (nó giao việc cho tiến trình khác), hoặc Windows không cho biết là tiến trình nào. */
            public bool Over { get { if (pid == 0) return true; try { using (var p = Process.GetProcessById((int)pid)) return p.HasExited; } catch { return true; } } }
            /** Tiêu đề có tên tài liệu này, đứng riêng một mình: "1" không phải "Document1", cũng không phải số tin mới trong "(1) Facebook". Tên quá ngắn thì phải đứng đầu tiêu đề hay kèm đuôi tệp. */
            public bool Names(string title)
            {
                if (doc == "") return false; title = Regex.Replace(title.ToLowerInvariant(), @"^\W*\(\d+\+?\)\s*", "");
                for (int i = title.IndexOf(doc, StringComparison.Ordinal); i >= 0; i = title.IndexOf(doc, i + 1, StringComparison.Ordinal))
                {
                    int end = i + doc.Length; if (i > 0 && char.IsLetterOrDigit(title[i - 1]) || end < title.Length && char.IsLetterOrDigit(title[end])) continue;
                    if (doc.Length > 3 || Regex.IsMatch(title.Substring(0, i), @"(^\W*|[-–—|]\s+|\[)$") || tail != "" && title.IndexOf(tail, end, StringComparison.Ordinal) == end) return true;
                }
                return false;
            }
            /** Cùng một chương trình: "calc" chạy ra CalculatorApp. */
            public bool Same(Top t) { string app = t.App.ToLowerInvariant(); return name != "" && (app == name || name.Length > 2 && app.StartsWith(name) || app.Length > 2 && name.StartsWith(app)); }
            /** 4: của chính tiến trình vừa chạy, con cháu nó, đúng gói ứng dụng Store, hay có tên tài liệu trên tiêu đề. 3: của một tiến trình cùng chương trình có từ trước, đã nhận lệnh mở thay. 2: có thể là nó, chỉ nhận khi tiến trình vừa chạy đã thoát. 0: không phải. */
            public int Rank(Top t)
            {
                int k; uint id = t.Own; if (t.cls == "ApplicationFrameWindow" && id == t.pid) return 0; // khung của ứng dụng Store, bên trong chưa có gì
                if (Names(t.title) || host != 0 && id == host) return 4; lock (kin) if (!kin.TryGetValue(id, out k)) kin[id] = k = Kin(id);
                return k == 4 ? 4 : Same(t) ? (k == 0 ? 3 : 2) : k == 2 || doc == "" && name.Length > 2 && t.title.ToLowerInvariant().Contains(name) ? 2 : 0;
            }
            /** 4: tiến trình này sinh ra từ lần mở này. 2: vừa sinh ra, do Windows gọi ứng dụng Store lên hay nằm trong cùng thư mục cài đặt. 1: vừa sinh ra mà không rõ của ai, hoặc của một lần mở khác. 0: có từ trước. */
            int Kin(uint id)
            {
                string file = ""; bool young = false, other = false; try { using (var p = Process.GetProcessById((int)id)) { young = p.StartTime > at; file = p.MainModule.FileName; } } catch (Exception) { }
                if (pack != "" && file.IndexOf(pack, StringComparison.OrdinalIgnoreCase) >= 0) return 4;
                var all = Win.Processes(); uint up = id; string by = ""; KeyValuePair<uint, string> step;
                for (int i = 0; i < 9; i++) { if (young && pid != 0 && (up == pid || kids.Contains(up))) return 4; lock (Ran) other |= Ran.Contains(up); if (i == 1 && all.TryGetValue(up, out step)) by = step.Value; if (!all.TryGetValue(up, out step)) break; up = step.Key; }
                if (other) return 1; if (!young) return 0;
                return home != "" ? (file.StartsWith(home, StringComparison.OrdinalIgnoreCase) ? 2 : 1) : by == "svchost.exe" && Regex.IsMatch(file, @"\\(WindowsApps|SystemApps)\\", RegexOptions.IgnoreCase) ? 2 : 1;
            }
            /** Tiến trình còn đang bận nạp: cứ 1,5 giây đo một lần, dưới 5% một nhân là đã rảnh. */
            bool Busy(uint id)
            {
                double cpu; try { using (var p = Process.GetProcessById((int)id)) cpu = p.TotalProcessorTime.TotalMilliseconds; } catch (Exception) { return false; }
                double now = clock.ElapsedMilliseconds; double[] was; if (!load.TryGetValue(id, out was)) { load[id] = new[] { now, cpu, 1 }; return true; }
                if (now - was[0] >= 1500) { was[2] = (cpu - was[1]) / (now - was[0]) > 0.05 ? 1 : 0; was[0] = now; was[1] = cpu; } return was[2] > 0;
            }
            /** Màn chờ lúc khởi động: không có thanh tiêu đề, không kéo giãn hay thu nhỏ được, và ứng dụng còn đang bận. Cửa sổ như vậy mà ứng dụng đã rảnh thì chính là cửa sổ của nó. */
            bool Loading(Top t)
            {
                if (t.cls == "MsoSplash") return true; // Word, Excel, PowerPoint
                int style = Win.GetWindowLongW(t.h, -16); if ((style & 0x60000) != 0 || (style & 0xC00000) == 0xC00000) return false;
                return clock.ElapsedMilliseconds - Since(t.h) < 40000 && Busy(t.pid);
            }
            /** Lần đầu thấy cửa sổ này là lúc nào. Cửa sổ có chủ vô hình phải đứng được một lúc mới tính: có khi nó chỉ là thanh nổi hiện ra trước cửa sổ chính. */
            long Since(IntPtr h) { long at; if (!seen.TryGetValue(h, out at)) seen[h] = at = clock.ElapsedMilliseconds; return at; }
            /** Hết giờ mà ứng dụng nặng (AutoCAD, Photoshop) còn đang bận nạp, hay Excel vừa chạy còn đang tìm cách giao tệp cho một Excel cũ kẹt lại không cửa sổ, thì chờ thêm tới 40 giây, kẻo AI mất một lượt chỉ để hỏi lại. */
            public bool Patient(int ms) { long now = clock.ElapsedMilliseconds; bool busy = pid != 0 && Busy(pid); return now < ms || now < ms + 40000 && (busy || doc != "" && !Over); }
            /** Cửa sổ của lần mở này, hoặc null nếu chưa có. old: cửa sổ có sẵn từ trước. */
            public Top Find(Dictionary<IntPtr, Top> before, IntPtr came, out bool old)
            {
                // Tiến trình vừa chạy đã thoát và không để lại tiến trình con nào: khi ấy cửa sổ của nó mới có thể do tiến trình khác bật ra.
                bool over = !Brood() && Over; long ms = clock.ElapsedMilliseconds; Top best = null; int most = 0; old = true; var all = Top.All();
                foreach (var t in all)
                {
                    if (!t.IsApp || !t.Main) continue; Top was;
                    // Ứng dụng nhiều thẻ mở tệp vào cửa sổ đang có: tiêu đề của nó đổi sang tên tệp.
                    if (before.TryGetValue(t.h, out was)) { if (was.title != t.title && Names(t.title)) return t; continue; }
                    if (t.r.right - t.r.left <= 120 || t.r.bottom - t.r.top <= 60) continue; if (t.owner != IntPtr.Zero && ms - Since(t.h) < 700) continue; int rank = Rank(t); if (rank > most && (rank > 3 || over && ms > (doc != "" ? 2000 : rank > 2 ? 0 : 500)) && !Loading(t)) { most = rank; best = t; }
                }
                if (best != null) { old = false; return best; } if (!over || ms <= 600) return null; if (host != 0) foreach (var t in all) if (t.IsApp && t.Main && before.ContainsKey(t.h) && t.Own == host) return t;
                // Ứng dụng chỉ có một cửa sổ (Zalo), hay tài liệu đang mở sẵn: tiến trình vừa chạy gọi cửa sổ đang có lên rồi thoát, hoặc thoát mà không báo gì.
                // Mở một tài liệu thì chỉ nhận cửa sổ mang tên nó.
                if (before.ContainsKey(came) || ms > 2500) foreach (var t in all) if (t.IsApp && t.Main && before.ContainsKey(t.h) && (t.h == came || ms > 2500) && (doc != "" ? Names(t.title) && Right(t) : t.h == came || Same(t))) return t;
                return null;
            }
            /** Word mở được hai tệp cùng tên ở hai thư mục. */
            bool Right(Top t) { string at = path == "" ? "" : Office.File(t); return !Path.IsPathRooted(at) || string.Equals(at, path, StringComparison.OrdinalIgnoreCase); }
            /** Tiến trình con cháu của lần mở này còn đang chạy. Ghi lại từng lượt: LibreOffice chạy qua ba tiến trình, cái ở giữa thoát ngay nên hỏi muộn thì mất dấu. */
            bool Brood()
            {
                bool live = false; if (pid != 0) foreach (var p in Win.Processes()) lock (kin) if (kids.Contains(p.Key)) live = true; else if (p.Key != pid && (p.Value.Key == pid || kids.Contains(p.Value.Key))) { kids.Add(p.Key); kin.Clear(); live = true; }
                return live;
            }
            /** Không thấy cửa sổ của nó: kể những cửa sổ có thể là nó để AI tự chọn, chứ không đoán. */
            public string Maybe(Dictionary<IntPtr, Top> before)
            {
                var near = new List<string>(); var all = Top.All();
                foreach (bool old in new[] { false, true }) foreach (var t in all) if (t.IsApp && t.Main && near.Count < 6 && before.ContainsKey(t.h) == old && (!old || Same(t))) near.Add("\"" + (t.title.Length > 60 ? t.title.Substring(0, 60) + "…" : t.title) + "\" (" + t.App + (old ? ", có từ trước" : ", vừa hiện") + ")");
                return near.Count == 0 ? "" : " Đang có: " + string.Join(", ", near.ToArray()) + ". Đúng là cửa sổ cần thì useApp('…'), không chắc thì đừng gõ vào đó.";
            }
        }

        /** Tiến trình của ứng dụng Store vừa được gọi, hoặc 0 khi đây không phải ứng dụng Store hay Windows không gọi được theo cách này. */
        static uint Store(string file, string args)
        {
            uint id = 0; var app = Regex.Match(file, @"^shell:AppsFolder\\([^\\]+![^\\]+)$", RegexOptions.IgnoreCase); if (!app.Success) return 0;
            try { return ((IAppStarter)new AppStarter()).ActivateApplication(app.Groups[1].Value, args, 0, out id) < 0 ? 0 : id; } catch (Exception) { return 0; }
        }
        /** Mã thoát của tiến trình tắt vì lỗi (0xE0434352 của .NET, 0xC… của Windows), 0 khi nó còn chạy hay thoát bình thường. */
        static uint Crash(IntPtr process) { uint code; return process != IntPtr.Zero && Win.GetExitCodeProcess(process, out code) && code >= 0xC0000000 ? code : 0; }
        static Dictionary<string, object> Launch(string file, string args, string dir, int ms)
        {
            var before = new Dictionary<IntPtr, Top>(); var order = Top.All(); foreach (var t in order) before[t.h] = t; var run = new Run(file, args); Top found = null; bool old = false; var sw = Stopwatch.StartNew();
            // Tài liệu đang mở sẵn trong Excel, Word thì dùng luôn cửa sổ ấy. Cùng tên mà ở thư mục khác thì là tệp khác, và Excel không mở hai tệp cùng tên.
            if (run.path != "") foreach (var t in order) if (t.IsApp && t.Main && run.Names(t.title))
            {
                string at = Office.File(t); if (string.Equals(at, run.path, StringComparison.OrdinalIgnoreCase)) return Got(t, true, sw);
                if (t.cls == "XLMAIN" && Path.IsPathRooted(at) && string.Equals(Path.GetFileName(at), Path.GetFileName(run.path), StringComparison.OrdinalIgnoreCase)) throw new Exception("OPEN: Excel đang mở một tệp khác cùng tên, " + at + ", và không mở được hai tệp cùng tên một lúc. Đọc, ghi tệp này bằng office_read, excel_ghi, hoặc mở một bản chép mang tên khác.");
            }
            using (var hold = new Hold(delegate(IntPtr h) { return run.Rank(new Top(h)) > 1; }))
            {
                uint id = Store(file, args); var x = new Win.SHELLEXEC(); x.size = Marshal.SizeOf(typeof(Win.SHELLEXEC)); x.mask = 0x40 | 0x100 | 0x400; x.file = file; x.args = args; x.dir = dir; x.show = 4;
                if (id != 0) run.Started(id); else if (!Win.ShellExecuteExW(ref x)) { int e = Marshal.GetLastWin32Error(); throw new Exception("OPEN: Windows không mở được \"" + file + "\"" + (e == 2 || e == 3 ? ", không thấy tệp hay ứng dụng này." : e == 1155 ? ", chưa có ứng dụng nào mở loại tệp này." : " (mã lỗi " + e + ").")); }
                if (x.process != IntPtr.Zero) run.Started(Win.GetProcessId(x.process)); long died = 0;
                try
                {
                    // Màn chờ có thể tắt trước khi cửa sổ chính hiện ra: khi đó chờ tiếp.
                    while (found == null || !Win.IsWindow(found.h) || !Win.IsWindowVisible(found.h))
                    {
                        for (found = null; found == null; )
                        {
                            if (died == 0 && Crash(x.process) != 0) died = sw.ElapsedMilliseconds; if (died != 0 && sw.ElapsedMilliseconds - died > 2500) throw new Exception("OPEN: \"" + file + "\" vừa chạy đã tắt vì lỗi của chính nó (mã 0x" + Crash(x.process).ToString("X8") + "), có thể thiếu tham số hay thiếu tệp." + run.Maybe(before));
                            if (!run.Patient(ms)) throw new Exception("OPEN: đã chạy \"" + file + "\" nhưng sau " + sw.ElapsedMilliseconds / 1000 + " giây chưa thấy cửa sổ nào chắc chắn là của nó" + (run.Over ? "." : ", nó vẫn đang chạy.") + run.Maybe(before)); Thread.Sleep(30); found = run.Find(before, hold.came, out old);
                        }
                        // Trang của Chromium chưa dựng xong mà đã bị che thì nó dừng luôn: giữ cho nó nghĩ mình đang hiện tới khi có trang. Riêng ứng dụng Electron thì bị che vẫn dựng tiếp.
                        Pulse.Watch(found.h, found.pid); if (found.cls.StartsWith("Chrome_WidgetWin") && !old) { hold.Check(); using (Stage.Steady(found.h) ? null : Lift.Show(found.h)) Ui.Web(found.h, 6000); } else { Pulse.Settle(found.pid, 120, 200, 2500); if (!old) Ui.Inner(found.h, found.pid, 6000); }
                    }
                }
                finally { run.Ended(found); if (x.process != IntPtr.Zero) Win.CloseHandle(x.process); }
            }
            // Cửa sổ mới nằm dưới cùng; cửa sổ có sẵn thì về đúng chỗ cũ của nó.
            IntPtr after = (IntPtr)1; if (old && !before[found.h].iconic) for (int i = 1; i < order.Count; i++) if (order[i].h == found.h) { after = order[i - 1].h; break; }
            if (!old || order[0].h != found.h) Win.SetWindowPos(found.h, Win.IsWindow(after) || after == (IntPtr)1 ? after : (IntPtr)1, 0, 0, 0, 0, 0x13);
            if (!old) lock (Mine) Mine.Add(found.h); return Got(found, old, sw);
        }
        static Dictionary<string, object> Got(Top t, bool old, Stopwatch sw) { return new Dictionary<string, object> { { "w", t.h.ToInt64() }, { "title", Win.Title(t.h) }, { "app", t.App }, { "pid", t.pid }, { "existing", old }, { "ms", sw.ElapsedMilliseconds } }; }
        /** Cửa sổ đang thu nhỏ thì mở ra ở dưới cùng: nhiều ứng dụng không vẽ và không nhận lệnh khi thu nhỏ. */
        public static bool Restore(IntPtr h)
        {
            if (!Win.IsIconic(h)) return false; uint pid; Win.GetWindowThreadProcessId(h, out pid); Pulse.Watch(pid);
            using (new Hold(delegate(IntPtr f) { return f == h; })) { Win.Calm(h); Win.ShowWindow(h, 4); Win.SetWindowPos(h, (IntPtr)1, 0, 0, 0, 0, 0x13); Pulse.Settle(pid, 80, 100, 1500); } return true;
        }
    }

    /** Nhận yêu cầu từng dòng, chạy song song: một lệnh bấm đang bị hộp thoại giữ không chặn lệnh sau. */
    public static class Worker
    {
        static readonly object gate = new object(); static int busy; static long lastAsk;
        static readonly Dictionary<IntPtr, object> locks = new Dictionary<IntPtr, object>();
        public static void Dpi() { try { Win.SetThreadDpiAwarenessContext((IntPtr)(-4)); } catch (EntryPointNotFoundException) { } }

        public static void Serve(TextReader input, TextWriter output, int idleMs)
        {
            Win.Awake(); Dpi(); Loan.Heal(); lastAsk = Stopwatch.GetTimestamp(); var json = new JavaScriptSerializer(); json.MaxJsonLength = int.MaxValue;
            Say(output, new Dictionary<string, object> { { "kind", "ready" }, { "worker", "desktop" }, { "pid", Process.GetCurrentProcess().Id } });
            var idle = new Timer(delegate { if (busy == 0 && (Stopwatch.GetTimestamp() - Interlocked.Read(ref lastAsk)) * 1000.0 / Stopwatch.Frequency > idleMs) { Stage.End(); Environment.Exit(0); } }, null, 5000, 5000);
            for (string line; (line = input.ReadLine()) != null; )
            {
                if (line.Trim() == "") continue; Interlocked.Exchange(ref lastAsk, Stopwatch.GetTimestamp()); Interlocked.Increment(ref busy); string text = line;
                ThreadPool.QueueUserWorkItem(delegate
                {
                    Dpi(); string id = ""; Dictionary<string, object> reply; int asked = Office.Asked;
                    try { var q = (Dictionary<string, object>)json.DeserializeObject(text); id = Str(q, "id"); reply = new Dictionary<string, object> { { "kind", "response" }, { "id", id }, { "ok", true }, { "result", Do((Dictionary<string, object>)q["payload"]) } }; }
                    catch (Exception x) { reply = new Dictionary<string, object> { { "kind", "response" }, { "id", id }, { "ok", false }, { "error", Explain(x) } }; }
                    Say(output, reply); Interlocked.Decrement(ref busy); Interlocked.Exchange(ref lastAsk, Stopwatch.GetTimestamp()); if (Office.Asked != asked) Office.Free();
                });
            }
            GC.KeepAlive(idle); Stage.End(); Environment.Exit(0);
        }
        static string Explain(Exception x)
        {
            var c = x as COMException; uint code = c == null ? 0 : (uint)c.ErrorCode;
            if (code == 0x80040201) return "STALE: điều khiển này không còn trên cửa sổ, đọc lại rồi làm tiếp.";
            if (code == 0x80040200) return "DISABLED: điều khiển này đang bị khóa.";
            if (Ui.IsTimeout(x)) return "SLOW: ứng dụng đang bận hoặc đang kẹt nên chưa đọc được. Chờ một lúc rồi đọc lại; vẫn vậy thì chụp cửa sổ để xem, rồi trả lời hộp thoại bằng phím ENTER hoặc ESC.";
            if (code == 0x80070005) return "DENIED: Windows không cho điều khiển ứng dụng này, thường vì nó chạy quyền quản trị.";
            return c != null ? "UIA: " + c.Message + " (0x" + code.ToString("X8") + ")" : x.Message;
        }
        static void Say(TextWriter o, object value) { var b = new StringBuilder(4096); Json(b, value); b.Append('\n'); lock (gate) { o.Write(b.ToString()); o.Flush(); } }
        static void Json(StringBuilder b, object v)
        {
            if (v == null) { b.Append("null"); return; } var s = v as string;
            if (s != null)
            {
                b.Append('"'); foreach (char c in s) { if (c == '"' || c == '\\') b.Append('\\').Append(c); else if (c == '\n') b.Append("\\n"); else if (c == '\r') b.Append("\\r"); else if (c == '\t') b.Append("\\t"); else if (c < ' ' || c == '\u2028' || c == '\u2029' || char.IsSurrogate(c)) b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c); }
                b.Append('"'); return;
            }
            if (v is bool) { b.Append((bool)v ? "true" : "false"); return; }
            var map = v as IDictionary; if (map != null) { b.Append('{'); bool first = true; foreach (DictionaryEntry e in map) { if (!first) b.Append(','); first = false; Json(b, e.Key.ToString()); b.Append(':'); Json(b, e.Value); } b.Append('}'); return; }
            var list = v as IEnumerable; if (list != null) { b.Append('['); bool first = true; foreach (object e in list) { if (!first) b.Append(','); first = false; Json(b, e); } b.Append(']'); return; }
            b.Append(Convert.ToString(v, CultureInfo.InvariantCulture));
        }
        public static string Str(Dictionary<string, object> q, string k) { object v; return q.TryGetValue(k, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : ""; }
        static int Int(Dictionary<string, object> q, string k, int d) { object v; if (!q.TryGetValue(k, out v) || v == null) return d; return (int)Convert.ToDouble(v, CultureInfo.InvariantCulture); }
        public static bool Yes(Dictionary<string, object> q, string k) { object v; return q.TryGetValue(k, out v) && v is bool && (bool)v; }
        static IntPtr Hwnd(Dictionary<string, object> q)
        {
            object v; if (!q.TryGetValue("w", out v) || v == null) throw new Exception("WINDOW: thiếu mã cửa sổ."); IntPtr h = (IntPtr)Convert.ToInt64(v, CultureInfo.InvariantCulture);
            if (!Win.IsWindow(h)) throw new Exception("GONE: cửa sổ này đã đóng."); return h;
        }

        static readonly string[] Types = { "button", "calendar", "checkbox", "combobox", "edit", "link", "image", "item", "list", "menu", "menubar", "menuitem", "progress", "radio", "scrollbar", "slider", "spinner", "status", "tabs", "tab", "text", "toolbar", "tooltip", "tree", "treeitem", "custom", "group", "thumb", "grid", "row", "document", "splitbutton", "window", "pane", "header", "headeritem", "table", "titlebar", "separator", "zoom", "appbar" };
        static string TypeName(int t) { return t >= 50000 && t < 50000 + Types.Length ? Types[t - 50000] : "custom"; }
        static Dictionary<string, object> View(Node n, int parent)
        {
            var d = new Dictionary<string, object> { { "i", n.i }, { "t", n.head ? "headeritem" : TypeName(n.type) } }; if (parent >= 0) d["p"] = parent;
            if (n.name != "") d["n"] = n.name.Length > 600 ? n.name.Substring(0, 600) : n.name; if (n.name.Length > 600) d["nl"] = n.name.Length;
            if (n.label != null) d["l"] = n.label; if (n.modal && n.Seen) d["modal"] = true; if (n.label != null && !n.Field && !n.Box && n.cls != "") d["cls"] = n.cls.Length > 80 ? n.cls.Substring(0, 80) : n.cls; if (n.help != "" && n.help != n.name && !n.help.StartsWith("DataGridView")) d["help"] = n.help.Length > 160 ? n.help.Substring(0, 160) : n.help; if (n.aid != "" && !(n.aid[0] >= '0' && n.aid[0] <= '9')) d["id"] = n.aid; else if (n.aid.Length > 0 && n.aid.Length < 6) d["id"] = n.aid;
            if ((n.canValue || n.Date || n.rich || n.type == 50003) && !n.pwd && !string.IsNullOrEmpty(n.value)) { d["v"] = n.value.Length > 1000 ? n.value.Substring(0, 1000) : n.value; if (n.value.Length > 1000) d["vl"] = n.value.Length; } if (n.hint != null) d["ph"] = n.hint;
            // Ô số đang trống trên trang web: con số Chromium kể kèm là 0, không phải giá trị của ô.
            if (n.canRange && !(n.canValue && (n.fw == "Chrome" || !string.IsNullOrEmpty(n.value)))) d["v"] = n.range;
            if (n.Date) d["date"] = Act.Iso(n); else if (n.cls == "DatePicker") d["date"] = Act.Iso(n).Split(' ')[0]; else if (n.web) d["date"] = Act.WebIso(n.cells); if (n.type == 50003 && n.OnPage) { var o = n.hwnd != IntPtr.Zero ? Act.Few(n.hwnd, 60) : null; if (o == null && n.opts != null && n.opts.Count < 60) o = n.opts; if (o != null) d["opts"] = o; }
            string can = (n.canInvoke ? "i" : "") + (n.canToggle ? "t" : "") + (n.canSelect ? "s" : "") + (n.canExpand ? "e" : "") + (n.canValue && !n.ro ? "v" : "") + (n.canRange ? "r" : "") + (n.canText ? "x" : "") + (n.canScroll ? "c" : ""); if (can != "") d["can"] = can;
            if (n.canToggle) d["on"] = n.toggle == 1; else if (n.type == 50013) d["on"] = n.selected; else if (n.selected) d["sel"] = true; if (n.canExpand) d["open"] = n.expand == 1;
            if (n.rich) d["rich"] = true; if (!n.enabled) d["dis"] = true; if (n.off) d["off"] = true; if (n.far) d["far"] = true; if (n.pwd) d["pwd"] = true; if (n.focus) d["foc"] = true; if (n.Box && n.Native) { d["all"] = true; long rows = n.type == 50023 || n.hwnd == IntPtr.Zero ? 0 : Win.Count(n.hwnd); if (rows > 0) d["count"] = rows; } else if (n.canScroll && (n.Box ? n.OnPage : n.Seen && n.fw == "Chrome"))
            {
                // pg: phần đang hiện chiếm bao nhiêu phần trăm của tất cả, at: đang ở phần trăm nào. Khung nằm ngoài khung nhìn của trang thì Chromium không tính được.
                double at = 0, part = n.far ? 0 : Ui.Part(n, out at); if (part < 99.9) { if (n.Box) d["more"] = true; if (part > 0) { d["pg"] = Math.Round(part, 6); if (n.fw == "Chrome") d["at"] = Math.Round(at, 6); } }
            }
            if (n.Field) d["f"] = true; if (n.Press) d["b"] = true;
            d["r"] = new[] { n.r.left, n.r.top, n.W, n.H }; if (n.fw == "Chrome") d["web"] = true; if (n.top != IntPtr.Zero) d["w"] = n.top.ToInt64(); return d;
        }
        /**
         * Những chỗ cây giao diện không kể gì bên trong: khung ứng dụng tự vẽ, nút không có tên. Chữ ở đó chỉ có trong hình. Lấy 12 chỗ lớn nhất.
         * Trang web thì không kể: trình duyệt đã kể hết chữ, phần còn lại là ảnh. Cửa sổ gần như không có điều khiển nào thì cả cửa sổ là một chỗ như vậy.
         */
        static List<int[]> Blank(Snap s)
        {
            var full = new bool[s.nodes.Count]; int told = 0; foreach (var n in s.nodes) if (!n.off && n.W > 0 && n.H > 0) { if (n.parent >= 0) full[n.parent] = true; if (n.keep) told++; }
            var list = new List<int[]>(); if (told < 6 && !s.modal) { foreach (var t in s.tops) if (!t.iconic) list.Add(new[] { t.r.left, t.r.top, t.r.right - t.r.left, t.r.bottom - t.r.top }); return list; }
            foreach (var n in s.nodes)
            {
                if (n.off || full[n.i] || n.fw == "Chrome" || n.pwd || n.Field) continue; bool mute = n.name == "" && n.help == "" && string.IsNullOrEmpty(n.value);
                bool area = n.W >= 60 && n.H >= 30 && (n.type == 50033 || n.type == 50025 || n.type == 50026 || n.type == 50030 || n.type == 50032 || n.type == 50036 || n.type == 50028); if (area ? (!n.Press || mute) && !Told(s, full, n) : mute && n.Press && n.W >= 40 && n.H >= 16) list.Add(new[] { n.r.left, n.r.top, n.W, n.H });
            }
            list.Sort(delegate(int[] a, int[] b) { return ((long)b[2] * b[3]).CompareTo((long)a[2] * a[3]); }); return list.Count > 12 ? list.GetRange(0, 12) : list;
        }
        /** Khung trống nhưng nằm dưới, hay phủ lên, một trang web hoặc cả một màn hình đã đọc được thành chữ: không phải chỗ tự vẽ, đọc hình chỉ tốn nửa giây. */
        static bool Told(Snap s, bool[] full, Node pane)
        {
            int many = 0, left = int.MaxValue, top = int.MaxValue, right = int.MinValue, low = int.MinValue;
            foreach (var x in s.nodes)
            {
                if (x.fw == "Chrome" && !x.off && (double)Math.Max(0, Math.Min(x.r.right, pane.r.right) - Math.Max(x.r.left, pane.r.left)) * Math.Max(0, Math.Min(x.r.bottom, pane.r.bottom) - Math.Max(x.r.top, pane.r.top)) >= 0.6 * pane.W * pane.H) return true;
                int cx = x.r.left + x.W / 2, cy = x.r.top + x.H / 2; if (x == pane || !x.keep || x.off || full[x.i] || x.name == "" && string.IsNullOrEmpty(x.value) || cx < pane.r.left || cx >= pane.r.right || cy < pane.r.top || cy >= pane.r.bottom) continue;
                many++; left = Math.Min(left, x.r.left); top = Math.Min(top, x.r.top); right = Math.Max(right, x.r.right); low = Math.Max(low, x.r.bottom);
            }
            return many >= 12 && (double)(right - left) * (low - top) >= 0.6 * pane.W * pane.H;
        }
        static Dictionary<string, object> View(Snap s)
        {
            // ups: khung chứa của từng điều khiển, kể cả những khung không tên đã bỏ khỏi danh sách. Cần nó mới biết một nút thuộc dòng nào, khối nào.
            var list = new List<object>(); var near = new int[s.nodes.Count]; var ups = new int[s.nodes.Count];
            foreach (var n in s.nodes) { int up = n.parent < 0 ? -1 : s.nodes[n.parent].keep ? n.parent : near[n.parent]; near[n.i] = up; ups[n.i] = n.parent; if (n.keep) list.Add(View(n, up)); }
            var tops = new List<object>(); foreach (var t in s.tops) tops.Add(new Dictionary<string, object> { { "w", t.h.ToInt64() }, { "title", t.title }, { "cls", t.cls }, { "enabled", t.enabled }, { "main", t.h == s.main } });
            var main = new Top(s.main); return new Dictionary<string, object> { { "id", s.id }, { "w", s.main.ToInt64() }, { "title", main.title }, { "app", main.App }, { "tops", tops }, { "nodes", list }, { "ups", ups }, { "total", s.nodes.Count }, { "blank", Blank(s) }, { "cut", s.cut }, { "modal", s.modal }, { "ms", s.ms } };
        }

        /** Người dùng đang gõ, đang bấm trong chính cửa sổ này thì đợi họ xong, không giành. */
        static void Yield(IntPtr main, int ms)
        {
            for (var sw = Stopwatch.StartNew(); ; Thread.Sleep(100))
            {
                IntPtr f = Win.GetForegroundWindow(); if (f == IntPtr.Zero || Win.GetAncestor(f, 3) != Win.GetAncestor(main, 3) || Win.IdleMs() > 1500) return;
                if (sw.ElapsedMilliseconds > ms) throw new Exception("USER_ACTIVE: người dùng đang làm việc trong cửa sổ này. Chưa bấm gì, thử lại sau.");
            }
        }
        static bool Match(Snap s, List<object> want)
        {
            foreach (object w in want)
            {
                var d = w as Dictionary<string, object>; string t = d == null ? Ui.Clean(w.ToString()) : null; Regex re = d == null ? null : new Regex(Str(d, "re"), Str(d, "flags").Contains("i") ? RegexOptions.IgnoreCase : RegexOptions.None);
                foreach (var n in s.nodes) { if (n.off && !n.far && !n.Field) continue; foreach (string x in new[] { n.name, n.value }) if (!string.IsNullOrEmpty(x) && (re != null ? re.IsMatch(x) : (x == n.name ? x : Ui.Clean(x)).Normalize().Contains(t.Normalize()))) return true; }
            }
            return false;
        }

        /** Những cửa sổ của ứng dụng ngay trước lệnh cuối cùng làm trên một cửa sổ, để biết cửa sổ nào hiện ra sau đó. */
        sealed class Past
        {
            public uint pid; public string cls, name; public bool reading; public long at = Stopwatch.GetTimestamp(); public HashSet<IntPtr> had; public readonly HashSet<IntPtr> told = new HashSet<IntPtr>(); public readonly Dictionary<IntPtr, long> late = new Dictionary<IntPtr, long>();
            /** Cửa sổ tài liệu của Office chỉ được thay bằng cửa sổ của đúng tài liệu ấy. */
            public bool Paper { get { return cls == "XLMAIN" || cls == "OpusApp" || cls == "PPTFrameClass"; } }
            public static string First(string title) { return Regex.Split(title ?? "", @"\s+-\s+")[0].Trim(); }
            public static bool Within(long since, int seconds) { return (Stopwatch.GetTimestamp() - since) / Stopwatch.Frequency < seconds; }
        }
        static readonly Dictionary<IntPtr, Past> before = new Dictionary<IntPtr, Past>(); static readonly Dictionary<IntPtr, IntPtr> raised = new Dictionary<IntPtr, IntPtr>();
        /**
         * Hộp hỏi không thuộc cửa sổ nào mà hiện ra ngay sau một lệnh làm trên cửa sổ này: phần mềm viết bằng Python hay gọi hộp hỏi của Windows từ một luồng riêng, nên cửa sổ chính không bị khóa.
         * Nó đang chờ trả lời thì ứng dụng cũng đang chờ. File Explorer thì không kể: hộp Properties của nó là do người dùng mở.
         */
        internal static bool Raised(IntPtr main, Top t)
        {
            if (t.cls != "#32770" || t.owner != IntPtr.Zero) return false;
            lock (before)
            {
                IntPtr by; if (raised.TryGetValue(t.h, out by)) return by == main; Past p; if (!before.TryGetValue(main, out p) || p.pid != t.pid || p.cls == "CabinetWClass" || p.had.Contains(t.h) || !Past.Within(p.at, 20)) return false;
                if (raised.Count > 200) raised.Clear(); raised[t.h] = main; return true;
            }
        }
        /** Hộp hỏi đang chờ trả lời như vậy, không có thì 0. */
        internal static IntPtr Asking(IntPtr main, List<Top> tops) { foreach (var t in tops) if (t.h != main && t.enabled && Raised(main, t)) return t.h; return IntPtr.Zero; }
        static Past Mark(IntPtr main, uint pid, HashSet<IntPtr> now)
        {
            var self = new Top(main); var p = new Past { pid = pid, cls = self.cls, name = Past.First(self.title), reading = self.title.Contains("Protected View"), had = new HashSet<IntPtr>(now) };
            lock (before)
            {
                // Word chỉ đổi cửa sổ khi lệnh trước đã trả lời xong: cửa sổ hiện ra từ lúc đó mà chưa ai được báo thì trong 10 giây vẫn tính là mới.
                Past last; if (before.TryGetValue(main, out last)) foreach (IntPtr h in now) { long seen; if (last.had.Contains(h) || last.told.Contains(h)) continue; if (!last.late.TryGetValue(h, out seen)) seen = last.at; if (Past.Within(seen, 10)) { p.late[h] = seen; p.had.Remove(h); } }
                if (before.Count > 200) before.Clear(); before[main] = p;
            }
            return p;
        }
        /**
         * Cửa sổ vừa đóng sau một lệnh, và đúng một cửa sổ mới của cùng tiến trình hiện ra thay nó: Excel bỏ chế độ chỉ xem, màn đăng nhập nhường
         * cho cửa sổ chính. Còn cửa sổ khác của ứng dụng thì đó thường chỉ là một cửa sổ con vừa đóng: không chờ lâu.
         * Bỏ chế độ chỉ xem thì Office chắc chắn mở lại tài liệu, có điều máy đang nặng thì mất tới 7 giây.
         */
        static Dictionary<string, object> Next(IntPtr old)
        {
            var r = new Dictionary<string, object>(); Past p; lock (before) if (!before.TryGetValue(old, out p)) return r;
            if (!Past.Within(p.at, p.reading ? 40 : 15) || Win.IsWindow(old) && Win.IsWindowVisible(old)) return r;
            for (var sw = Stopwatch.StartNew(); ; Thread.Sleep(50))
            {
                var born = new List<Top>(); bool left = false;
                foreach (var t in Top.All()) if (t.pid == p.pid && t.IsApp && t.Main) { if (p.had.Contains(t.h)) left = true; else if (!p.Paper || t.cls == p.cls && Past.First(t.title) == p.name) born.Add(t); }
                if (born.Count == 1 && sw.ElapsedMilliseconds > 100) { var t = born[0]; lock (Start.Mine) if (Start.Mine.Contains(old)) Start.Mine.Add(t.h); r["window"] = new Dictionary<string, object> { { "w", t.h.ToInt64() }, { "title", t.title }, { "app", t.App }, { "pid", t.pid } }; return r; }
                if (sw.ElapsedMilliseconds > (p.reading ? 15000 : left ? 500 : 3000)) return r; if (!left) try { using (Process.GetProcessById((int)p.pid)) { } } catch (ArgumentException) { return r; }
            }
        }

        static object Do(Dictionary<string, object> q)
        {
            string op = Str(q, "op");
            if (op == "windows")
            {
                var list = new List<object>(); IntPtr front = Win.GetForegroundWindow();
                foreach (var t in Top.All()) if (t.IsApp) { var d = new Dictionary<string, object> { { "w", t.h.ToInt64() }, { "app", t.App }, { "title", t.title }, { "pid", t.pid } }; if (t.iconic) d["min"] = true; if (t.h == front) d["front"] = true; if (!t.Main) d["owner"] = t.owner.ToInt64(); if (!t.enabled) d["dis"] = true; list.Add(d); }
                return new Dictionary<string, object> { { "windows", list }, { "idle", Win.IdleMs() } };
            }
            if (op == "which") return Start.Which(Str(q, "file"), Str(q, "args"));
            if (op == "open") return Start.Open(Str(q, "file"), Str(q, "args"), Str(q, "dir"), Int(q, "ms", 15000));
            if (op == "heal") { Loan.Heal(); return new Dictionary<string, object>(); }
            if (op == "next") return Next((IntPtr)Convert.ToInt64(q["w"], CultureInfo.InvariantCulture));
            IntPtr main = Hwnd(q); uint pid; Win.GetWindowThreadProcessId(main, out pid);
            if (op == "show") return Stage.Show(main);
            Stage.Enter(main, Yes(q, "restore")); try { return On(op, q, main, pid); } finally { Stage.Leave(main); }
        }
        /** rest: chờ tới khi ứng dụng có gì đổi, tối đa chừng ấy; trang web còn đang chạy hết sức thì tới 5 giây. calm: chờ tới khi nó vẽ xong, tối đa chừng ấy. */
        static void Rest(uint pid, int rest, int calm, bool web)
        {
            if (rest > 0)
            {
                var t = Stopwatch.StartNew(); var toil = web ? new Toil(pid) : null; long most = rest;
                do { Thread.Sleep(10); if (toil != null && t.ElapsedMilliseconds >= most && most < 5000 && toil.Share() > 0.7) most += 200; } while (t.ElapsedMilliseconds < most && Pulse.Quiet(pid) > t.ElapsedMilliseconds + 5);
            }
            if (calm > 0) Pulse.Settle(pid, 20, 60, calm);
        }
        static object On(string op, Dictionary<string, object> q, IntPtr main, uint pid)
        {
            if (op == "look")
            {
                Pulse.Watch(main, pid); if (Yes(q, "restore")) Start.Restore(main); Rest(pid, Int(q, "rest", 0), Int(q, "calm", 0), Win.Web(main)); if (Str(q, "find") != "") return View(Ui.Search(main, Str(q, "find"))); object u; var want = q.TryGetValue("until", out u) && u != null ? new List<object>((IEnumerable<object>)u) : null; int ms = Int(q, "ms", 0); bool gone = Yes(q, "gone");
                for (var sw = Stopwatch.StartNew(); ; )
                {
                    var s = Ui.Look(main, Yes(q, "full"), Int(q, "max", 0)); if (!Win.IsWindow(main)) throw new Exception("GONE: cửa sổ này đã đóng."); if (want == null) { var look = Yes(q, "closer") ? Ui.Restyled(main, ref s, delegate { return Ui.Look(main, Yes(q, "full"), Int(q, "max", 0)); }) : null; var v = View(s); if (look != null) v["look"] = look; return v; } bool hit = Match(s, want) != gone;
                    if (hit || sw.ElapsedMilliseconds >= ms) { var v = View(s); v["hit"] = hit; return v; }
                    // Chờ tới khi ứng dụng có gì đổi, nhưng cứ nửa giây thì đọc lại một lần vì có ứng dụng không báo sự kiện.
                    var rest = Stopwatch.StartNew(); do Thread.Sleep(15); while (rest.ElapsedMilliseconds < 500 && Pulse.Quiet(pid) > rest.ElapsedMilliseconds + 5 && sw.ElapsedMilliseconds < ms); Thread.Sleep(20);
                }
            }
            if (op == "shot") { if (Yes(q, "restore")) Start.Restore(main); object c; int[] crop = null; if (q.TryGetValue("crop", out c) && c != null) { var a = new List<object>((IEnumerable<object>)c); crop = new[] { (int)Convert.ToDouble(a[0]), (int)Convert.ToDouble(a[1]), (int)Convert.ToDouble(a[2]), (int)Convert.ToDouble(a[3]) }; } return Shot.Take(main, Int(q, "max", 1280), Int(q, "grid", 0), crop); }
            if (op == "words")
            {
                if (Yes(q, "restore")) Start.Restore(main); object b; var boxes = new List<Rectangle>(); if (q.TryGetValue("boxes", out b) && b != null) foreach (var box in (IEnumerable)b) { var a = new List<object>((IEnumerable<object>)box); boxes.Add(new Rectangle((int)Convert.ToDouble(a[0]), (int)Convert.ToDouble(a[1]), (int)Convert.ToDouble(a[2]), (int)Convert.ToDouble(a[3]))); }
                return Sight.Words(main, boxes, Yes(q, "closer"));
            }
            if (op == "sheet") return Office.Sheet(main, Str(q, "find"), Int(q, "max", 200));
            if (op == "text" && Yes(q, "closer")) { Snap seen; Ui.Find(Int(q, "id", 0), Int(q, "i", -1), out seen); return new Dictionary<string, object> { { "lit", Ui.Lit(seen) } }; }
            if (op == "text") { Snap from; var n = Ui.Fresh(Ui.Find(Int(q, "id", 0), Int(q, "i", -1), out from)); if (n.pwd) throw new Exception("CREDENTIAL_BLOCKED: không đọc ô mật khẩu."); return new Dictionary<string, object> { { "text", Ui.AllText(n, Int(q, "max", 200000)) } }; }
            object one; lock (locks) { IntPtr root = Win.GetAncestor(main, 3); if (!locks.TryGetValue(root, out one)) { if (locks.Count > 200) locks.Clear(); locks[root] = one = new object(); } }
            if (!Monitor.TryEnter(one, 30000)) throw new Exception("BUSY: việc khác đang điều khiển cửa sổ này.");
            try { return Change(op, q, main, pid); } finally { Monitor.Exit(one); }
        }

        const string Locked = "DISABLED: một hộp thoại đang mở và khóa cửa sổ này. Đọc lại cửa sổ để thấy hộp thoại.";
        static Dictionary<string, object> Change(string op, Dictionary<string, object> q, IntPtr main, uint pid)
        {
            Pulse.Watch(main, pid); Yield(main, Int(q, "yield_ms", 15000)); IntPtr root = Win.GetAncestor(main, 3);
            using (var hold = new Hold(delegate(IntPtr h) { uint p; Win.GetWindowThreadProcessId(h, out p); return p == pid || Win.GetAncestor(h, 3) == root; })) { var r = Change(op, q, main, pid, hold); if (!hold.Same) r["front"] = false; return r; }
        }
        static Dictionary<string, object> Change(string op, Dictionary<string, object> q, IntPtr main, uint pid, Hold hold)
        {
            var r = new Dictionary<string, object>(); Act.Patient = false;
            if (op == "close")
            {
                bool own; lock (Start.Mine) own = Start.Mine.Contains(main) || Int(q, "pid", -1) == (int)pid; if (!own && !Yes(q, "own")) throw new Exception("USER_WINDOW: cửa sổ này mở từ trước, có thể người dùng đang dùng. Chỉ đóng khi họ bảo.");
                // Lệnh đóng gửi tới cửa sổ đang bị hộp thoại khóa vẫn được nhận: ứng dụng sẽ hỏi lưu chồng thêm một lần nữa.
                if (!Win.IsWindowEnabled(main) || Active(main) != main) throw new Exception(Locked);
                Win.Post(main, 0x10, 0, 0); for (var sw = Stopwatch.StartNew(); sw.ElapsedMilliseconds < Int(q, "ms", 2500) && Win.IsWindow(main) && Win.IsWindowVisible(main) && Win.IsWindowEnabled(main); ) Thread.Sleep(25);
                bool shut = !Win.IsWindow(main) || !Win.IsWindowVisible(main); r["closed"] = shut; if (!shut) After(r, main); return r;
            }
            Node n = null; Snap from = null;
            if (q.ContainsKey("i"))
            {
                var old = Ui.Find(Int(q, "id", 0), Int(q, "i", -1), out from); n = Ui.Fresh(old);
                // Danh sách vừa đổi thì cùng một chỗ có thể đã là dòng khác: tên, loại (và nội dung, với một dòng) phải còn y như lúc đọc.
                if (n.type != old.type || n.name != old.name && !(n.Field && old.label != null) && !((n.name == "" || old.name == "") && Ui.IsPlain(n) && n.type != 50020 && n.fw == "Chrome") && !(n.canValue && n.Field) && !(n.rich && (n.name == "" || old.name == "")) || !n.Field && (n.value ?? "") != (old.value ?? "")) throw new Exception("STALE: chỗ này nay là \"" + (n.name.Length > 60 ? n.name.Substring(0, 60) : n.name) + "\", không còn là điều khiển đã đọc.");
                if (op == "set" && n.type == 50030 && n.canValue && (n.value ?? "") != (old.value ?? "")) throw new Exception("STALE: nội dung ở đây đã khác lúc đọc, có thể người dùng vừa sửa hoặc chuyển sang tài liệu khác. Chưa ghi gì, đọc lại rồi làm tiếp.");
                if (n.pwd) throw new Exception("CREDENTIAL_BLOCKED: ô mật khẩu chỉ người dùng tự nhập.");
                if (!n.enabled) throw new Exception("DISABLED: điều khiển này đang bị khóa.");
                if (n.top != IntPtr.Zero && Win.IsWindow(n.top) && !Win.IsWindowEnabled(n.top)) throw new Exception(Locked);
            }
            if (op == "held") { if (n == null) throw new Exception("WINDOW: thiếu ô cần xem."); r["held"] = Ui.Held(n); return r; }
            if ((n == null || n.type != 50011) && !Yes(q, "inside")) Act.Shut(main);
            string value = Str(q, "value"); var had = new HashSet<IntPtr>(); foreach (var t in Top.All()) if (t.pid == pid && t.IsApp) had.Add(t.h); // Word dựng sẵn một khung chưa có tên: chưa tính là đã có
            var past = Mark(main, pid, had); var toil = op != "set" && (n != null ? n.fw == "Chrome" : Win.Web(Active(main))) ? new Toil(pid) : null; IScroll roll = null; bool asks = false;
            Ui.Remember(main, op == "click" ? n : null, from);
            if (op == "click") r["how"] = n != null ? Act.Click(n, Str(q, "how"), main, from) : Point(q, main);
            else if (op == "set")
            {
                if (n == null) throw new Exception("WINDOW: thiếu ô cần điền.");
                object was = null;
                for (int tries = 1; ; tries++)
                {
                    string how = Act.Set(n, value, main, from); r["how"] = how; Pulse.Settle(pid, 5, 15, 250); string want = n.fw == "Chrome" && how == "date" ? Act.Plain(value) : value; r["now"] = Act.Settled(n, want, pid);
                    // Người dùng vừa thu nhỏ cửa sổ giữa chừng: trang web ngừng nhận chữ, mở lại (trong suốt) rồi gõ lại từ đầu.
                    bool small = n.fw == "Chrome" && Win.IsIconic(main) && !Act.Full(r["now"], want), lost = Act.Lost(n, how, want, r["now"]);
                    // Gõ lại mà vẫn hụt y như lần trước thì không phải do rơi chữ, gõ thêm cũng vậy.
                    if (tries > 2 || !small && (!lost || how == "type" && was as string != "" && Equals(was, r["now"]))) break; was = r["now"]; r["again"] = tries; Act.Patient = true;
                    if (small) { Stage.Enter(main, true); Stage.Leave(main); } Act.Still(n, pid); if (n.rich) { Stage.Wake(n.top); Act.Rouse(n); }
                }
                if (Act.Holds(n, value, r["now"])) r["same"] = true;
            }
            else if (op == "keys") { Stage.Wake(Active(main)); if (n != null) Act.Focus(n); IntPtr h = n != null ? Act.Target(n) : Act.Ready(Active(main)); foreach (string k in value.Split(' ')) if (k != "") Act.Chord(h, k); if (Regex.IsMatch(value, @"(^|\s)(ctrl|control)\+s\s*$", RegexOptions.IgnoreCase)) { object saved = Office.Save(main); if (saved != null) r["saved"] = saved; } }
            else if (op == "type") { Stage.Wake(Active(main)); if (n != null) Act.Focus(n); IntPtr h = n != null ? Act.Target(n) : Act.Ready(Active(main)); Act.Type(h, value, n != null && n.rich ? n : null, false); }
            else if (op == "cells") foreach (var x in Office.Write(main, (Dictionary<string, object>)q["cells"], Yes(q, "replace"))) r[x.Key] = x.Value;
            else if (op == "select") r["selected"] = Office.Select(main, value);
            else if (op == "edit") foreach (var x in Office.Edit(main, new List<object>((IEnumerable<object>)q["edits"]))) r[x.Key] = x.Value;
            else if (op == "menu") { var path = value.Split('>'); for (int i = 0; i < path.Length; i++) path[i] = path[i].Trim(); bool done = Act.Menu(Active(main), path); r["done"] = done; if (!done) return r; }
            else if (op == "scroll")
            {
                int dy = Int(q, "dy", 0), x = 0, y = 0; object to; IntPtr top = IntPtr.Zero; roll = n == null ? null : Ui.Pattern<IScroll>(n, 10004); if (roll != null && roll.get_CurrentVerticallyScrollable() == 0) roll = null;
                if (roll == null && !Yes(q, "inside") && (!q.TryGetValue("to", out to) || to == null))
                {
                    RECT b; if (n != null) b = n.r; else Win.GetWindowRect(main, out b); x = Int(q, "x", (b.left + b.right) / 2); y = Int(q, "y", (b.top + b.bottom) / 2); top = n != null ? n.top : Top.At(main, x, y).h;
                    if (Act.Buried(top, x, y)) { Snap now; var box = Act.Roller(main, x, y, dy, out now); if (box != null) { n = box; from = now; roll = Ui.Pattern<IScroll>(n, 10004); } }
                }
                // inside: đưa chính khung này vào khung nhìn của trang, chưa cuộn gì bên trong nó.
                if (n != null && Yes(q, "inside")) Act.Bring(n, from);
                // to: tới thẳng chỗ ấy, tính bằng phần trăm quãng cuộn. Số âm: chỉ hỏi đang ở đâu.
                else if (q.TryGetValue("to", out to) && to != null) { double spot = Convert.ToDouble(to, CultureInfo.InvariantCulture); asks = roll == null || spot < 0; if (!asks && n.fw == "Chrome") Act.Roll(n, roll, spot, from); else if (!asks) roll.SetScrollPercent(-1, Math.Min(100, spot)); }
                // Trang web cuộn từng khung nhìn một, lệnh sau tới sớm thì rơi mất: tính ra phần trăm rồi tới thẳng chỗ cách đây đúng ngần ấy điểm ảnh.
                else if (roll != null && n.fw == "Chrome") { double tall = Act.Range(n, roll, from); Act.Roll(n, roll, roll.get_CurrentVerticalScrollPercent() + (tall > 0 ? 100 * dy / tall : dy < 0 ? -100 : 100), from); }
                else if (roll != null) for (int i = 0; i < Math.Max(1, Math.Abs(dy) / 400); i++) roll.Scroll(2, dy < 0 ? 0 : 3);
                else Act.Wheel(top, x, y, -dy);
            }
            else throw new Exception("OP: không biết lệnh " + op + ".");
            if (op != "scroll") Act.Did(main);
            if (asks && op == "scroll") Rest(pid, Int(q, "ms", 0), 0, n != null && n.fw == "Chrome");
            if ((!asks || q.ContainsKey("box")) && Int(q, "settle", 1) != 0)
            {
                // Danh sách trên trang web nói đúng chỗ từng dòng nên bên gọi tự biết nó đã dựng xong chưa: khỏi chờ lâu ở mỗi trang.
                bool paging = roll != null && n.fw == "Chrome" && q.ContainsKey("box"), brisk = op == "set" || paging;
                // Trang web gộp mọi thứ đổi sau một lệnh lại, chừng 200 ms mới kể một lần: nhìn sớm hơn thì chưa thấy gì.
                int most = Int(q, "settle_ms", 1200); var sw = Stopwatch.StartNew(); Pulse.Settle(pid, brisk ? 5 : Math.Min(most, toil != null && op != "scroll" ? 215 : 40), brisk ? 20 : 70, paging ? 300 : most);
                // Trang web đang chạy hết sức thì chưa kịp báo gì: đợi thêm, kẻo AI tưởng cú bấm không ăn mà bấm lần nữa.
                if (toil != null) while (sw.ElapsedMilliseconds < most && toil.Share() > 0.7) Pulse.Settle(pid, 50, 50, (int)Math.Max(50, most - sw.ElapsedMilliseconds));
            }
            // Trang web cuộn xong mới đổi con số này: hỏi sau khi ứng dụng đã vẽ lại. page: phần đang hiện chiếm bao nhiêu phần trăm cả danh sách.
            if (roll != null) try { r["percent"] = roll.get_CurrentVerticalScrollPercent(); r["page"] = roll.get_CurrentVerticalViewSize(); } catch (COMException) { }
            if (roll != null && q.ContainsKey("box")) r["part"] = View(Ui.Part(main, Ui.Find(Int(q, "id", 0), Int(q, "box", -1), out from)));
            if (op == "click" && n != null && n.type == 50011 && Str(q, "how") == "") try { Act.Shut(main); } catch (COMException x) { if (!Act.Vanished(x)) throw; }
            var born = new List<object>(); IntPtr root = Win.GetAncestor(main, 3); var self = new Top(main); var mine = new HashSet<IntPtr>(); foreach (var t in Top.Group(main)) mine.Add(t.h); foreach (var t in Top.All()) if (t.pid == pid && t.IsApp && !had.Contains(t.h) && !mine.Contains(t.h) && Win.GetAncestor(t.h, 3) != root && (t.cls != "ApplicationFrameWindow" || t.Own == self.Own)) { born.Add(new Dictionary<string, object> { { "w", t.h.ToInt64() }, { "title", t.title }, { "app", t.App }, { "pid", t.pid } }); lock (Start.Mine) Start.Mine.Add(t.h); if (!past.Paper) lock (before) past.told.Add(t.h); }
            if (born.Count > 0) r["opened"] = born;
            if (Yes(q, "after")) After(r, main); int ago = op == "click" ? Ui.Ago(main) : -1; if (ago >= 0) r["ago"] = ago;
            return r;
        }
        /** Đọc lại cửa sổ sau một lệnh đã làm xong. Cửa sổ có thể đang đóng, hay ứng dụng còn đang làm, đúng lúc đọc: đừng để người gọi tưởng lệnh chưa chạy mà bấm thêm lần nữa. */
        static void After(Dictionary<string, object> r, IntPtr main)
        {
            for (var sw = Stopwatch.StartNew(); Win.IsWindow(main) && Win.IsWindowVisible(main); )
                try { var v = View(Ui.Look(main)); if (!Win.IsWindow(main) || !Win.IsWindowVisible(main)) break; r["look"] = v; return; } catch (COMException x) { bool slow = Ui.IsTimeout(x); if (!slow && !Act.Vanished(x)) throw; if (sw.ElapsedMilliseconds > (slow ? 8000 : 2000)) return; Thread.Sleep(50); }
            r["gone"] = true;
        }
        /** Hộp thoại đang mở thì phím và menu thuộc về nó. */
        static IntPtr Active(IntPtr main) { IntPtr p; if (Win.IsWindowEnabled(main)) { p = Asking(main, Top.Group(main)); return p != IntPtr.Zero ? p : main; } p = Win.GetWindow(main, 6); return p != IntPtr.Zero && p != main && Win.IsWindowVisible(p) ? p : main; }
        static string Point(Dictionary<string, object> q, IntPtr main)
        {
            int x = Int(q, "x", int.MinValue), y = Int(q, "y", int.MinValue); if (x == int.MinValue || y == int.MinValue) throw new Exception("WINDOW: thiếu điều khiển hoặc tọa độ.");
            Act.Mouse(Top.At(main, x, y).h, x, y, Str(q, "how") == "right", Str(q, "how") == "double"); return "mouse";
        }
    }
}
