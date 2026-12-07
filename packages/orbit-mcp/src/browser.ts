import { spawn } from "node:child_process";

/**
 * Safely opens an HTTP(S) URL in the user's default system browser without shell interpolation.
 */
export function openSystemBrowser(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return Promise.resolve(false);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return Promise.resolve(false);
  }
  const safeUrl = parsed.toString();

  return new Promise((resolve) => {
    try {
      let child;
      if (process.platform === "win32") {
        // Pass URL via env var to avoid any cmd.exe / PowerShell metacharacter splitting on '&' or quotes
        child = spawn(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", "Start-Process $env:ORBIT_OPEN_URL"],
          {
            env: { ...process.env, ORBIT_OPEN_URL: safeUrl },
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          }
        );
      } else if (process.platform === "darwin") {
        child = spawn("open", [safeUrl], {
          detached: true,
          stdio: "ignore",
        });
      } else {
        child = spawn("xdg-open", [safeUrl], {
          detached: true,
          stdio: "ignore",
        });
      }

      child.once("error", () => resolve(false));
      child.unref();
      resolve(true);
    } catch {
      resolve(false);
    }
  });
}
