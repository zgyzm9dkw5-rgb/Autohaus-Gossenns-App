from html.parser import HTMLParser
from pathlib import Path
import subprocess
import tempfile

source = Path("index.html").read_text(encoding="utf-8")

class IdCheck(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.duplicates = []
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        value = values.get("id")
        if value:
            if value in self.ids:
                self.duplicates.append(value)
            self.ids.add(value)

parser = IdCheck()
parser.feed(source)
if parser.duplicates:
    raise SystemExit("Duplicate HTML ids: " + ", ".join(sorted(set(parser.duplicates))))

scripts = []
import re
for match in re.finditer(r'<script\\b([^>]*)>([\\s\\S]*?)</script>', source, re.I):
    if re.search(r'type=["\\']module["\\']', match.group(1), re.I):
        scripts.append(match.group(2))
if len(scripts) != 1:
    raise SystemExit(f"Expected exactly one inline module script, found {len(scripts)}")

with tempfile.NamedTemporaryFile("w", suffix=".mjs", encoding="utf-8") as file:
    file.write(scripts[0])
    file.flush()
    result = subprocess.run(["node", "--check", file.name], text=True)
    if result.returncode:
        raise SystemExit(result.returncode)

print("HTML IDs are unique; inline JavaScript syntax is valid.")
