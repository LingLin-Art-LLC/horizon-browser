import os, sys
from PIL import Image, ImageDraw, ImageFont

out_dir = sys.argv[1]
daemon = sys.argv[2]
lines = [
    ('English', 'The quick brown fox jumps over the lazy dog 0123456789'),
    ('Europe', 'Déjà vu, naïve façade, Straße, Øresund, Łódź, Ærø, ¿Qué?'),
    ('Ελληνικά', 'Γειά σου κόσμε — αβγδεζηθικλμνξοπρστυφχψω'),
    ('Русский', 'Съешь же ещё этих мягких французских булок'),
    ('العربية', 'مرحبا بالعالم'),
    ('עברית', 'שלום עולם'),
    ('हिन्दी', 'नमस्ते दुनिया'),
    ('ไทย', 'สวัสดีชาวโลก'),
    ('日本語', 'こんにちは世界 カタカナ 漢字'),
    ('한국어', '안녕하세요 세계 령'),
    ('中文', '你好世界 灵语言 浏览器'),
]
fs = 40
W, H = 1700, 70 + len(lines) * 64 * 2 + 40
img = Image.new('RGB', (W, H), (27, 27, 27))
d = ImageDraw.Draw(img)
lab = ImageFont.truetype(os.path.join(out_dir, 'DaemonSans.ttf'), 18)
d.text((20, 14), 'Daemon.otf:', font=lab, fill=(140, 144, 152))
d.text((200, 6), 'The quick brown fox 0123', font=ImageFont.truetype(daemon, fs), fill=(230, 230, 230))
y = 70
sans = ImageFont.truetype(os.path.join(out_dir, 'DaemonSans.ttf'), fs)
uni = ImageFont.truetype(os.path.join(out_dir, 'DaemonUnicode.ttf'), fs)
for name, txt in lines:
    d.text((20, y + 14), name, font=lab, fill=(140, 144, 152))
    d.text((200, y), txt, font=sans, fill=(230, 230, 230))
    d.text((200, y + 64), txt, font=uni, fill=(154, 83, 214))
    y += 128
img.save(os.path.join(out_dir, 'specimen.png'))
print('ok')
