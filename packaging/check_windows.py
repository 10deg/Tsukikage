"""Exercise the unpacked release in isolation, including a restart with a finer DEM."""

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

from PIL import Image


def check(root, command, expected, mode):
    port_file = root / (mode + ".url")
    env = dict(os.environ)
    for key in ("CONFIG", "CACHE", "LOG"):
        env[f"TSUKIKAGE_{key}_DIR"] = str(root / key.lower())
    process = subprocess.Popen(
        [*command, "--service", mode, "--no-browser", "--smoke-seconds", "10",
         "--port-file", str(port_file)],
        cwd=root, env=env, stdin=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 90
        while not port_file.exists():
            if process.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError(f"{mode} did not start (exit {process.poll()})")
            time.sleep(0.2)
        url = port_file.read_text(encoding="utf-8").strip()

        def get(path):
            with urlopen(url + path, timeout=6) as response:
                return response.read()

        api = "api/map/" if mode == "map" else "api/"
        kernels = json.loads(get(api + "ephemeris"))
        loaded = {Path(p).name for p in kernels["loaded"]}
        assert kernels["mode"] == "recent" and len(loaded) == 7 and "pck00011.tpc" in loaded, loaded
        assert Path(kernels["kernel_dir"]).resolve() == (root / "kernels").resolve()
        health = json.loads(get(api + "health"))
        assert health["ok"] and get("static/moon-ui.css")
        if mode == "map":
            assert not health["fallback"], health["fallback_reason"]
            assert health["dem"]["name"] == expected
            assert health["version"] in get("").decode("utf-8")
        else:
            sources = health["data_sources"]
            for field in ("selected", "pyramid_selected"):
                assert Path(sources[field]).name == expected, sources[field]
            sky = json.loads(get("static/cerulea/manifest.json"))
            assert get("static/cerulea/" + sky["scenes"][0]["file"])
            assert get("static/cerulea/twilight.bin") and get("static/cerulea/transmission.bin")
        print(mode, expected, sorted(loaded))
    finally:
        if process.wait(timeout=30):
            raise RuntimeError(f"{mode} failed with exit {process.returncode}")


def main(archive):
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        with ZipFile(archive) as package:
            package.extractall(root)
        command = [str(root / "Tsukikage.exe")]
        kernels = root / "kernels"
        assert not list(kernels.glob("*.tif*"))
        Image.new("F", (720, 360)).save(kernels / "ldem_64.tif")
        check(root, command, "ldem_64.tif", "main")
        Image.new("F", (1440, 720)).save(kernels / "fine.tif")
        check(root, command, "fine.tif", "both")
        check(root, command, "fine.tif", "map")


if __name__ == "__main__":
    main(sys.argv[1])
