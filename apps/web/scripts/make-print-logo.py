"""Black-and-white print logo from the colour logo.
Usage: python scripts/make-print-logo.py public/brand/logo-dark.png public/brand/logo-print-2.png  (then make the 480px WebP from it)
Dark -> black; brand green (moon, camera) -> white; white panels inside the green camera -> black cut-outs;
thin dark specks (JPEG halo around the green shapes) cleaned away."""
import sys
from collections import deque
import numpy as np
from PIL import Image, ImageFilter

src, out_png = sys.argv[1], sys.argv[2]
src_im = Image.open(src).convert('RGBA')
# judge colours as printed: on white paper
flat = Image.new('RGBA', src_im.size, (255, 255, 255, 255))
flat.alpha_composite(src_im)
a = np.asarray(flat).astype(np.float32)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
al = np.full(r.shape, 255.0)
lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
green = np.clip((g - np.maximum(r, b) - 20) / 100, 0, 1)
light = np.clip((lum - 60) / 165, 0, 1)
v = np.maximum(light, green)

G = green > 0.5
W = (lum > 200) & ~G & (al > 128)
D = (lum < 110) & ~G & (al > 128)
H, Wd = W.shape

# label white regions (4-connected)
lab = np.zeros((H, Wd), np.int32)
n = 0
for y0, x0 in zip(*np.nonzero(W)):
    if lab[y0, x0]:
        continue
    n += 1
    lab[y0, x0] = n
    q = deque([(y0, x0)])
    while q:
        y, x = q.popleft()
        for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= yy < H and 0 <= xx < Wd and W[yy, xx] and not lab[yy, xx]:
                lab[yy, xx] = n
                q.append((yy, xx))

# which white regions have dark pixels (or the image edge) within 3 px, and which touch green
R = 3
pad = np.pad(lab, R)
dark_near = np.zeros(n + 1, np.int64)
green_near = np.zeros(n + 1, np.int64)
for dy in range(-R, R + 1):
    for dx in range(-R, R + 1):
        sh = pad[R + dy:R + dy + H, R + dx:R + dx + Wd]
        dark_near += np.bincount(sh[D], minlength=n + 1)
        green_near += np.bincount(sh[G], minlength=n + 1)
sizes = np.bincount(lab.ravel(), minlength=n + 1)
edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])))
inner = [i for i in range(1, n + 1)
         if i not in edge and green_near[i] > 0 and dark_near[i] < 0.3 * green_near[i] and sizes[i] > 30]
print('camera panels found:', len(inner))

panel = np.isin(lab, inner)
# soften panel edges a little so they are not jagged
panel_soft = np.asarray(Image.fromarray((panel * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))) / 255.0
v = v * (1 - panel_soft)

# remove thin dark specks near the green shapes (closing = max then min filter), keep panels
near_green = np.asarray(Image.fromarray((G * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(9))) > 0
L = Image.fromarray((v * 255).astype(np.uint8))
closed = np.asarray(L.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))) / 255.0
fix = near_green & ~(np.asarray(Image.fromarray((panel * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))) > 0)
v = np.where(fix, closed, v)

out = np.zeros_like(a)
# black ink only: paper shows through everywhere else
out[..., 0] = out[..., 1] = out[..., 2] = 0
out[..., 3] = (1 - v) * 255
Image.fromarray(out.astype(np.uint8), 'RGBA').save(out_png, optimize=True)
