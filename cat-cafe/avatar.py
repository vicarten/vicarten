"""Redraw a GitHub avatar as 40x40 pixel art for the About card.

    python avatar.py <github-username> [avatar.json]

Needs Pillow (pip install pillow). Writes {"palette": [...], "rows": [...]}.
"""
import io
import json
import sys
import urllib.request

from PIL import Image

SIZE = 40
COLOURS = 20
# Zoom into the middle so the picture fills the square frame edge to edge.
# 1.0 = whole picture; 1.35 = cut away the round border most avatars have.
ZOOM = float(__import__('os').environ.get('CAFE_AVATAR_ZOOM', '1.35'))


def main():
    login = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else 'avatar.json'
    req = urllib.request.Request(f'https://github.com/{login}.png?size=200', headers={'User-Agent': 'cat-cafe'})
    with urllib.request.urlopen(req, timeout=30) as res:
        img = Image.open(io.BytesIO(res.read())).convert('RGBA')
    # flatten transparency onto the card colour, crop to a centred square
    bg = Image.new('RGBA', img.size, (36, 24, 32, 255))
    img = Image.alpha_composite(bg, img).convert('RGB')
    side = int(min(img.size) / max(1.0, ZOOM))
    left, top = (img.width - side) // 2, (img.height - side) // 2
    img = img.crop((left, top, left + side, top + side))
    small = img.resize((SIZE, SIZE), Image.BOX)
    q = small.quantize(colors=COLOURS, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert('RGB')
    letters = 'abcdefghijklmnopqrstuvwxyz'
    palette, rows = [], []
    for y in range(SIZE):
        row = ''
        for x in range(SIZE):
            colour = '#%02x%02x%02x' % q.getpixel((x, y))
            if colour not in palette:
                palette.append(colour)
            row += letters[palette.index(colour)]
        rows.append(row)
    with open(out, 'w') as f:
        json.dump({'palette': palette, 'rows': rows}, f)
    print(f'wrote {out}: {len(palette)} colours')


if __name__ == '__main__':
    main()
