# -*- coding: utf-8 -*-
"""生成 1200x630 的站点分享图；纸白/墨色，不引入新字体。"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "og-image.png"
PAPER = "#F7F5F0"
INK = "#161513"
MUTED = "#6E6A61"
RULE = "#D9D2C2"
ACCENT = "#B23A2F"
SANS = r"C:\Windows\Fonts\msyh.ttc"
SANS_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"


def font(path, size):
    return ImageFont.truetype(path, size)


def main():
    im = Image.new("RGB", (1200, 630), PAPER)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 1199, 629), outline=RULE, width=1)

    d.text((80, 70), "CHINA METRO ATLAS", font=font(SANS_BOLD, 18), fill=MUTED)
    d.text((78, 118), "城市轨脉", font=font(SANS_BOLD, 96), fill=INK)
    d.text((82, 244), "中国城市轨道交通数据图谱", font=font(SANS, 34), fill=MUTED)

    d.rectangle((82, 330, 342, 334), fill=ACCENT)
    d.text((82, 380), "记录线路、编组、时速与自动化等级。", font=font(SANS, 24), fill=INK)
    d.text((82, 424), "可按城市、线网筛选，并逐条标注数据缺口。", font=font(SANS, 24), fill=MUTED)

    d.text((82, 540), "365 条线路 / 48 个线网 / 61 座城市", font=font(SANS_BOLD, 20), fill=INK)
    d.text((82, 575), "metro.jimmylianqwq.top", font=font(SANS, 18), fill=MUTED)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    im.save(OUT, optimize=True)
    print(OUT)


if __name__ == "__main__":
    main()
