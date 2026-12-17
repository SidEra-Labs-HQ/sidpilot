# Instant push-to-talk speech for SidPilot on Windows, using the offline
# speech recognizer that ships with Windows. No download, no cloud, no
# Whisper. SidPilot starts this once and keeps it loaded, so a key press
# only opens the microphone.
#
# stdin, one per line (only SidPilot writes here):
#   apps <JSON array of app names>   first line: names to listen for
#   start | stop | cancel | quit
#   file <absolute .wav path>        recognize a file (tests only)
# stdout, one JSON object per line:
#   {"ready":true} {"partial":"..."} {"text":"...","confidence":0.5}
#   {"error":"..."}
# The microphone is open only between start and stop or cancel.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @"
using System;
using System.Text;
using System.Speech.Recognition;

public class SidPilotSpeech {
  readonly SpeechRecognitionEngine engine;
  readonly StringBuilder heard = new StringBuilder();
  readonly object gate = new object();
  double confidence = 1;
  bool cancelled;

  public SidPilotSpeech(string[] apps) {
    engine = new SpeechRecognitionEngine(new System.Globalization.CultureInfo("en-US"));
    // Everyday commands first, so app names and verbs are heard right.
    var said = new Choices();
    if (apps.Length > 0) {
      var open = new GrammarBuilder(new Choices("open", "launch", "start", "close"));
      open.Append(new Choices(apps));
      said.Add(open);
    }
    foreach (var lead in new[] { "play", "search for", "search youtube for",
        "set a timer for", "remind me to", "add", "click", "click on",
        "type", "open", "what's", "what is", "turn on", "turn off" }) {
      var g = new GrammarBuilder(lead);
      g.AppendDictation();
      said.Add(g);
    }
    said.Add(new GrammarBuilder(new Choices("pause", "resume", "next song",
        "previous song", "mute", "unmute", "volume up", "volume down",
        "stop", "scroll down", "scroll up", "take a screenshot")));
    var commands = new Grammar(new GrammarBuilder(said)) { Name = "commands", Weight = 1.0f, Priority = 1 };
    var free = new DictationGrammar() { Name = "free", Weight = 0.6f };
    engine.LoadGrammar(commands);
    engine.LoadGrammar(free);
    engine.SpeechHypothesized += (s, e) => Emit("partial", Joined(e.Result.Text), -1);
    engine.SpeechRecognized += (s, e) => {
      lock (gate) {
        if (heard.Length > 0) heard.Append(' ');
        heard.Append(e.Result.Text);
        confidence = Math.Min(confidence, e.Result.Confidence);
      }
    };
    engine.RecognizeCompleted += (s, e) => {
      try { engine.SetInputToNull(); } catch {}
      if (cancelled) return;
      if (e.Error != null) { Emit("error", e.Error.Message, -1); return; }
      string text; double c;
      lock (gate) { text = heard.ToString(); c = confidence; }
      Emit("text", text, c);
    };
  }

  string Joined(string tail) {
    lock (gate) { return heard.Length > 0 ? heard + " " + tail : tail; }
  }

  void Reset() {
    lock (gate) { heard.Clear(); confidence = 1; }
  }

  public void Start() {
    cancelled = true;
    engine.RecognizeAsyncCancel();
    Reset();
    cancelled = false;
    engine.SetInputToDefaultAudioDevice();
    engine.RecognizeAsync(RecognizeMode.Multiple);
  }

  // Ends listening; the words come out once the last phrase is finished.
  public void Stop() { engine.RecognizeAsyncStop(); }

  public void Cancel() {
    cancelled = true;
    engine.RecognizeAsyncCancel();
  }

  public void File(string path) {
    Reset();
    cancelled = true;
    engine.SetInputToWaveFile(path);
    var r = engine.Recognize();
    engine.SetInputToNull();
    Emit("text", r == null ? "" : r.Text, r == null ? 0 : r.Confidence);
  }

  static readonly object output = new object();
  public static void Emit(string key, string value, double confidence) {
    var b = new StringBuilder("{\"").Append(key).Append("\":\"");
    foreach (var ch in value ?? "") {
      if (ch == '"' || ch == '\\') b.Append('\\').Append(ch);
      else if (ch < ' ') b.Append(' ');
      else b.Append(ch);
    }
    b.Append('"');
    if (confidence >= 0) b.Append(",\"confidence\":").Append(Math.Round(confidence, 2).ToString(System.Globalization.CultureInfo.InvariantCulture));
    b.Append('}');
    lock (output) { Console.Out.WriteLine(b.ToString()); Console.Out.Flush(); }
  }

  public static void Ready() {
    lock (output) { Console.Out.WriteLine("{\"ready\":true}"); Console.Out.Flush(); }
  }
}
"@

# App names: letters, digits, spaces and a little punctuation, at most 300.
$apps = @()
$first = [Console]::In.ReadLine()
if ($first -and $first.StartsWith("apps ")) {
  try {
    $apps = @(ConvertFrom-Json $first.Substring(5) |
      Where-Object { $_ -is [string] -and $_ -match "^[\p{L}\p{N} .&'+-]{2,40}$" } |
      Select-Object -Unique -First 300)
  } catch { $apps = @() }
}
$speech = [SidPilotSpeech]::new([string[]]$apps)
[SidPilotSpeech]::Ready()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    if ($line -eq "start") { $speech.Start() }
    elseif ($line -eq "stop") { $speech.Stop() }
    elseif ($line -eq "cancel") { $speech.Cancel() }
    elseif ($line -eq "quit") { break }
    elseif ($line -match '^file ([A-Za-z]:\\[^\r\n]+\.wav)$') { $speech.File($Matches[1]) }
  } catch {
    [SidPilotSpeech]::Emit("error", $_.Exception.Message, -1)
  }
}
$speech.Cancel()
