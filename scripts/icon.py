# Draws build/icon.icns: a paw print on a map-pink tile. Also the pictures in site/pictures, which
# show when someone sends the site's link in a message.
import os
from PIL import Image, ImageDraw
S, PINK, CREAM = 2048, '#c4115f', '#fbfaf3'
def icon(inset=200, radius=370):
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle((inset, inset, S - inset, S - inset), radius, fill=PINK)
    def oval(cx, cy, w, h, a):
        t = Image.new('RGBA', (S, S), (0, 0, 0, 0)); ImageDraw.Draw(t).ellipse((cx - w, cy - h, cx + w, cy + h), fill=CREAM)
        im.alpha_composite(t.rotate(a, center=(cx, cy), resample=Image.BICUBIC))
    for o in ((640, 960, 125, 180, 22), (875, 720, 130, 195, 7), (1173, 720, 130, 195, -7), (1408, 960, 125, 180, -22)): oval(*o)
    d.ellipse((770, 980, 1278, 1400), fill=CREAM)
    d.ellipse((680, 1190, 1010, 1500), fill=CREAM); d.ellipse((1038, 1190, 1368, 1500), fill=CREAM)
    return im
tile = icon()
os.makedirs('site/pictures', exist_ok=True)
tile.resize((1024, 1024), Image.LANCZOS).save('build/icon.icns')
tile.save('site/pictures/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
# Phones round the corners themselves, and want none that can be seen through.
icon(0, 0).crop((200, 200, S - 200, S - 200)).resize((180, 180), Image.LANCZOS).convert('RGB').save('site/pictures/apple-touch-icon.png', optimize=True)
card = Image.new('RGBA', (2400, 1260), CREAM)
card.alpha_composite(tile.resize((1000, 1000), Image.LANCZOS), (700, 130))
card.resize((1200, 630), Image.LANCZOS).convert('RGB').save('site/pictures/card.png', optimize=True)
