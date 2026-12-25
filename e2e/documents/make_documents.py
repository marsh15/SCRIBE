"""Writes contract.docx, the way Word stores a contract: clause numbers and the footnote are not part of its paragraphs.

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
