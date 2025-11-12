class IPFSStub:
    def __init__(self):
        self.map = {}  # hash -> local filename or text

    def pin_file(self, sha256: str, filename: str):
        self.map[sha256] = filename

    def get(self, sha256: str):
        return self.map.get(sha256)
