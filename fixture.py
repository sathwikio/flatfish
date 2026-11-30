"""Generate a synthetic, image-only PDF with an exact text reference."""
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

PAGES = [
    ["Workspace sample record", "Reference ID 4187", "The operator stored the report in the local archive."],
    ["Inventory review", "Twenty four boxes arrived on Tuesday.", "The supervisor counted each box before noon."],
    ["Maintenance note", "The blue pump operated for three hours.", "Record the pressure at the end of each shift."],
    ["Delivery summary", "The first shipment arrived at nine.", "The second shipment contained twelve parts."],
    ["Final inspection", "The team checked every item in the storage room.", "The signed record is ready for export."],
]

output = Path("fixture")
output.mkdir(exist_ok=True)
font = ImageFont.truetype("DejaVuSans.ttf", 36)
images = []
for index, lines in enumerate(PAGES, 1):
    image = Image.new("RGB", (1190, 1684), (250, 249, 246))
    draw = ImageDraw.Draw(image)
    for row, line in enumerate(lines):
        draw.text((70, 100 + row * 78), line, font=font, fill=(30, 30, 30))
    images.append(image)
images[0].save(output / "scan.pdf", save_all=True, append_images=images[1:], resolution=144)
(output / "reference.json").write_text(json.dumps(["\n".join(lines) for lines in PAGES], indent=2) + "\n")
