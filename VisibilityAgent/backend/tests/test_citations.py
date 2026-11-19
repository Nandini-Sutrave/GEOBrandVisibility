from services.citation_extractor import CitationExtractor
from providers.base import GroundingSource


def test_citation_target_brand_relevance():
    extractor = CitationExtractor(target_brand="Bata")
    sources = [
        GroundingSource(
            url="https://bata.in/running-shoes-collection",
            title="Bata Official Store Shoes",
            domain="bata.in"
        ),
        GroundingSource(
            url="https://nike.com/running",
            title="Nike Running Guide",
            domain="nike.com"
        )
    ]
    citations = extractor.extract_citations(sources)
    assert len(citations) == 2

    # First citation references Bata
    assert citations[0].references_target_brand is True
    assert citations[0].domain == "bata.in"

    # Second citation is for Nike, does NOT reference target brand Bata
    assert citations[1].references_target_brand is False


def test_empty_citations():
    extractor = CitationExtractor(target_brand="Bata")
    citations = extractor.extract_citations([])
    assert citations == []
