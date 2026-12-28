/**
 * Windows deletes for good, without a word, when a drive has no recycle bin, when the bin is turned
 * off or when the folder is too big for it. Only a progress sink hears about that before it
 * happens, so this asks the shell with one and stops there. The folder arrives in a variable of the
 * environment, never as part of the script.
 */
export const RECYCLE_PATH_VARIABLE = "CONCORDIA_RECYCLE_PATH";

export const WINDOWS_RECYCLE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;

[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellItem { }

[ComImport, Guid("04b0f1a7-9490-44bc-96e1-4296a31252e2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ISink {
  [PreserveSig] int StartOperations();
  [PreserveSig] int FinishOperations(int result);
  [PreserveSig] int PreRenameItem(uint flags, IntPtr item, IntPtr name);
  [PreserveSig] int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr created);
  [PreserveSig] int PreMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name);
  [PreserveSig] int PostMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created);
  [PreserveSig] int PreCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name);
  [PreserveSig] int PostCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created);
  [PreserveSig] int PreDeleteItem(uint flags, IntPtr item);
  [PreserveSig] int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr created);
  [PreserveSig] int PreNewItem(uint flags, IntPtr folder, IntPtr name);
  [PreserveSig] int PostNewItem(uint flags, IntPtr folder, IntPtr name, IntPtr template, uint attributes, int result, IntPtr created);
  [PreserveSig] int UpdateProgress(uint total, uint done);
  [PreserveSig] int ResetTimer();
  [PreserveSig] int PauseTimer();
  [PreserveSig] int ResumeTimer();
}

[ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IFileOperation {
  uint Advise(ISink sink);
  void Unadvise(uint cookie);
  void SetOperationFlags(uint flags);
  void SetProgressMessage(IntPtr unused);
  void SetProgressDialog(IntPtr unused);
  void SetProperties(IntPtr unused);
  void SetOwnerWindow(IntPtr window);
  void ApplyPropertiesToItem(IntPtr unused);
  void ApplyPropertiesToItems(IntPtr unused);
  void RenameItem(IntPtr a, IntPtr b, IntPtr c);
  void RenameItems(IntPtr a, IntPtr b);
  void MoveItem(IntPtr a, IntPtr b, IntPtr c, IntPtr d);
  void MoveItems(IntPtr a, IntPtr b);
  void CopyItem(IntPtr a, IntPtr b, IntPtr c, IntPtr d);
  void CopyItems(IntPtr a, IntPtr b);
  void DeleteItem(IShellItem item, IntPtr sink);
  void DeleteItems(IntPtr items);
  void NewItem(IntPtr a, uint b, IntPtr c, IntPtr d, IntPtr e);
  [PreserveSig] int PerformOperations();
  [return: MarshalAs(UnmanagedType.Bool)] bool GetAnyOperationsAborted();
}

public class Sink : ISink {
  public bool NoBin, Recycled;
  public int Result;
  public int StartOperations() { return 0; }
  public int FinishOperations(int result) { return 0; }
  public int PreRenameItem(uint flags, IntPtr item, IntPtr name) { return 0; }
  public int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr created) { return 0; }
  public int PreMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name) { return 0; }
  public int PostMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created) { return 0; }
  public int PreCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name) { return 0; }
  public int PostCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created) { return 0; }
  // TSF_DELETE_RECYCLE_IF_POSSIBLE is missing when the item would be deleted for good.
  public int PreDeleteItem(uint flags, IntPtr item) {
    if ((flags & 0x80) != 0) return 0;
    NoBin = true;
    return unchecked((int)0x80004004);
  }
  public int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr created) {
    Result = result;
    Recycled = created != IntPtr.Zero;
    return 0;
  }
  public int PreNewItem(uint flags, IntPtr folder, IntPtr name) { return 0; }
  public int PostNewItem(uint flags, IntPtr folder, IntPtr name, IntPtr template, uint attributes, int result, IntPtr created) { return 0; }
  public int UpdateProgress(uint total, uint done) { return 0; }
  public int ResetTimer() { return 0; }
  public int PauseTimer() { return 0; }
  public int ResumeTimer() { return 0; }
}

public static class RecycleBin {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid id, out IShellItem item);

  // Network places and removable drives have no recycle bin. The sink below also covers a bin that
  // is turned off or too small; this check does not depend on it.
  static bool HasFixedDrive(string path) {
    string root = Path.GetPathRoot(path);
    return root.Length == 3 && root[1] == ':' && new DriveInfo(root).DriveType == DriveType.Fixed;
  }

  public static string Move(string path) {
    if (!HasFixedDrive(path)) return "no-recycle-bin";
    Guid id = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
    IShellItem item;
    SHCreateItemFromParsingName(path, IntPtr.Zero, ref id, out item);
    IFileOperation operation = (IFileOperation)Activator.CreateInstance(
      Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
    // Undo, recycle on delete, stop at the first error, and never a window.
    operation.SetOperationFlags(0x20000000 | 0x00080000 | 0x00100000 | 0x0614 | 0x40);
    Sink sink = new Sink();
    operation.Advise(sink);
    operation.DeleteItem(item, IntPtr.Zero);
    int code = operation.PerformOperations();
    if (sink.NoBin) return "no-recycle-bin";
    if (sink.Recycled) return "recycled";
    if (code >= 0) code = sink.Result;
    // Access denied, sharing or lock violation, as Windows and as its copy engine report them.
    switch (unchecked((uint)code)) {
      case 0x80070005: case 0x80070020: case 0x80070021:
      case 0x80270021: case 0x80270022: case 0x80270027: case 0x80270028:
        return "in-use";
    }
    return "failed " + code.ToString("x8");
  }
}
'@
[Console]::Out.Write([RecycleBin]::Move($env:${RECYCLE_PATH_VARIABLE}))
`;
