"""Writes contract.docx, the way Word stores a contract: clause numbers and the footnote are not part of its paragraphs.
And lease.pdf: two short pages, so that one passage runs over the page break.

    uv run --project intelligence python e2e/documents/make_documents.py

two-column-study.pdf and invoice.pdf were printed from HTML with Chrome.
"""
from pathlib import Path

import docx
from docx.opc.packuri import PackURI
from docx.opc.part import Part
from docx.oxml import parse_xml

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
here = Path(__file__).parent

document = docx.Document()
numbering = document.part.numbering_part._element
levels = "".join(
    f'<w:lvl w:ilvl="{level}"><w:start w:val="1"/><w:numFmt w:val="{form}"/><w:lvlText w:val="{text}"/></w:lvl>'
    for level, (form, text) in enumerate([("decimal", "%1."), ("decimal", "%1.%2"), ("lowerLetter", "(%3)")])
)
numbering.insert(0, parse_xml(f'<w:abstractNum {W} w:abstractNumId="50">{levels}</w:abstractNum>'))
numbering.append(parse_xml(f'<w:num {W} w:numId="50"><w:abstractNumId w:val="50"/></w:num>'))


def clause(text: str, level: int):
    paragraph = document.add_paragraph(text)
    paragraph._p.get_or_add_pPr().append(
        parse_xml(f'<w:numPr {W}><w:ilvl w:val="{level}"/><w:numId w:val="50"/></w:numPr>'))
    return paragraph


document.add_heading("Storage agreement", 1)
clause("Fees", 0)
clause("The customer pays a storage fee of 14 euros for each pallet and month.", 1)
liability = clause("The liability of the warehouse is limited to 500,000 euros", 1)
liability._p.append(parse_xml(f'<w:r {W}><w:footnoteReference w:id="2"/></w:r>'))
liability.add_run(" a year.")
clause("Termination", 0)
clause("Either party may terminate this agreement with a notice of ninety days.", 1)
clause("The warehouse may terminate at once if", 1)
clause("the customer is two months behind with a payment, or", 2)
clause("the goods are dangerous and were not declared.", 2)
notes = (f'<w:footnotes {W}><w:footnote w:id="2"><w:p><w:r><w:t>The limit does not apply to damage caused on purpose.'
         "</w:t></w:r></w:p></w:footnote></w:footnotes>")
part = Part(PackURI("/word/footnotes.xml"), "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml",
            notes.encode(), document.part.package)
document.part.relate_to(part, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes")
document.save(here / "contract.docx")

PAGES = [
    ["Lease of the warehouse at gate four", "",
     "The lease begins on 1 March 2026 and has no fixed end.",
     "The rent is 4,200 euros a month and is due on the third working day.",
     "The tenant may end the lease with a notice of six months.",
     "Small repairs up to 300 euros are paid by the tenant."],
    ["The owner may end the lease with a notice of twelve months.",
     "The deposit of 12,600 euros is paid back within eight weeks after the keys are returned.",
     "Changes of this lease must be made in writing."],
]
objects = ["<< /Type /Catalog /Pages 2 0 R >>",
           f"<< /Type /Pages /Kids [{' '.join(f'{4 + 2 * i} 0 R' for i in range(len(PAGES)))}] /Count {len(PAGES)} >>",
           "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
for i, lines in enumerate(PAGES):
    # The first page ends at its lower margin and the second begins at its upper one, as in a printed text.
    text = f"BT /F1 11 Tf 16 TL 72 {770 if i else 72 + 16 * len(lines)} Td " + " ".join(f"({line}) Tj T*" for line in lines) + " ET"
    objects += [f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {5 + 2 * i} 0 R >>",
                f"<< /Length {len(text)} >>\nstream\n{text}\nendstream"]
pdf, offsets = "%PDF-1.4\n", []
for number, body in enumerate(objects, 1):
    offsets.append(len(pdf))
    pdf += f"{number} 0 obj\n{body}\nendobj\n"
table = "".join(f"{offset:010d} 00000 n \n" for offset in offsets)
pdf += (f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n{table}trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{len(pdf)}\n%%EOF\n")
(here / "lease.pdf").write_bytes(pdf.encode("ascii"))
