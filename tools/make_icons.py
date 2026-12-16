"""Draws the app icons as PNGs with only the Python standard library."""
import zlib, struct, math, sys, os

def png(path, w, h, px):
    raw = b''.join(b'\x00' + bytes(px[y*w*4:(y+1)*w*4]) for y in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))

def dseg(px, py, ax, ay, bx, by):
    dx, dy = bx-ax, by-ay; t = max(0, min(1, ((px-ax)*dx + (py-ay)*dy) / (dx*dx + dy*dy)))
    return math.hypot(px-(ax+t*dx), py-(ay+t*dy))

def draw(size, maskable=False, rounded=True):
    S = 3  # supersampling
    out = bytearray(size*size*4)
    r = 0 if maskable or not rounded else 0.225
    inset = 0.0
    for y in range(size):
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(S):
                for sx in range(S):
                    u = (x + (sx+.5)/S) / size; v = (y + (sy+.5)/S) / size
                    # rounded square
                    inside = True
                    if r:
                        cx = min(max(u, r), 1-r); cy = min(max(v, r), 1-r)
                        inside = math.hypot(u-cx, v-cy) <= r
                    if not inside: continue
                    t = (u + v) / 2
                    c0, c1 = (15, 110, 122), (24, 160, 172)
                    col = [c0[i] + (c1[i]-c0[i]) * (1-t) for i in range(3)]
                    k = 0.62 if maskable else 0.8  # glyph scale (maskable keeps the safe zone)
                    gu = (u - .5) / k + .5; gv = (v - .5) / k + .5
                    # pen body: thick diagonal from (0.30,0.70) to (0.70,0.30)
                    d = dseg(gu, gv, 0.33, 0.67, 0.70, 0.30)
                    tip = dseg(gu, gv, 0.27, 0.73, 0.33, 0.67)
                    line = dseg(gu, gv, 0.50, 0.76, 0.76, 0.76)
                    white = d < 0.075 or tip < 0.035 or line < 0.032
                    if d < 0.075 and dseg(gu, gv, 0.64, 0.36, 0.70, 0.30) < 0.075: col = [255, 228, 92]; white = False
                    if white: col = [255, 255, 255]
                    acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; acc[3] += 255
            n = S*S; i = (y*size + x)*4
            a = acc[3] / n
            if a:
                out[i] = int(acc[0] / (acc[3]/255)); out[i+1] = int(acc[1] / (acc[3]/255)); out[i+2] = int(acc[2] / (acc[3]/255))
            out[i+3] = int(a)
    return out

d = sys.argv[1]
for name, size, mask, rnd in [('icon-192.png', 192, False, True), ('icon-512.png', 512, False, True), ('icon-maskable-512.png', 512, True, False), ('apple-touch-icon.png', 180, False, False)]:
    png(os.path.join(d, name), size, size, draw(size, mask, rnd))
    print('wrote', name)
