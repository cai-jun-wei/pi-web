import childProcess from "child_process";
import { sanitizeProjectCommandEnvironment } from "./project-command-env";
import { windowsPathForWsl, wslDistroName } from "./open-in-file-manager";

/** Build an OS association request, never a shell command containing a path. */
export function fileOpenCommand(platform: string, target: string, env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] } | null {
  const distro = platform === "linux" ? wslDistroName(env) : "";
  if (distro) return fileOpenCommand("win32", windowsPathForWsl(target, distro), env);
  if (platform === "win32") {
    // ShellExecute reports missing associations, unlike Explorer's process exit
    // code. Encode data separately so quotes, Unicode and PowerShell syntax in
    // a filename are never evaluated. -NoProfile keeps user scripts out.
    const encodedPath = Buffer.from(target, "utf8").toString("base64");
    const script = `$ErrorActionPreference = 'Stop'; try {
      $start = New-Object System.Diagnostics.ProcessStartInfo;
      $start.FileName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPath}'));
      $start.UseShellExecute = $true;
      $start.Verb = 'open';
      [void][System.Diagnostics.Process]::Start($start);
    } catch {
      $failure = $_.Exception;
      while ($failure.InnerException) { $failure = $failure.InnerException }
      if ($failure.NativeErrorCode -eq 1155 -or $failure.NativeErrorCode -eq 31) {
        [Console]::Error.Write('no-associated-application');
      } else { [Console]::Error.Write('open-failed') }
      exit 1;
    }`;
    return { command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")] };
  }
  if (platform === "darwin") return { command: "open", args: [target] };
  if (platform === "linux") return { command: "xdg-open", args: [target] };
  return null;
}

/** Resolves when the OS accepts the request, not when the user closes the app. */
export async function launchDefaultApplication(target: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const spec = fileOpenCommand(platform, target, env);
  if (!spec) throw new Error("unsupported-platform");
  await new Promise<void>((resolve, reject) => {
    childProcess.execFile(spec.command, spec.args, {
      windowsHide: true,
      timeout: 15_000,
      maxBuffer: 64 * 1024,
      env: sanitizeProjectCommandEnvironment(env, platform),
    }, (error, _stdout, stderr) => {
      if (!error) return resolve();
      // xdg-open uses 3 when no opener is installed; macOS reports the
      // LaunchServices association error as -10814. Keep API errors stable.
      const noAssociation = stderr.trim() === "no-associated-application"
        || (platform === "linux" && !wslDistroName(env) && error.code === 3)
        || (platform === "darwin" && stderr.includes("-10814"));
      reject(new Error(noAssociation ? "no-associated-application" : "open-failed"));
    });
  });
}
