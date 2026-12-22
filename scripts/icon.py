# Draws build/icon.icns: a paw print on a map-pink tile.
from PIL import Image, ImageDraw
S = 2048
im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
d.rounded_rectangle((200, 200, S - 200, S - 200), 370, fill='#c4115f')
def oval(cx, cy, w, h, a):
    t = Image.new('RGBA', (S, S), (0, 0, 0, 0)); ImageDraw.Draw(t).ellipse((cx - w, cy - h, cx + w, cy + h), fill='#fbfaf3')
    im.alpha_composite(t.rotate(a, center=(cx, cy), resample=Image.BICUBIC))
for o in ((640, 960, 125, 180, 22), (875, 720, 130, 195, 7), (1173, 720, 130, 195, -7), (1408, 960, 125, 180, -22)): oval(*o)
d.ellipse((770, 980, 1278, 1400), fill='#fbfaf3')
d.ellipse((680, 1190, 1010, 1500), fill='#fbfaf3'); d.ellipse((1038, 1190, 1368, 1500), fill='#fbfaf3')
im.resize((1024, 1024), Image.LANCZOS).save('build/icon.icns')
