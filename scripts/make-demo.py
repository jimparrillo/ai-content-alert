"""Draws the pictures for the store demo gallery (store/demo/) and labels some as AI with IPTC metadata.

Every picture is generated here, so the screenshots contain no one else's work. Run: python3 scripts/make-demo.py
"""
import io, math, random
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parent.parent / 'store' / 'demo'
W, H = 960, 640
DST = 'http://cv.iptc.org/newscodes/digitalsourcetype/'


def gradient(top, bottom):
    t = np.linspace(0, 1, H)[:, None, None]
    img = (1 - t) * np.array(top) + t * np.array(bottom)
    return Image.fromarray(np.repeat(img, W, axis=1).astype('uint8'))


def ridge(draw, base, amp, color, seed, step=8):
    rnd = random.Random(seed)
    phase = [rnd.uniform(0, 6.28) for _ in range(3)]
    pts = [(x, base - amp * (0.6 * math.sin(x / 140 + phase[0]) + 0.3 * math.sin(x / 53 + phase[1])
                             + 0.1 * math.sin(x / 17 + phase[2]))) for x in range(0, W + step, step)]
    draw.polygon(pts + [(W, H), (0, H)], fill=color)


def mountains(seed):
    img = gradient((255, 170, 120), (110, 70, 140))
    d = ImageDraw.Draw(img)
    d.ellipse((600, 200, 720, 320), fill=(255, 225, 170))
    for i, c in enumerate([(150, 90, 140), (110, 65, 120), (75, 45, 95), (45, 30, 65)]):
        ridge(d, 330 + i * 70, 70 - i * 8, c, seed + i)
    return img


def sea(seed):
    img = gradient((150, 205, 235), (20, 90, 140))
    d = ImageDraw.Draw(img)
    d.rectangle((0, 380, W, H), fill=(25, 105, 150))
    rnd = random.Random(seed)
    for y in range(390, H, 14):
        for _ in range(10):
            x = rnd.randrange(W)
            d.line((x, y, x + rnd.randrange(30, 90), y), fill=(170, 220, 240), width=2)
    d.polygon([(380, 400), (480, 250), (500, 400)], fill=(245, 245, 240))
    d.line((480, 250, 480, 410), fill=(90, 70, 50), width=4)
    d.polygon([(330, 405), (560, 405), (520, 430), (360, 430)], fill=(120, 60, 40))
    return img


def forest(seed):
    img = gradient((215, 235, 220), (120, 170, 140))
    d = ImageDraw.Draw(img)
    rnd = random.Random(seed)
    for layer, c in enumerate([(130, 175, 145), (80, 135, 105), (40, 90, 70), (20, 55, 45)]):
        for _ in range(26):
            x, h = rnd.randrange(-40, W + 40), rnd.randrange(140, 260) + layer * 40
            y = 380 + layer * 60
            d.polygon([(x, y - h), (x - h // 4, y), (x + h // 4, y)], fill=c)
        d.rectangle((0, 380 + layer * 60, W, H), fill=c)
    return img.filter(ImageFilter.GaussianBlur(0.6))


def city(seed):
    img = gradient((20, 25, 60), (90, 60, 120))
    d = ImageDraw.Draw(img)
    rnd = random.Random(seed)
    for _ in range(120):
        x, y = rnd.randrange(W), rnd.randrange(300)
        d.point((x, y), fill=(255, 255, 230))
    x = 0
    while x < W:
        w, h = rnd.randrange(50, 110), rnd.randrange(150, 420)
        d.rectangle((x, H - h, x + w, H), fill=(25, 20, 45))
        for wy in range(H - h + 12, H - 10, 18):
            for wx in range(x + 8, x + w - 10, 14):
                if rnd.random() < 0.45:
                    d.rectangle((wx, wy, wx + 6, wy + 9), fill=(255, 210, 120))
        x += w + rnd.randrange(4, 14)
    return img


def dunes(seed):
    img = gradient((250, 220, 170), (230, 160, 100))
    d = ImageDraw.Draw(img)
    for i, c in enumerate([(235, 175, 110), (215, 145, 85), (190, 120, 70), (160, 95, 55)]):
        ridge(d, 300 + i * 85, 45, c, seed + i, step=6)
    return img


def aurora(seed):
    img = gradient((8, 15, 35), (20, 45, 70))
    arr = np.asarray(img).astype(float)
    yy, xx = np.mgrid[0:H, 0:W]
    for k, col in enumerate([(60, 255, 160), (120, 200, 255), (200, 120, 255)]):
        center = 200 + 60 * k + 60 * np.sin(xx / 120 + k)
        band = np.exp(-((yy - center) ** 2) / (2 * (30 + 10 * k) ** 2)) * (0.5 + 0.5 * np.sin(xx / 47 + k * 2))
        arr += band[..., None] * np.array(col) * 0.55
    img = Image.fromarray(np.clip(arr, 0, 255).astype('uint8'))
    d = ImageDraw.Draw(img)
    ridge(d, 520, 40, (5, 10, 20), seed)
    return img


def xmp(term):
    packet = ('<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">'
              '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" '
              'xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" '
              f'Iptc4xmpExt:DigitalSourceType="{DST}{term}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>')
    body = b'http://ns.adobe.com/xap/1.0/\x00' + packet.encode()
    return b'\xff\xe1' + (len(body) + 2).to_bytes(2, 'big') + body


def save(img, name, term=None):
    buf = io.BytesIO()
    img.save(buf, 'JPEG', quality=88)
    data = buf.getvalue()
    if term:
        data = data[:2] + xmp(term) + data[2:]  # APP1 right after the JPEG start marker
    (OUT / name).write_bytes(data)


OUT.mkdir(parents=True, exist_ok=True)
save(mountains(1), 'mountains.jpg', 'trainedAlgorithmicMedia')
save(sea(2), 'sailing.jpg')
save(forest(3), 'forest.jpg', 'compositeWithTrainedAlgorithmicMedia')
save(city(4), 'city.jpg', 'trainedAlgorithmicMedia')
save(dunes(5), 'dunes.jpg')
save(aurora(6), 'aurora.jpg', 'trainedAlgorithmicMedia')
print('wrote', sorted(p.name for p in OUT.glob('*.jpg')))
