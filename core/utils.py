import os, hashlib, json
from typing import Optional, Set
from werkzeug.utils import secure_filename

ALLOWED_EXT = {"wav", "mp3", "flac", "ogg", "m4a", "aiff", "txt", "md", "json", "png", "jpg"}

def ensure_dir(path: str):
    os.makedirs(path, exist_ok=True)

def allowed_file(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXT

def save_and_hash_upload(file_storage, upload_dir: str, allowed_ext: Optional[Set[str]] = None) -> str:
    ensure_dir(upload_dir)
    fname = secure_filename(file_storage.filename)
    if not fname:
        raise ValueError("Invalid filename.")
    ext = fname.rsplit(".", 1)[1].lower() if "." in fname else ""
    if allowed_ext is not None and ext not in allowed_ext:
        raise ValueError(f"File type not allowed: .{ext or '?'}")
    path = os.path.join(upload_dir, fname)
    base, ext = os.path.splitext(fname)
    counter = 1
    while os.path.exists(path):
        fname = f"{base}_{counter}{ext}"
        path = os.path.join(upload_dir, fname)
        counter += 1
    file_storage.save(path)
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(8192), b""):
            h.update(chunk)
    return f"file:{fname}#sha256={h.hexdigest()}"

def text_ref(text: str) -> str:
    h = hashlib.sha256(text.encode()).hexdigest()
    return f"text:{h}"

def json_ref(obj) -> str:
    """
    Canonicalize to JSON and hash for integrity.
    """
    txt = json.dumps(obj, sort_keys=True, separators=(",", ":"))
    h = hashlib.sha256(txt.encode()).hexdigest()
    return f"json:{h}"
