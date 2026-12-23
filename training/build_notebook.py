"""由 train_lora.py 與 catalog/models.json 產生 train_lora.ipynb。

筆記本必須是單一檔案，使用者在 Colab 打開就能用，所以把程式與模型清單直接放進去。
修改 train_lora.py 或模型清單後要重新執行；加上 --check 只檢查是否已更新（CI 使用）。
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "train_lora.ipynb"

INTRO = """# 用自己的圖片訓練角色或畫風（LoRA）

在 Google 的免費電腦上訓練，完成後會得到一個 `.safetensors` 檔，匯入「本機 AI 繪圖」的「LoRA」頁就能使用。

**開始前請知道**
- 你選的圖片會**上傳到 Google 的電腦**，不再只留在你自己的電腦。這台電腦關閉後檔案會刪除。不想外流的圖片請不要使用。
- 只使用你有權使用的圖片。不要用真人照片製作假照片，Google Colab 也禁止這種用途。
- 免費顯示卡有使用量限制，Google 不公布確切數字，也可能暫時借不到。

**圖片怎麼選**：15 到 30 張同一個角色（或同一種畫風），角度、表情、背景盡量不同，畫面清楚。

**步驟**
1. 填好下面的名稱與觸發詞。
2. 按左邊的 ▶。出現「選擇檔案」後，選你的圖片（可一次選多張，或選一個 zip 檔）。
3. 等它跑完，**過程中不要關掉這個網頁**。結束後會自動下載結果檔。
"""

FORM = """#@title 按左邊的 ▶ 開始 {{ display-mode: "form" }}
名稱 = "我的角色" #@param {{type:"string"}}
#@markdown 觸發詞：一個平常不會用到的英文詞。之後在提示詞寫這個詞，AI 就會畫出你的角色。
觸發詞 = "mychar" #@param {{type:"string"}}
#@markdown 請選你在軟體裡畫圖時用的模型。
模型 = {first} #@param {names}
#@markdown 訓練步數：0 代表依圖片數量自動決定。
訓練步數 = 0 #@param {{type:"integer"}}

"""

RUN = """

MODELS = {models}


def colab_main():
    import torch
    from google.colab import files

    if not torch.cuda.is_available():
        raise TrainingError(
            "目前沒有顯示卡可用。請到上方選單「執行階段」→「變更執行階段類型」，選「T4 GPU」後儲存，再按一次 ▶。"
            "如果 Google 說已達用量上限，請過一段時間（可能是隔天）再試。"
        )
    check_trigger(觸發詞)
    inbox = Path("/content/uploads")
    inbox.mkdir(exist_ok=True)
    for old in inbox.iterdir():
        old.unlink()
    print("請選擇圖片：")
    for name, data in files.upload().items():
        (inbox / Path(name).name).write_bytes(data)
        Path(name).unlink(missing_ok=True)
    result = train(sorted(inbox.iterdir()), 名稱, 觸發詞, MODELS[模型], Path("/content/training"), 訓練步數)
    print("完成！正在下載結果檔。打開「本機 AI 繪圖」的「LoRA」頁匯入它就能使用。")
    files.download(str(result))
    return result


try:
    結果檔 = colab_main()
except TrainingError as e:
    print(f"\\n❌ {{e}}")
"""

AGAIN = """#@title 沒有自動下載？按這裡的 ▶ 再下載一次 { display-mode: "form" }
from google.colab import files

if "結果檔" in globals():
    files.download(str(結果檔))
else:
    print("還沒有結果檔，請先完成上面的訓練。")
"""


def build() -> str:
    catalog = json.loads((HERE.parent / "catalog" / "models.json").read_text("utf-8"))
    models = {
        m["name"]: {k: m[k] for k in ("name", "file", "url", "sha256")}
        for m in catalog["models"]
        if m["family"] == "sd1"
    }
    names = list(models)
    first = next(m["name"] for m in catalog["models"] if m["id"] == "aam-anime")
    script = (HERE / "train_lora.py").read_text("utf-8")
    # 指令列的部分只給 CI 使用
    script = script[: script.index("def main() -> None:")].rstrip()
    code = (
        FORM.format(first=json.dumps(first, ensure_ascii=False), names=json.dumps(names, ensure_ascii=False))
        + script
        + RUN.format(models=json.dumps(models, ensure_ascii=False, indent=4))
    )

    def cell(kind: str, id: str, source: str) -> dict:
        extra = {"execution_count": None, "outputs": []} if kind == "code" else {}
        meta = {"cellView": "form"} if kind == "code" else {}
        return {"cell_type": kind, "id": id, "metadata": meta, "source": source.splitlines(keepends=True), **extra}

    notebook = {
        "cells": [cell("markdown", "intro", INTRO), cell("code", "train", code), cell("code", "again", AGAIN)],
        "metadata": {
            "accelerator": "GPU",
            "colab": {"gpuType": "T4", "provenance": []},
            "kernelspec": {"display_name": "Python 3", "name": "python3"},
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 5,
    }
    return json.dumps(notebook, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    text = build()
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text("utf-8") != text:
            sys.exit("train_lora.ipynb 不是最新的，請執行 python training/build_notebook.py")
    else:
        OUT.write_text(text, "utf-8")
