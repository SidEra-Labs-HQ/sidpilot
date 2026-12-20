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
# The cover or video thumbnail the player shares (YouTube in a browser, Spotify).
$thumb = $null
try {
  if ($p.Thumbnail) {
    $streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $st = Await ($p.Thumbnail.OpenReadAsync()) $streamType
    # PowerShell can't see the stream's own interface, so read it as a
    # .NET stream, at most 450 KB.
    $inType = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $in = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@($inType)).Invoke($null, @($st))
    $mem = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 65536
    while (($r = $in.Read($buf, 0, $buf.Length)) -gt 0 -and $mem.Length -lt 450000) { $mem.Write($buf, 0, $r) }
    $in.Dispose()
    if ($mem.Length -gt 0 -and $mem.Length -lt 450000) { $thumb = [Convert]::ToBase64String($mem.ToArray()) }
  }
} catch { $thumb = $null }
# Where playback is, moved on to now while it plays.
$position = $null; $duration = $null
try {
  $tl = $s.GetTimelineProperties()
  $duration = ($tl.EndTime - $tl.StartTime).TotalSeconds
  $position = ($tl.Position - $tl.StartTime).TotalSeconds
  if ($status -eq 'Playing') { $position += ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalSeconds }
} catch { }
[pscustomobject]@{ title = $p.Title; artist = $p.Artist; app = $s.SourceAppUserModelId; status = $status; thumb = $thumb; position = $position; duration = $duration } | ConvertTo-Json -Compress
`;

// A thumbnail as a data: URL, only for real JPEG, PNG, GIF, WebP or BMP
// bytes of a sensible size: never markup such as SVG.
const maxThumb = 600000;
function imageUrl(base64) {
  if (typeof base64 !== "string" || !base64 || base64.length > maxThumb)
    return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const b = Buffer.from(base64.slice(0, 24), "base64");
  const type =
    b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
      ? "jpeg"
      : b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG"
        ? "png"
        : b.toString("latin1", 0, 3) === "GIF"
          ? "gif"
          : b.toString("latin1", 0, 4) === "RIFF" &&
              b.toString("latin1", 8, 12) === "WEBP"
            ? "webp"
            : b[0] === 0x42 && b[1] === 0x4d
              ? "bmp"
              : null;
  return type && `data:image/${type};base64,${base64}`;
}

function parse(output) {
  try {
    const d = JSON.parse(String(output).trim() || "{}");
    if (!d || !d.title) return null;
    const app = String(d.app || "")
      .replace(/\.exe$/i, "")
      .replace(/^.*[!\\]/, "")
      .replace(/^(\w)/, (c) => c.toUpperCase());
    const info = {
      title: String(d.title),
      artist: String(d.artist || ""),
      app,
      playing: d.status === "Playing",
    };
    const art = imageUrl(d.thumb);
    if (art) info.art = art;
    const duration = Number(d.duration);
    const position = Number(d.position);
    // Live streams and players without a timeline get no progress bar.
    if (
      duration > 0 &&
      Number.isFinite(duration) &&
      Number.isFinite(position)
    ) {
      info.duration = Math.round(duration);
      info.position = Math.min(duration, Math.max(0, position));
    }
    return info;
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
      { windowsHide: true, timeout: 6000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => resolve(error ? null : parse(stdout)),
    );
  });
}

module.exports = { nowPlaying, parse, script };
