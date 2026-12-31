// Launch only the separately registered UI verification package.
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
class ApplicationActivationManager { }

[ComImport, Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager
{
    [PreserveSig]
    int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appId,
        [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint processId);
    [PreserveSig]
    int ActivateForFile(IntPtr appId, IntPtr itemArray, IntPtr verb, out uint processId);
    [PreserveSig]
    int ActivateForProtocol(IntPtr appId, IntPtr itemArray, out uint processId);
}

class LaunchProbe
{
    [MTAThread]
    static int Main()
    {
        uint processId;
        var manager = (IApplicationActivationManager)new ApplicationActivationManager();
        int result = manager.ActivateApplication("BingtangXH-HRTTrackerWinRT.NativeProbe_j9gfswm1v8pve!App", "", 0, out processId);
        return result;
    }
}
