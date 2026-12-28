"""不需顯示卡與模型的快速測試：python -m unittest discover training"""

import ast
import io
import json
import sys
import tempfile
import types
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from PIL import Image

import build_notebook
import train_lora


def png(color="red", mode="RGB") -> bytes:
    buf = io.BytesIO()
    Image.new(mode, (64, 64), color).save(buf, "PNG")
    return buf.getvalue()


class TrainLoraTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def test_collects_images_and_zip_and_reports_bad_files(self):
        (self.dir / "a.png").write_bytes(png())
        (self.dir / "transparent.png").write_bytes(png((0, 0, 0, 0), "RGBA"))
        (self.dir / "broken.jpg").write_bytes(b"x")
        (self.dir / "phone.heic").write_bytes(b"x")
        with zipfile.ZipFile(self.dir / "more.zip", "w") as z:
            z.writestr("../../escape.png", png("blue"))
            z.writestr("__MACOSX/._b.png", b"x")
        out = self.dir / "out"
        sources = sorted(p for p in self.dir.iterdir() if p.is_file())
        count, skipped = train_lora.collect_images(sources, out)
        self.assertEqual((count, sorted(skipped)), (3, ["broken.jpg", "phone.heic"]))
        self.assertEqual(len(list(out.iterdir())), 3)
        self.assertEqual(Image.open(out / "0003.png").getpixel((0, 0)), (255, 255, 255))

    def test_too_few_images_stops_before_downloading(self):
        (self.dir / "a.png").write_bytes(png())
        with mock.patch.object(train_lora, "setup") as setup:
            with self.assertRaisesRegex(train_lora.TrainingError, "至少需要 5 張"):
                train_lora.train([self.dir / "a.png"], "x", "mychar", {}, self.dir / "work")
        setup.assert_not_called()

    def test_trigger_and_steps(self):
        self.assertEqual(train_lora.check_trigger(" mychar "), "mychar")
        for bad in ["", "我的角色", "my char", "a,b"]:
            with self.assertRaises(train_lora.TrainingError):
                train_lora.check_trigger(bad)
        self.assertEqual([train_lora.default_steps(n) for n in (5, 20, 100)], [600, 1000, 1600])

    def test_download_rejects_wrong_hash(self):
        source = self.dir / "source"
        source.write_bytes(b"data")
        with self.assertRaises(train_lora.TrainingError):
            train_lora.download(source.as_uri(), self.dir / "dest", "0" * 64)
        self.assertFalse((self.dir / "dest").exists())

    def test_notebook_is_up_to_date_and_runs(self):
        text = build_notebook.OUT.read_text("utf-8")
        self.assertEqual(text, build_notebook.build())
        code = "".join(json.loads(text)["cells"][1]["source"])
        ast.parse(code)

        # 用假的 Colab 環境真的執行一次筆記本：沒有顯示卡時要用中文說明怎麼開啟
        colab = types.ModuleType("google.colab")
        colab.files = mock.Mock()
        torch = types.ModuleType("torch")
        torch.cuda = mock.Mock(is_available=lambda: False)
        out = io.StringIO()
        with mock.patch.dict(sys.modules, {"google.colab": colab, "torch": torch}), mock.patch("sys.stdout", out):
            exec(compile(code, "notebook", "exec"), {"__name__": "__main__"})
        self.assertIn("T4 GPU", out.getvalue())
        colab.files.upload.assert_not_called()


if __name__ == "__main__":
    unittest.main()
