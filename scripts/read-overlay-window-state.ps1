param([Parameter(Mandatory = $true)][int]$TargetProcessId)

# Read-only Win32 diagnostics: no injected input, process-memory access,
# window mutation, text capture, user settings or credentials.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class RonovaWindowReadOnly {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint process);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder b, int n);
  public class Record {
    public string Handle, Parent, Class, ExStyle, Style;
    public bool Visible, Enabled, Transparent, Layered, NoActivate, Topmost, CursorInside;
    public int Left, Top, Width, Height;
  }
  static Record Read(IntPtr h, IntPtr parent) {
    uint ex=unchecked((uint)GetWindowLongW(h,-20)), st=unchecked((uint)GetWindowLongW(h,-16));
    RECT r; GetWindowRect(h,out r); POINT p; GetCursorPos(out p);
    var name=new StringBuilder(256); GetClassNameW(h,name,256);
    return new Record { Handle=h.ToInt64().ToString(), Parent=parent.ToInt64().ToString(), Class=name.ToString(),
      ExStyle="0x"+ex.ToString("X8"), Style="0x"+st.ToString("X8"), Visible=IsWindowVisible(h), Enabled=IsWindowEnabled(h),
      Transparent=(ex&0x20)!=0, Layered=(ex&0x80000)!=0, NoActivate=(ex&0x8000000)!=0, Topmost=(ex&8)!=0,
      Left=r.left, Top=r.top, Width=r.right-r.left, Height=r.bottom-r.top,
      CursorInside=p.x>=r.left && p.x<r.right && p.y>=r.top && p.y<r.bottom };
  }
  public static Record[] ForProcess(uint target) {
    var records=new List<Record>();
    EnumWindows((h,p)=>{
      uint process; GetWindowThreadProcessId(h,out process);
      if(process!=target) return true;
      var row=Read(h,IntPtr.Zero);
      if(row.Width<=0 || row.Height<=0) return true;
      records.Add(row);
      EnumChildWindows(h,(c,q)=>{records.Add(Read(c,h));return true;},IntPtr.Zero);
      return true;
    },IntPtr.Zero);
    return records.ToArray();
  }
}
'@
[RonovaWindowReadOnly]::ForProcess($TargetProcessId) | ConvertTo-Json -Depth 4
