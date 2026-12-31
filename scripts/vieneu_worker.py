"""One local model per worker. Only JSON responses go to stdout."""
import contextlib
import json
import sys
from pathlib import Path

output = sys.stdout
with contextlib.redirect_stdout(sys.stderr):
    from vieneu import Vieneu

    model = Vieneu(backend="onnx")
    names = [name for _, name in model.list_preset_voices()]
    if "--setup" in sys.argv:
        audio = model.infer("Xin chào Việt Nam.", voice=names[0])
        if not len(audio):
            raise RuntimeError("Không nhận được âm thanh từ VieNeu")
        Path("voices.json").write_text(json.dumps(names), encoding="utf-8")
        print("VieNeu:", ", ".join(names))
        sys.exit(0)

    for line in sys.stdin:
        try:
            request = json.loads(line)
            if request["voice"] not in names:
                raise ValueError("Tên giọng VieNeu không hợp lệ.")
            audio = model.infer(request["text"], voice=request["voice"])
            model.save(audio, request["file"])
            result = {"ok": True}
        except Exception as exc:
            result = {"error": str(exc)[:300]}
        print(json.dumps(result), file=output, flush=True)
