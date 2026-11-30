"""Run fixed Whistle and Needle fixtures through the native Cactus bridge."""
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import time
import wave

bridge = Path(sys.argv[1]).resolve()
inputs = Path(sys.argv[2])
inputs.mkdir(parents=True, exist_ok=True)
fixture = Path("fixture")
schema = subprocess.check_output(["node", "--input-type=module", "-e",
    "import {tools} from './workspace/tools.mjs'; console.log(JSON.stringify(tools));"])
(inputs / "schema").write_bytes(schema)


def reply(process):
    header = process.stdout.readline().decode("ascii").split()
    if len(header) != 3:
        raise RuntimeError("Missing Cactus bridge response")
    success, elapsed, count = header
    size = int(count)
    if not 0 <= size <= 16 * 1024 * 1024:
        raise RuntimeError("Invalid Cactus bridge response length")
    body = process.stdout.read(size).decode("utf-8")
    if success != "1":
        raise RuntimeError(body)
    return float(elapsed), body


def invoke(process, command, payload):
    (inputs / "payload").write_bytes(payload)
    started = time.perf_counter_ns()
    process.stdin.write(command.encode("ascii") + b"\n")
    process.stdin.flush()
    elapsed, raw = reply(process)
    return {
        "raw": raw, "inferenceMs": elapsed,
        "totalMs": (time.perf_counter_ns() - started) / 1_000_000,
    }


report = {"runtime": "Cactus native C API 4.2.2", "host": os.uname()._asdict() if hasattr(os.uname(), "_asdict") else list(os.uname()), "results": []}
try:
    for model, mask in (("whistle", "2"), ("needle3", "1")):
        model_path = Path(model + ".cact")
        before = time.perf_counter_ns()
        shutil.copyfile(model_path, inputs / "weights")
        copy_ms = (time.perf_counter_ns() - before) / 1_000_000
        with subprocess.Popen([bridge, "model", mask], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
            initialization, _ = reply(process)
            record = {"model": model, "modelBytes": model_path.stat().st_size, "stageMs": copy_ms,
                      "initializationMs": initialization, "trials": []}
            report["results"].append(record)
            if model == "whistle":
                with wave.open(str(fixture / "whistle.wav"), "rb") as stream:
                    if (stream.getframerate(), stream.getnchannels(), stream.getsampwidth()) != (16000, 1, 2):
                        raise ValueError("Require 16 kHz, mono, 16-bit PCM")
                    pcm = stream.readframes(stream.getnframes())
                payload = b"".join(struct.pack("<f", value / 32768) for (value,) in struct.iter_unpack("<h", pcm))
                record["trials"].append(invoke(process, "transcribe", payload))
            else:
                for trial in json.loads((fixture / "needle.json").read_text()):
                    response = invoke(process, "propose", trial["prompt"].encode())
                    proposals = json.loads(response["raw"]).get("function_calls", [])
                    response["match"] = proposals == [trial["expected"]]
                    record["trials"].append({**trial, **response})
            process.stdin.close()
            if process.wait() != 0:
                raise RuntimeError("Native Cactus process failed")
finally:
    for name in ("weights", "payload", "schema"):
        (inputs / name).unlink(missing_ok=True)
    print(json.dumps(report, indent=2))
