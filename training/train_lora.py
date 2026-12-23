"""用一批圖片訓練 LoRA（SD 1.5 類模型），輸出可匯入「本機 AI 繪圖」的 .safetensors 檔。

訓練工具是開源的 kohya-ss/sd-scripts（Apache-2.0），版本鎖定。
這個檔案同時用在兩個地方：
- training/train_lora.ipynb：給使用者在 Google Colab 使用（由 build_notebook.py 產生）
- .github/workflows/training.yml：在 GitHub Actions 用 CPU 真的訓練幾步，確認整個流程能用
"""

import argparse
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

SD_SCRIPTS_REPO = "https://github.com/kohya-ss/sd-scripts"
SD_SCRIPTS_COMMIT = "88ff6b5391e89822d0463df8769591273d0d28b1"  # v0.13.1

# 自動標註圖片內容的模型（SmilingWolf/wd-vit-tagger-v3，Apache-2.0）
TAGGER_REPO = "SmilingWolf/wd-vit-tagger-v3"
TAGGER_URL = f"https://huggingface.co/{TAGGER_REPO}/resolve/7f6b584d0bd3f55c4531f14ba3d4761b2bccdc0f/"
TAGGER_FILES = {
    "model.onnx": "35f23693620b668f4d53fd3c62bf65e40af739bc52c7eb0fbc49258b58d065b6",
    "selected_tags.csv": "298633d94d0031d2081c0893f29c82eab7f0df00b08483ba8f29d1e979441217",
}

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
MIN_IMAGES = 5


class TrainingError(Exception):
    """可以直接顯示給使用者看的錯誤"""


def check_trigger(trigger: str) -> str:
    trigger = trigger.strip()
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{2,30}", trigger):
        raise TrainingError("觸發詞請用 3 到 31 個英文字母、數字或底線，並以英文字母開頭，例如 mychar。")
    return trigger


def default_steps(image_count: int) -> int:
    """圖片越多練越久，但限制在免費顯示卡能負擔的範圍"""
    return min(1600, max(600, image_count * 50))


def collect_images(sources: list[Path], out: Path) -> tuple[int, list[str]]:
    """把圖片（或 zip 裡的圖片）轉成 PNG 放進 out，回傳張數與無法使用的檔名"""
    from PIL import Image, ImageOps

    out.mkdir(parents=True, exist_ok=True)
    count, skipped = 0, []

    def add(stream, name: str) -> None:
        nonlocal count
        try:
            image = ImageOps.exif_transpose(Image.open(stream)).convert("RGBA")
        except Exception:  # Pillow 對壞檔會丟出多種例外
            skipped.append(name)
            return
        # 透明背景補成白色，否則會變成黑色
        flat = Image.new("RGB", image.size, "white")
        flat.paste(image, mask=image.getchannel("A"))
        count += 1
        flat.save(out / f"{count:04d}.png")

    for source in sources:
        if source.suffix.lower() == ".zip":
            with zipfile.ZipFile(source) as z:
                for info in z.infolist():
                    name = Path(info.filename).name
                    if Path(name).suffix.lower() in IMAGE_EXTENSIONS and not name.startswith("."):
                        with z.open(info) as f:
                            add(f, name)
        elif source.suffix.lower() in IMAGE_EXTENSIONS:
            add(source, source.name)
        else:
            skipped.append(source.name)
    return count, skipped


def download(url: str, dest: Path, sha256: str) -> None:
    """下載並核對 SHA-256；已下載過就不重複下載"""
    if dest.exists():
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    digest = hashlib.sha256()
    request = urllib.request.Request(url, headers={"User-Agent": "local-ai-painter"})
    with urllib.request.urlopen(request, timeout=60) as r, open(part, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
            digest.update(chunk)
    if digest.hexdigest() != sha256:
        part.unlink()
        raise TrainingError(f"{dest.name} 驗證失敗（實際 SHA-256：{digest.hexdigest()}），請再執行一次。")
    part.rename(dest)


def run(command: list[str], cwd: Path, log: Path, what: str) -> None:
    """執行指令：完整輸出寫入 log，畫面只顯示訓練進度；失敗時印出最後一段"""
    lines: list[str] = []
    progress = False
    # finetune/ 裡的程式會用到上一層的 library，要讓 Python 找得到
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, [str(cwd), os.environ.get("PYTHONPATH")]))}
    with open(log, "a", encoding="utf-8") as f:
        process = subprocess.Popen(
            command,
            cwd=cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            encoding="utf-8",
            errors="replace",
        )
        for line in process.stdout:
            f.write(line)
            lines = [*lines[-39:], line]
            if line.startswith("steps:"):
                progress = True
                print("\r" + line.strip()[:110], end="", flush=True)
        code = process.wait()
    if progress:
        print()
    if code != 0:
        print("".join(lines))
        raise TrainingError(f"{what}失敗。請把上面這段文字截圖回報。")


def setup(work: Path, log: Path) -> Path:
    """下載訓練工具並安裝需要的套件"""
    scripts = work / "sd-scripts"
    if (scripts / ".ready").exists():
        return scripts
    if not scripts.exists():
        run(["git", "init", "-q", str(scripts)], work, log, "準備訓練工具")
    run(["git", "fetch", "-q", "--depth", "1", SD_SCRIPTS_REPO, SD_SCRIPTS_COMMIT], scripts, log, "下載訓練工具")
    run(["git", "checkout", "-q", "FETCH_HEAD"], scripts, log, "下載訓練工具")
    # 「-e .」只是把訓練工具自己裝成套件；我們直接在它的資料夾裡執行，不需要
    wanted = [l for l in (scripts / "requirements.txt").read_text("utf-8").splitlines() if l.strip() != "-e ."]
    requirements = work / "requirements.txt"
    requirements.write_text("\n".join([*wanted, "onnx", "onnxruntime"]), "utf-8")
    run([sys.executable, "-m", "pip", "install", "-q", "-r", str(requirements)], work, log, "安裝套件")
    (scripts / ".ready").touch()
    return scripts


def write_captions(scripts: Path, work: Path, images: Path, trigger: str, log: Path) -> None:
    """自動標註每張圖的內容，並在最前面加上觸發詞"""
    models = work / "tagger"
    for name, sha256 in TAGGER_FILES.items():
        download(TAGGER_URL + name, models / TAGGER_REPO.replace("/", "_") / name, sha256)
    command = [sys.executable, "finetune/tag_images_by_wd14_tagger.py", str(images), "--onnx"]
    command += ["--repo_id", TAGGER_REPO, "--model_dir", str(models), "--remove_underscore"]
    # 不要標出「像哪個現成角色」，否則新角色會和舊角色混在一起
    command += ["--thresh", "0.35", "--character_threshold", "1.1"]
    run(command, scripts, log, "標註圖片")
    for image in sorted(images.glob("*.png")):
        caption = image.with_suffix(".txt")
        tags = caption.read_text("utf-8").strip() if caption.exists() else ""
        caption.write_text(f"{trigger}, {tags}" if tags else trigger, "utf-8")


def train(
    sources: list[Path],
    name: str,
    trigger: str,
    model: dict,
    work: Path,
    steps: int = 0,
    resolution: int = 512,
    cpu: bool = False,
) -> Path:
    """訓練並回傳 LoRA 檔案路徑。model 是 catalog/models.json 裡的一筆資料"""
    trigger = check_trigger(trigger)
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .") or trigger
    work = work.resolve()
    work.mkdir(parents=True, exist_ok=True)
    log = work / "training.log"

    # 每次都用新的資料夾，避免混到上一次的圖片
    run_id = sum(1 for _ in work.glob("run-*")) + 1
    folder = work / f"run-{run_id}"
    images = folder / "images"
    count, skipped = collect_images(sources, images)
    if skipped:
        print("這些檔案無法使用，已略過：" + "、".join(skipped))
    if count < MIN_IMAGES:
        raise TrainingError(f"可用的圖片只有 {count} 張，至少需要 {MIN_IMAGES} 張（建議 15 到 30 張）。")
    steps = steps or default_steps(count)
    print(f"共 {count} 張圖片，訓練 {steps} 步。")

    print("1/4 準備訓練工具…")
    scripts = setup(work, log)
    print(f"2/4 下載模型 {model['name']}…")
    checkpoint = work / "models" / model["file"]
    download(model["url"], checkpoint, model["sha256"])
    print("3/4 自動標註圖片內容…")
    write_captions(scripts, work, images, trigger, log)

    batch = 1 if cpu else 2
    config = folder / "dataset.toml"
    # JSON 字串也是合法的 TOML 字串。重複次數讓每一輪至少約 200 張，減少每輪重新讀取的時間
    config.write_text(
        f"""[general]
caption_extension = ".txt"
shuffle_caption = true
keep_tokens = 1

[[datasets]]
resolution = {resolution}
batch_size = {batch}
enable_bucket = true
bucket_no_upscale = true

  [[datasets.subsets]]
  image_dir = {json.dumps(str(images))}
  num_repeats = {math.ceil(200 / count)}
""",
        "utf-8",
    )
    print("4/4 開始訓練…")
    options = {
        "pretrained_model_name_or_path": checkpoint,
        "dataset_config": config,
        "output_dir": folder / "output",
        "output_name": name,
        "save_model_as": "safetensors",
        "save_precision": "fp16",
        "network_module": "networks.lora",
        "network_dim": 16,
        "network_alpha": 8,
        "unet_lr": 5e-4,
        "text_encoder_lr": 1e-4,
        "lr_scheduler": "cosine",
        "max_train_steps": steps,
        "optimizer_type": "AdamW" if cpu else "AdamW8bit",
        "mixed_precision": "no" if cpu else "fp16",
        "seed": 42,
        "metadata_title": name,
        "metadata_trigger_phrase": trigger,
    }
    command = [sys.executable, "-m", "accelerate.commands.launch", "--num_processes", "1", "--num_machines", "1"]
    command += ["--mixed_precision", options["mixed_precision"], "--dynamo_backend", "no"]
    command += ["--cpu"] if cpu else []
    command += ["train_network.py", "--sdpa", "--cache_latents", "--gradient_checkpointing"]
    for key, value in options.items():
        command += [f"--{key}", str(value)]
    run(command, scripts, log, "訓練")

    result = folder / "output" / f"{name}.safetensors"
    if not result.exists():
        raise TrainingError("訓練結束了，但找不到結果檔案。")
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--images", type=Path, required=True, help="圖片資料夾")
    parser.add_argument("--name", required=True)
    parser.add_argument("--trigger", required=True)
    parser.add_argument("--base", default="aam-anime", help="catalog/models.json 裡的模型 id")
    parser.add_argument("--work", type=Path, default=Path("training-work"))
    parser.add_argument("--steps", type=int, default=0)
    parser.add_argument("--resolution", type=int, default=512)
    parser.add_argument("--cpu", action="store_true")
    args = parser.parse_args()
    catalog = json.loads((Path(__file__).parent.parent / "catalog" / "models.json").read_text("utf-8"))
    model = next(m for m in catalog["models"] if m["id"] == args.base)
    result = train(
        sorted(args.images.iterdir()), args.name, args.trigger, model, args.work, args.steps, args.resolution, args.cpu
    )
    print(f"完成：{result}")


if __name__ == "__main__":
    try:
        main()
    except TrainingError as e:
        sys.exit(f"錯誤：{e}")
