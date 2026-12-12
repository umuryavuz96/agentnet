# The box's only way to the network: Chrome's proxy on 127.0.0.1:3128 inside the box, carried over this program's stdin and stdout to
# agentnet, which hands each line to the browser's way out. The box has no network of its own (--network none).
# A frame: kind (1 byte: 1 open, 2 data, 3 close), line id (4 bytes), length (4 bytes), data. Nothing is logged.
import os, socket, struct, sys, threading

out, lock, lines = sys.stdout.buffer, threading.Lock(), {}

def send(kind, n, data=b""):
    with lock:
        out.write(struct.pack(">BII", kind, n, len(data)) + data); out.flush()

def pump(n, s):
    try:
        while True:
            d = s.recv(65536)
            if not d: break
            send(2, n, d)
    except OSError: pass
    if lines.pop(n, None) is not None: send(3, n)
    s.close()

def accept():
    srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); srv.bind(("127.0.0.1", 3128)); srv.listen(256)
    n = 0
    while True:
        s, _ = srv.accept(); n += 1; lines[n] = s; send(1, n)
        threading.Thread(target=pump, args=(n, s), daemon=True).start()

threading.Thread(target=accept, daemon=True).start()
inp = sys.stdin.buffer
def read(k):
    b = b""
    while len(b) < k:
        c = inp.read(k - len(b))
        if not c: os._exit(0)  # agentnet has gone: the way out goes too
        b += c
    return b
while True:
    kind, n, size = struct.unpack(">BII", read(9)); data = read(size) if size else b""
    s = lines.get(n)
    if s is None: continue
    if kind == 2:
        try: s.sendall(data)
        except OSError: pass
    elif kind == 3:
        lines.pop(n, None)
        try: s.shutdown(socket.SHUT_RDWR)
        except OSError: pass
