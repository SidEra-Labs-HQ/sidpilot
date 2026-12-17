# Accurate local push-to-talk speech for SidPilot: NVIDIA's open Parakeet
# TDT model through sherpa-onnx, on the CPU, fully offline. SidPilot starts
# this once and keeps the model loaded, so a key press only opens the
# microphone and letting go only runs one short decode.
#
# Run as: python -I sherpa-speech.py <model folder>
# stdin, one per line (only SidPilot writes here):
#   apps <JSON array>   first line (accepted for the protocol, not used)
#   start | stop | cancel | quit
#   file <absolute .wav path>   recognize a file (tests only)
# stdout, one JSON object per line:
#   {"ready":true} {"level":0.4} {"text":"...","confidence":1}
#   {"error":"..."}
# The microphone is open only between start and stop or cancel. Audio is
# kept in memory for that one request and never written anywhere.
import json
import os
import re
import sys
import threading
import time
import wave

import numpy as np
import sherpa_onnx
import sounddevice as sd

RATE = 16000
out_lock = threading.Lock()


def emit(**obj):
    with out_lock:
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()


def load(folder):
    def pick(prefix):
        for name in sorted(os.listdir(folder)):
            if name.startswith(prefix) and name.endswith(".onnx"):
                return os.path.join(folder, name)
        raise FileNotFoundError(prefix + "*.onnx in " + folder)

    return sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=pick("encoder"),
        decoder=pick("decoder"),
        joiner=pick("joiner"),
        tokens=os.path.join(folder, "tokens.txt"),
        model_type="nemo_transducer",
        num_threads=max(2, min(8, (os.cpu_count() or 4) // 2)),
        decoding_method="greedy_search",
    )


def decode(recognizer, samples, rate=RATE):
    if samples.size < rate // 10:
        return ""
    stream = recognizer.create_stream()
    stream.accept_waveform(rate, samples)
    recognizer.decode_stream(stream)
    return stream.result.text.strip()


def read_wav(path):
    with wave.open(path, "rb") as w:
        rate, width, channels = w.getframerate(), w.getsampwidth(), w.getnchannels()
        data = w.readframes(w.getnframes())
    if width != 2:
        raise ValueError("16-bit WAV only")
    samples = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768
    if channels > 1:
        samples = samples.reshape(-1, channels).mean(axis=1)
    return samples, rate


class Mic:
    def __init__(self):
        self.blocks = []
        self.stream = None
        self.last_level = 0.0

    def _block(self, data, frames, when, status):
        self.blocks.append(data[:, 0].copy())
        now = time.monotonic()
        if now - self.last_level > 0.1:
            self.last_level = now
            rms = float(np.sqrt(np.mean(data[:, 0] ** 2)))
            emit(level=round(min(1.0, rms * 8), 2))

    def start(self):
        self.cancel()
        self.blocks = []
        self.stream = sd.InputStream(
            samplerate=RATE, channels=1, dtype="float32", blocksize=1600,
            callback=self._block,
        )
        self.stream.start()

    def stop(self):
        if self.stream is None:
            return np.zeros(0, dtype=np.float32)
        # Let the last word land before closing.
        time.sleep(0.15)
        self.cancel()
        audio = np.concatenate(self.blocks) if self.blocks else np.zeros(0, np.float32)
        self.blocks = []
        return audio

    def cancel(self):
        if self.stream is not None:
            try:
                self.stream.stop()
                self.stream.close()
            finally:
                self.stream = None


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        recognizer = load(folder)
        decode(recognizer, np.zeros(RATE // 2, dtype=np.float32))  # warm up
    except Exception as e:  # noqa: BLE001
        emit(error="Speech model: " + str(e))
        return
    mic = Mic()
    first = sys.stdin.readline()  # "apps [...]": nothing to do with it yet
    emit(ready=True)
    for raw in sys.stdin:
        line = raw.strip()
        try:
            if line == "start":
                mic.start()
            elif line == "stop":
                emit(text=decode(recognizer, mic.stop()), confidence=1)
            elif line == "cancel":
                mic.cancel()
            elif line == "quit":
                break
            else:
                m = re.fullmatch(r"file ([A-Za-z]:\\[^\r\n]+\.wav)", line)
                if m:
                    samples, rate = read_wav(m.group(1))
                    emit(text=decode(recognizer, samples, rate), confidence=1)
        except Exception as e:  # noqa: BLE001
            mic.cancel()
            emit(error=str(e))
    mic.cancel()


if __name__ == "__main__":
    main()
