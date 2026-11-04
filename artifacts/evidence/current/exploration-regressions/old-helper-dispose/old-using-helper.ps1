param([Parameter(Mandatory=$true)][string]$Spec)
$ErrorActionPreference = 'Stop'
try {
  $config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Spec)) | ConvertFrom-Json
  Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
public static class EveryoneCodeJob {
  [StructLayout(LayoutKind.Sequential)] struct Basic { public long PerProcess, PerJob; public uint Flags; public UIntPtr Min, Max; public uint Active; public UIntPtr Affinity; public uint Priority, Scheduling; }
  [StructLayout(LayoutKind.Sequential)] struct IO { public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes; }
  [StructLayout(LayoutKind.Sequential)] struct Extended { public Basic Basic; public IO IO; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob; }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int type, ref Extended info, uint size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  static IntPtr job; static readonly object output = new object(); static long lastPing;
  static void Packet(string value) { lock(output) { Console.Out.WriteLine(value); Console.Out.Flush(); } }
  static void Pump(StreamReader reader, string stream) {
    var buffer = new byte[2048]; int n;
    while((n=reader.BaseStream.Read(buffer,0,buffer.Length))>0) Packet("L|"+stream+"|"+Convert.ToBase64String(buffer,0,n));
  }
  // Windows CommandLineToArgvW quoting; no shell evaluation or string-built command.
  static string Quote(string arg) {
    var value = new StringBuilder("\""); int slashes=0;
    foreach(char c in arg) { if(c=='\\') { slashes++; continue; } if(c=='\"') value.Append('\\',slashes*2+1); else value.Append('\\',slashes); slashes=0; value.Append(c); }
    value.Append('\\',slashes*2); return value.Append('"').ToString();
  }
  public static int Run(string exe, string[] argv, string cwd, int parentId) {
    var parent = Process.GetProcessById(parentId); var parentHandle = parent.Handle;
    job = CreateJobObject(IntPtr.Zero,null); var info = new Extended(); info.Basic.Flags = 0x2000; // KILL_ON_JOB_CLOSE; breakaway forbidden
    if(job==IntPtr.Zero || !SetInformationJobObject(job,9,ref info,(uint)Marshal.SizeOf(typeof(Extended))) || !AssignProcessToJobObject(job,Process.GetCurrentProcess().Handle)) throw new InvalidOperationException("job containment unavailable");
    lastPing = DateTime.UtcNow.Ticks;
    Task.Run(() => { parent.WaitForExit(); Environment.Exit(125); });
    Task.Run(() => { while(Console.In.ReadLine()!=null) Interlocked.Exchange(ref lastPing,DateTime.UtcNow.Ticks); Environment.Exit(125); });
    Task.Run(() => { while(true) { Thread.Sleep(250); if(new TimeSpan(DateTime.UtcNow.Ticks-Interlocked.Read(ref lastPing)).TotalSeconds>3) Environment.Exit(125); } });
    var args = new StringBuilder(); foreach(string arg in argv) { if(args.Length>0) args.Append(' '); args.Append(Quote(arg)); }
    var start = new ProcessStartInfo(exe,args.ToString()) { WorkingDirectory=cwd, UseShellExecute=false, CreateNoWindow=true, RedirectStandardOutput=true, RedirectStandardError=true, RedirectStandardInput=true, StandardOutputEncoding=new UTF8Encoding(false), StandardErrorEncoding=new UTF8Encoding(false) };
    // This helper exits immediately after Run. Do not Dispose Process/its
    // redirected readers here: a descendant may still own a pipe writer, and
    // Dispose can wait forever for Pump's blocked read. Environment.Exit closes
    // the Job Object and every remaining descendant/handle at the OS boundary.
    using(var process = Process.Start(start)) {
      process.StandardInput.Close();
      var stdout = Task.Run(() => Pump(process.StandardOutput,"stdout")); var stderr = Task.Run(() => Pump(process.StandardError,"stderr"));
      while(!process.WaitForExit(300)) {
        try { process.Refresh(); Packet("R|"+process.Id+"|"+(long)process.TotalProcessorTime.TotalMilliseconds+"|"+process.WorkingSet64); } catch { }
      }
      // Descendants keeping pipes open cannot prevent timeout/cancellation: the host still owns this Job Object.
      Task.WaitAll(new Task[] { stdout,stderr },1000); Packet("X|"+process.ExitCode); return process.ExitCode;
    }
  }
}
'@
  $argv = [string[]]@($config.argv)
  $exitCode = [EveryoneCodeJob]::Run([string]$config.executable, $argv, [string]$config.cwd, [int]$config.parentPid)
  [Environment]::Exit($exitCode)
} catch {
  [Console]::Out.WriteLine('E|Windows process containment or launch failed; inspect registered executable and host policy')
  [Console]::Out.Flush()
  [Environment]::Exit(126)
}
