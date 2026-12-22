"""Generate code-native PWA icons without external image services or packages."""
import math, struct, zlib
from pathlib import Path

def icon(size, path):
    scale = 2
    n = size * scale
    pixels = bytearray(n*n*3)
    lines = [(28,65,28,35),(28,35,39,44),(39,44,50,30),(50,30,61,44),(61,44,72,35),(72,35,72,65),(44,71,50,75),(50,75,56,71)]
    def dist(x,y,a,b,c,d):
        t=max(0,min(1,((x-a)*(c-a)+(y-b)*(d-b))/((c-a)**2+(d-b)**2)))
        return math.hypot(x-a-t*(c-a),y-b-t*(d-b))
    for yy in range(n):
        for xx in range(n):
            x,y=xx/n*100,yy/n*100
            color=(18,101,82)
            if any(dist(x,y,*line)<(3.5 if i<6 else 1.3) for i,line in enumerate(lines)) or any(math.hypot(x-a,y-59)<2.5 for a in [40,60]):color=(235,244,217)
            offset=(yy*n+xx)*3
            pixels[offset:offset+3]=bytes(color)
    scan=bytearray()
    for y in range(size):
        scan.append(0)
        for x in range(size):
            for c in range(3):scan.append(sum(pixels[((y*scale+dy)*n+x*scale+dx)*3+c] for dy in range(scale) for dx in range(scale))//(scale*scale))
    def chunk(tag,data):return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data)&0xffffffff)
    Path(path).write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(scan))+chunk(b'IEND',b''))
for size,name in [(192,'icon-192.png'),(512,'icon-512.png'),(180,'apple-touch-icon.png')]:icon(size,Path(__file__).resolve().parent.parent/'public'/name)
