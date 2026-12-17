// What's playing, from Windows' media controls (the same source as the
// volume flyout). A fixed read-only PowerShell script; no user or model
// text is ever passed to it.
const { execFile } = require("node:child_process");

const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${"`"}1' } | Select-Object -First 1
function Await($op, [Type]$type) {
  $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(3000) | Out-Null; $t.Result }
$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$mgr = Await ($mgrType::RequestAsync()) $mgrType
$s = $mgr.GetCurrentSession()
if ($null -eq $s) { '{}'; exit }
$propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$p = Await ($s.TryGetMediaPropertiesAsync()) $propsType
$status = $s.GetPlaybackInfo().PlaybackStatus.ToString()
[pscustomobject]@{ title = $p.Title; artist = $p.Artist; app = $s.SourceAppUserModelId; status = $status } | ConvertTo-Json -Compress
`;

function parse(output) {
  try {
    const d = JSON.parse(String(output).trim() || "{}");
    if (!d || !d.title) return null;
    const app = String(d.app || "")
      .replace(/\.exe$/i, "")
      .replace(/^.*[!\\]/, "")
      .replace(/^(\w)/, (c) => c.toUpperCase());
    return {
      title: String(d.title),
      artist: String(d.artist || ""),
      app,
      playing: d.status === "Playing",
    };
  } catch {
    return null;
  }
}

function nowPlaying(run = execFile) {
  if (process.platform !== "win32") return Promise.resolve(null);
  return new Promise((resolve) => {
    run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 6000 },
      (error, stdout) => resolve(error ? null : parse(stdout)),
    );
  });
}

module.exports = { nowPlaying, parse, script };
