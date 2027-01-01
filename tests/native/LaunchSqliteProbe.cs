// Test harness only; not linked into the shipped application.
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

class LaunchSqliteProbe
{
    [MTAThread]
    static int Main(string[] args)
    {
        try
        {
            uint processId;
            var manager = (IApplicationActivationManager)new ApplicationActivationManager();
            int result = manager.ActivateApplication(args[0], args[1], 0, out processId);
            if (result < 0)
            {
                Console.Error.WriteLine("Application activation failed: HRESULT 0x{0:X8}", result);
                return 1;
            }
            Console.WriteLine(processId);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("Activation harness failed: {0}, HRESULT 0x{1:X8}", error.GetType().FullName, error.HResult);
            return 1;
        }
    }
}
