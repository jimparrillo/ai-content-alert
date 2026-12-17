# Draws the toolbar icons: a purple tile with a white frame (media) and a spark (AI).
# Run: python3 scripts/make-icons.py  (needs Pillow)
from PIL import Image, ImageDraw
import os
out = os.path.join(os.path.dirname(__file__), '..', 'src', 'icons')
os.makedirs(out, exist_ok=True)
S = 512
im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
d.rounded_rectangle([16, 16, S - 16, S - 16], radius=112, fill=(91, 42, 134, 255))
d.rounded_rectangle([104, 136, 408, 376], radius=36, outline=(255, 255, 255, 255), width=36)
cx, cy, r, w = 256, 256, 92, 26
d.polygon([(cx, cy - r), (cx + w, cy - w), (cx + r, cy), (cx + w, cy + w), (cx, cy + r), (cx - w, cy + w), (cx - r, cy), (cx - w, cy - w)], fill=(255, 255, 255, 255))
for n in (16, 32, 48, 128):
    im.resize((n, n), Image.LANCZOS).save(os.path.join(out, f'icon-{n}.png'))
print('icons written')
