"""Independent readers and writers for synthetic test documents only."""
import sys
from pathlib import Path

import docx
import openpyxl
import pptx

folder = Path(sys.argv[1])
document = docx.Document(folder / "athena.docx")
assert any("复核 <A> & B 🌿" in p.text for p in document.paragraphs)
book = openpyxl.load_workbook(folder / "athena.xlsx")
assert book.active["B2"].value == "=1+1" and book.active["B2"].data_type == "s"
assert book.active["B3"].value == "A, B"
deck = pptx.Presentation(folder / "athena.pptx")
assert len(deck.slides) == 2 and any("复核" in s.text for s in deck.slides[0].shapes if s.has_text_frame)
print("OFFICE_READ_OK 3 (python-docx, openpyxl, python-pptx)")

document = docx.Document()
document.add_paragraph("外部回读")
document.save(folder / "other.docx")
book = openpyxl.Workbook()
book.active.title = "第一表"
book.active["A1"] = "第一条"
sheet = book.create_sheet("第二表")
sheet["C1"] = "第二条"
book.move_sheet(sheet, offset=-1)
book.save(folder / "multi.xlsx")
deck = pptx.Presentation()
for title in ("第一页", "第二页"):
    deck.slides.add_slide(deck.slide_layouts[0]).shapes.title.text = title
slides = deck.slides._sldIdLst
slides.insert(0, slides[1])
deck.save(folder / "other.pptx")
